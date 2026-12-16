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
    const results: D1Result<T>[] = [];
    for (const stmt of statements) {
      results.push(await stmt.all<T>());
    }
    return results;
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

export function createMockR2Bucket(options?: { shouldFail?: boolean }): R2Bucket {
  return {
    async head() {
      if (options?.shouldFail) {
        throw new Error("Simulated R2 outage");
      }
      return null;
    },
    async get() {
      return null;
    },
    async put() {
      throw new Error("Not implemented in test double");
    },
    async delete() {
      return;
    },
    async list() {
      return { objects: [], truncated: false, delimitedPrefixes: [] };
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
