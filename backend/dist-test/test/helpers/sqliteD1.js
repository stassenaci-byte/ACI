import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
/**
 * Real SQLite-backed D1Database test adapter using Node 22's built-in `node:sqlite`.
 * Executes all `migrations/*.sql` DDL files in lexical order and parameterized queries.
 */
export class SqliteD1Database {
    raw;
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
    prepare(query) {
        return new SqliteD1PreparedStatement(this.raw, query, []);
    }
    async batch(statements) {
        const results = [];
        for (const stmt of statements) {
            results.push(await stmt.all());
        }
        return results;
    }
    async exec(query) {
        this.raw.exec(query);
        return { count: 1, duration: 1 };
    }
    async dump() {
        return new ArrayBuffer(0);
    }
    withSession() {
        throw new Error("withSession not needed in unit tests");
    }
}
class SqliteD1PreparedStatement {
    db;
    sql;
    bound;
    constructor(db, sql, bound) {
        this.db = db;
        this.sql = sql;
        this.bound = bound;
    }
    bind(...values) {
        const normalized = values.map((v) => {
            if (v === undefined)
                return null;
            if (typeof v === "boolean")
                return v ? 1 : 0;
            return v;
        });
        return new SqliteD1PreparedStatement(this.db, this.sql, normalized);
    }
    async first(colName) {
        const stmt = this.db.prepare(this.sql);
        const row = stmt.get(...this.bound);
        if (!row)
            return null;
        if (colName) {
            return row[colName] ?? null;
        }
        return row;
    }
    async run() {
        const stmt = this.db.prepare(this.sql);
        const info = stmt.run(...this.bound);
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
    async all() {
        const stmt = this.db.prepare(this.sql);
        const rows = stmt.all(...this.bound);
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
    async raw(options) {
        const rows = (await this.all()).results;
        const values = rows.map((r) => Object.values(r));
        if (options?.columnNames) {
            const cols = rows[0] ? Object.keys(rows[0]) : [];
            return [cols, ...values];
        }
        return values;
    }
}
async function normalizeR2InputBytes(value) {
    if (value === null)
        return new Uint8Array(0);
    if (typeof value === "string")
        return new TextEncoder().encode(value);
    if (value instanceof Uint8Array)
        return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) {
        return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    }
    if (value instanceof ArrayBuffer)
        return new Uint8Array(value);
    if (typeof value.arrayBuffer === "function") {
        return new Uint8Array(await value.arrayBuffer());
    }
    return new Uint8Array(await new Response(value).arrayBuffer());
}
export function createMockR2Bucket(options) {
    const store = new Map();
    let seq = 0;
    const shouldFailOp = (op) => {
        if (options?.failOn)
            return options.failOn.includes(op);
        return options?.shouldFail === true;
    };
    const toR2Object = (entry) => ({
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
        writeHttpMetadata(headers) {
            if (entry.httpMetadata.contentType) {
                headers.set("content-type", entry.httpMetadata.contentType);
            }
        },
    });
    return {
        async head(key) {
            if (shouldFailOp("head")) {
                throw new Error("Simulated R2 head outage");
            }
            const entry = store.get(key);
            return entry ? toR2Object(entry) : null;
        },
        async get(key) {
            if (shouldFailOp("get")) {
                throw new Error("Simulated R2 get outage");
            }
            const entry = store.get(key);
            if (!entry)
                return null;
            const copy = new Uint8Array(entry.bytes);
            const stream = new ReadableStream({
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
                async json() {
                    return JSON.parse(new TextDecoder().decode(copy));
                },
                async blob() {
                    return new Blob([copy]);
                },
            };
        },
        async put(key, value, putOptions) {
            if (shouldFailOp("put")) {
                throw new Error("Simulated R2 put outage");
            }
            const bytes = await normalizeR2InputBytes(value);
            seq++;
            const entry = {
                key,
                bytes,
                etag: `mock-etag-${seq}-${bytes.byteLength}`,
                uploaded: new Date(),
                httpMetadata: { ...putOptions?.httpMetadata },
                customMetadata: { ...(putOptions?.customMetadata ?? {}) },
            };
            store.set(key, entry);
            return toR2Object(entry);
        },
        async delete(keys) {
            if (shouldFailOp("delete")) {
                throw new Error("Simulated R2 delete outage");
            }
            const keyList = Array.isArray(keys) ? keys : [keys];
            for (const k of keyList) {
                store.delete(k);
            }
        },
        async list(listOptions) {
            if (shouldFailOp("list")) {
                throw new Error("Simulated R2 list outage");
            }
            const prefix = listOptions?.prefix ?? "";
            const limit = listOptions?.limit ?? 1000;
            const objects = [];
            for (const entry of store.values()) {
                if (!prefix || entry.key.startsWith(prefix)) {
                    objects.push(toR2Object(entry));
                    if (objects.length >= limit)
                        break;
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
    };
}
export function createTestEncryptionKeyBase64() {
    const bytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++)
        bytes[i] = (i * 7 + 13) & 0xff;
    return Buffer.from(bytes).toString("base64");
}
export function createTestEnv(overrides) {
    const db = new SqliteD1Database();
    const env = {
        DB: db,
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
//# sourceMappingURL=sqliteD1.js.map