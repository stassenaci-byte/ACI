import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Env } from "../../src/env.js";

/**
 * Real SQLite-backed D1Database test adapter using Node 22's built-in `node:sqlite`.
 * Executes all `migrations/*.sql` DDL files in lexical order and parameterized queries.
 */
export class SqliteD1Database {
  public readonly raw: DatabaseSync;
  private batchTail: Promise<void> = Promise.resolve();

  constructor() {
    this.raw = new DatabaseSync(":memory:");
    const migrationsDir = resolve(process.cwd(), "migrations");
    const files = readdirSync(migrationsDir)
      .filter((name) => name.endsWith(".sql"))
      .sort();
    for (const file of files) {
      const ddl = readFileSync(resolve(migrationsDir, file), "utf8");
      this.raw.exec(ddl);
    }
  }

  prepare(query: string): D1PreparedStatement {
    return new SqliteD1PreparedStatement(this.raw, query, []);
  }

  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    // Match D1's transactional batch semantics and serialize concurrent batches
    // against this shared in-memory SQLite connection.
    let release!: () => void;
    const previous = this.batchTail;
    this.batchTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;

    const results: D1Result<T>[] = [];
    let transactionStarted = false;
    try {
      this.raw.exec("BEGIN IMMEDIATE");
      transactionStarted = true;
      for (const stmt of statements) {
        results.push(await stmt.all<T>());
      }
      this.raw.exec("COMMIT");
      transactionStarted = false;
      return results;
    } catch (error) {
      if (transactionStarted) this.raw.exec("ROLLBACK");
      throw error;
    } finally {
      release();
    }
  }

  async exec(query: string): Promise<D1ExecResult> {
    this.raw.exec(query);
    return { count: 1, duration: 1 };
  }

  async dump(): Promise<ArrayBuffer> {
    return new ArrayBuffer(0);
  }

  withSession(): D1DatabaseSession {
    throw new Error("withSession not needed in unit tests");
  }
}

class SqliteD1PreparedStatement implements D1PreparedStatement {
  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
    private readonly bound: unknown[]
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    const normalized = values.map((v) => {
      if (v === undefined) return null;
      if (typeof v === "boolean") return v ? 1 : 0;
      return v;
    });
    return new SqliteD1PreparedStatement(this.db, this.sql, normalized);
  }

  async first<T = unknown>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.sql);
    const row = stmt.get(...(this.bound as never[])) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (colName) {
      return (row[colName] as T) ?? null;
    }
    return row as T;
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...(this.bound as never[]));
    return {
      results: [],
      success: true,
      meta: {
        duration: 1,
        size_after: 0,
        rows_read: 0,
        rows_written: Number(info.changes ?? 0),
        last_row_id: Number(info.lastInsertRowid ?? 0),
        changed_db: Number(info.changes ?? 0) > 0,
        changes: Number(info.changes ?? 0),
      },
    };
  }

  async all<T = unknown>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.sql);
    const statement = this.sql.trimStart().toUpperCase();
    if (
      statement.startsWith("UPDATE ") ||
      statement.startsWith("INSERT ") ||
      statement.startsWith("DELETE ") ||
      statement.startsWith("REPLACE ")
    ) {
      const info = stmt.run(...(this.bound as never[]));
      return {
        results: [],
        success: true,
        meta: {
          duration: 1,
          size_after: 0,
          rows_read: 0,
          rows_written: Number(info.changes ?? 0),
          last_row_id: Number(info.lastInsertRowid ?? 0),
          changed_db: Number(info.changes ?? 0) > 0,
          changes: Number(info.changes ?? 0),
        },
      };
    }
    const rows = stmt.all(...(this.bound as never[])) as T[];
    return {
      results: rows,
      success: true,
      meta: {
        duration: 1,
        size_after: 0,
        rows_read: rows.length,
        rows_written: 0,
        last_row_id: 0,
        changed_db: false,
        changes: 0,
      },
    };
  }

  async raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
  async raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
  async raw<T = unknown[]>(
    options?: { columnNames?: boolean }
  ): Promise<T[] | [string[], ...T[]]> {
    const rows = (await this.all<Record<string, unknown>>()).results;
    const values = rows.map((r) => Object.values(r)) as T[];
    if (options?.columnNames) {
      const cols = rows[0] ? Object.keys(rows[0]) : [];
      return [cols, ...values];
    }
    return values;
  }
}

export interface MockR2BucketOptions {
  shouldFail?: boolean;
  failOn?: Array<"head" | "get" | "put" | "delete" | "list">;
}

interface StoredMockR2Entry {
  key: string;
  bytes: Uint8Array;
  etag: string;
  uploaded: Date;
  httpMetadata: R2HTTPMetadata;
  customMetadata: Record<string, string>;
}

async function normalizeR2InputBytes(
  value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob
): Promise<Uint8Array> {
  if (value === null) return new Uint8Array(0);
  if (typeof value === "string") return new TextEncoder().encode(value);
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
  }
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (typeof (value as Blob).arrayBuffer === "function") {
    return new Uint8Array(await (value as Blob).arrayBuffer());
  }
  return new Uint8Array(await new Response(value as ReadableStream).arrayBuffer());
}

export function createMockR2Bucket(options?: MockR2BucketOptions): R2Bucket {
  const store = new Map<string, StoredMockR2Entry>();
  let seq = 0;

  const shouldFailOp = (op: "head" | "get" | "put" | "delete" | "list"): boolean => {
    if (options?.failOn) return options.failOn.includes(op);
    return options?.shouldFail === true;
  };

  const toR2Object = (entry: StoredMockR2Entry): R2Object =>
    ({
      key: entry.key,
      version: "v1",
      size: entry.bytes.byteLength,
      etag: entry.etag,
      httpEtag: `"${entry.etag}"`,
      checksums: { toJSON: () => ({}) },
      uploaded: entry.uploaded,
      httpMetadata: { ...entry.httpMetadata },
      customMetadata: { ...entry.customMetadata },
      storageClass: "Standard",
      writeHttpMetadata(headers: Headers) {
        if (entry.httpMetadata.contentType) {
          headers.set("content-type", entry.httpMetadata.contentType);
        }
      },
    }) as unknown as R2Object;

  return {
    async head(key: string) {
      if (shouldFailOp("head")) {
        throw new Error("Simulated R2 head outage");
      }
      const entry = store.get(key);
      return entry ? toR2Object(entry) : null;
    },
    async get(key: string) {
      if (shouldFailOp("get")) {
        throw new Error("Simulated R2 get outage");
      }
      const entry = store.get(key);
      if (!entry) return null;
      const copy = new Uint8Array(entry.bytes);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(copy);
          controller.close();
        },
      });
      return {
        ...toR2Object(entry),
        body: stream,
        bodyUsed: false,
        async arrayBuffer() {
          return copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength);
        },
        async bytes() {
          return copy;
        },
        async text() {
          return new TextDecoder().decode(copy);
        },
        async json<T = unknown>() {
          return JSON.parse(new TextDecoder().decode(copy)) as T;
        },
        async blob() {
          return new Blob([copy]);
        },
      } as unknown as R2ObjectBody;
    },
    async put(
      key: string,
      value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob,
      putOptions?: R2PutOptions
    ) {
      if (shouldFailOp("put")) {
        throw new Error("Simulated R2 put outage");
      }
      const bytes = await normalizeR2InputBytes(value);
      seq++;
      const entry: StoredMockR2Entry = {
        key,
        bytes,
        etag: `mock-etag-${seq}-${bytes.byteLength}`,
        uploaded: new Date(),
        httpMetadata: { ...(putOptions?.httpMetadata as R2HTTPMetadata | undefined) },
        customMetadata: { ...(putOptions?.customMetadata ?? {}) },
      };
      store.set(key, entry);
      return toR2Object(entry);
    },
    async delete(keys: string | string[]) {
      if (shouldFailOp("delete")) {
        throw new Error("Simulated R2 delete outage");
      }
      const keyList = Array.isArray(keys) ? keys : [keys];
      for (const k of keyList) {
        store.delete(k);
      }
    },
    async list(listOptions?: R2ListOptions) {
      if (shouldFailOp("list")) {
        throw new Error("Simulated R2 list outage");
      }
      const prefix = listOptions?.prefix ?? "";
      const limit = listOptions?.limit ?? 1000;
      const objects: R2Object[] = [];
      for (const entry of store.values()) {
        if (!prefix || entry.key.startsWith(prefix)) {
          objects.push(toR2Object(entry));
          if (objects.length >= limit) break;
        }
      }
      return {
        objects,
        truncated: false,
        delimitedPrefixes: [],
      };
    },
    async createMultipartUpload() {
      throw new Error("Not implemented");
    },
    resumeMultipartUpload() {
      throw new Error("Not implemented");
    },
  } as unknown as R2Bucket;
}

export function createTestEncryptionKeyBase64(): string {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) bytes[i] = (i * 7 + 13) & 0xff;
  return Buffer.from(bytes).toString("base64");
}

export function createTestEnv(overrides?: Partial<Env>): { env: Env; db: SqliteD1Database } {
  const db = new SqliteD1Database();
  const env: Env = {
    DB: db as unknown as D1Database,
    ORIGINAL_FILES: createMockR2Bucket(),
    DERIVED_FILES: createMockR2Bucket(),
    CREATIONS_BUCKET: createMockR2Bucket(),
    ACI_VERSION: "0.1.0-test",
    ACI_ENVIRONMENT: "test",
    GOOGLE_OAUTH_REDIRECT_URI: "https://aci-test.workers.dev/v1/drive/oauth/callback",
    TOKEN_ENCRYPTION_KEY: createTestEncryptionKeyBase64(),
    GOOGLE_OAUTH_CLIENT_ID: "test-client-id.apps.googleusercontent.com",
    GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret-placeholder",
    ACI_BOOTSTRAP_SECRET: "test-bootstrap-passphrase",
    ...overrides,
  };
  return { env, db };
}
