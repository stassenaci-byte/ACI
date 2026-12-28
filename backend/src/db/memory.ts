import { sanitizeSecretText } from "../ai/improvement-safety.js";
import { computeFreshnessStatus, type FreshnessStatus } from "../ai/knowledge-freshness.js";
import { recordKnowledgeVersion } from "./knowledge-freshness.js";

export type MemoryType =
  | "personal_memory"
  | "project_knowledge"
  | "learned_procedure"
  | "verified_improvement";

export type MemorySourceType =
  | "owner_input"
  | "conversation"
  | "drive_file"
  | "task_outcome"
  | "improvement_engine";

export type MemoryVerificationStatus =
  | "unverified"
  | "corroborated"
  | "verified"
  | "disputed"
  | "deprecated";

export const VALID_MEMORY_TYPES: ReadonlySet<MemoryType> = new Set([
  "personal_memory",
  "project_knowledge",
  "learned_procedure",
  "verified_improvement",
]);

export const VALID_MEMORY_SOURCE_TYPES: ReadonlySet<MemorySourceType> = new Set([
  "owner_input",
  "conversation",
  "drive_file",
  "task_outcome",
  "improvement_engine",
]);

export const VALID_MEMORY_VERIFICATION_STATUSES: ReadonlySet<MemoryVerificationStatus> = new Set([
  "unverified",
  "corroborated",
  "verified",
  "disputed",
  "deprecated",
]);

export interface MemoryItemDto {
  id: string;
  memory_type: MemoryType;
  title: string;
  content: string;
  source_type: MemorySourceType;
  source_ref: string | null;
  source_url?: string | null;
  confidence: number;
  verification_status: MemoryVerificationStatus;
  freshness_status?: FreshnessStatus;
  published_at?: number | null;
  retrieved_at?: number | null;
  last_verified_at?: number | null;
  expires_at?: number | null;
  superseded_by_id?: string | null;
  revision_number?: number;
  last_refresh_error?: string | null;
  tags: string[];
  archived_at: number | null;
  created_at: number;
  updated_at: number;
}

interface MemoryItemRow {
  id: string;
  owner_id: string;
  memory_type: MemoryType;
  title: string;
  content: string;
  source_type: MemorySourceType;
  source_ref: string | null;
  source_url?: string | null;
  confidence: number;
  verification_status: MemoryVerificationStatus;
  freshness_status?: FreshnessStatus | null;
  published_at?: number | null;
  retrieved_at?: number | null;
  last_verified_at?: number | null;
  expires_at?: number | null;
  superseded_by_id?: string | null;
  revision_number?: number | null;
  last_refresh_error?: string | null;
  tags_json: string;
  archived_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface MemoryItemCounts {
  personal_memory: number;
  project_knowledge: number;
  learned_procedure: number;
  verified_improvement: number;
  total_active: number;
}

function parseTags(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((t) => String(t).trim().toLowerCase().slice(0, 40))
      .filter(Boolean)
      .slice(0, 12);
  } catch {
    return [];
  }
}

function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of tags) {
    const clean = String(item ?? "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
    if (out.length >= 12) break;
  }
  return out;
}

function rowToDto(row: MemoryItemRow): MemoryItemDto {
  const freshnessStatus = computeFreshnessStatus({
    verificationStatus: row.verification_status,
    lastVerifiedAt: row.last_verified_at ?? (row.verification_status === "verified" ? row.updated_at : null),
    retrievedAt: row.retrieved_at ?? null,
    publishedAt: row.published_at ?? null,
    expiresAt: row.expires_at ?? null,
    supersededById: row.superseded_by_id ?? null,
  });
  return {
    id: row.id,
    memory_type: row.memory_type,
    title: row.title,
    content: row.content,
    source_type: row.source_type,
    source_ref: row.source_ref ?? null,
    source_url: row.source_url ?? null,
    confidence: Math.min(100, Math.max(0, Math.round(Number(row.confidence)))),
    verification_status: row.verification_status,
    freshness_status: freshnessStatus,
    published_at: row.published_at ?? null,
    retrieved_at: row.retrieved_at ?? null,
    last_verified_at: row.last_verified_at ?? null,
    expires_at: row.expires_at ?? null,
    superseded_by_id: row.superseded_by_id ?? null,
    revision_number: Number(row.revision_number ?? 1),
    last_refresh_error: row.last_refresh_error ?? null,
    tags: parseTags(row.tags_json),
    archived_at: row.archived_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function normalizeMemoryFingerprintText(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}

async function fingerprintMemory(title: string, content: string): Promise<string> {
  const normalized = JSON.stringify([
    normalizeMemoryFingerprintText(title),
    normalizeMemoryFingerprintText(content),
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const MEMORY_SELECT_COLUMNS = `id, owner_id, memory_type, title, content, source_type, source_ref,
  source_url, confidence, verification_status, freshness_status, published_at, retrieved_at,
  last_verified_at, expires_at, superseded_by_id, revision_number, last_refresh_error,
  tags_json, archived_at, created_at, updated_at`;

export async function createMemoryItem(
  db: D1Database,
  params: {
    id?: string;
    ownerId: string;
    memoryType: MemoryType;
    title: string;
    content: string;
    sourceType?: MemorySourceType;
    sourceRef?: string | null;
    confidence?: number;
    verificationStatus?: MemoryVerificationStatus;
    tags?: string[];
    extraSecrets?: string[];
    now?: number;
  }
): Promise<{ item: MemoryItemDto; duplicate: boolean }> {
  const now = params.now ?? Date.now();
  const id = params.id?.trim() || crypto.randomUUID();
  const safeTitle = sanitizeSecretText(params.title.trim(), params.extraSecrets).slice(0, 200);
  const safeContent = sanitizeSecretText(params.content.trim(), params.extraSecrets).slice(0, 8000);
  const memoryFingerprint = await fingerprintMemory(safeTitle, safeContent);
  const sourceType = params.sourceType ?? "owner_input";
  const sourceRef = params.sourceRef?.trim()
    ? sanitizeSecretText(params.sourceRef.trim(), params.extraSecrets).slice(0, 240)
    : null;
  const confidence = Math.min(
    100,
    Math.max(0, Math.round(Number.isFinite(params.confidence) ? Number(params.confidence) : 70))
  );
  const verificationStatus = params.verificationStatus ?? "unverified";
  const tags = normalizeTags(params.tags ?? []);

  // Include legacy rows without fingerprints so this migration is safe for existing memories.
  const candidates = await db
    .prepare(
      `SELECT ${MEMORY_SELECT_COLUMNS}, memory_fingerprint
       FROM memory_items
       WHERE owner_id = ? AND archived_at IS NULL
         AND (memory_fingerprint = ? OR memory_fingerprint IS NULL)`
    )
    .bind(params.ownerId, memoryFingerprint)
    .all<MemoryItemRow & { memory_fingerprint: string | null }>();

  for (const candidate of candidates.results) {
    const matches =
      candidate.memory_fingerprint === memoryFingerprint ||
      (candidate.memory_fingerprint === null &&
        (await fingerprintMemory(candidate.title, candidate.content)) === memoryFingerprint);
    if (matches) {
      // Backfill a matching legacy row so the unique index also protects it from
      // later concurrent creates. The duplicate response remains safe if a
      // concurrent backfill or an older duplicate row prevents this update.
      if (candidate.memory_fingerprint === null) {
        try {
          await db
            .prepare(
              `UPDATE memory_items
               SET memory_fingerprint = ?
               WHERE owner_id = ? AND id = ? AND archived_at IS NULL
                 AND memory_fingerprint IS NULL`
            )
            .bind(memoryFingerprint, params.ownerId, candidate.id)
            .run();
        } catch {
          // The existing row is still returned as the duplicate; do not create another.
        }
      }
      return { item: rowToDto(candidate), duplicate: true };
    }
  }

  try {
    await db
      .prepare(
        `INSERT INTO memory_items (
           id, owner_id, memory_type, title, content, source_type, source_ref,
           confidence, verification_status, tags_json, memory_fingerprint,
           archived_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
      )
      .bind(
        id,
        params.ownerId,
        params.memoryType,
        safeTitle,
        safeContent,
        sourceType,
        sourceRef,
        confidence,
        verificationStatus,
        JSON.stringify(tags),
        memoryFingerprint,
        now,
        now
      )
      .run();
  } catch (error) {
    // The partial unique index closes the race between simultaneous create requests.
    const concurrentDuplicate = await db
      .prepare(
        `SELECT ${MEMORY_SELECT_COLUMNS}
         FROM memory_items
         WHERE owner_id = ? AND memory_fingerprint = ? AND archived_at IS NULL
         LIMIT 1`
      )
      .bind(params.ownerId, memoryFingerprint)
      .first<MemoryItemRow>();
    if (concurrentDuplicate) {
      return { item: rowToDto(concurrentDuplicate), duplicate: true };
    }
    throw error;
  }

  return {
    item: {
      id,
      memory_type: params.memoryType,
      title: safeTitle,
      content: safeContent,
      source_type: sourceType,
      source_ref: sourceRef,
      confidence,
      verification_status: verificationStatus,
      tags,
      archived_at: null,
      created_at: now,
      updated_at: now,
    },
    duplicate: false,
  };
}

export async function getMemoryItemById(
  db: D1Database,
  ownerId: string,
  id: string
): Promise<MemoryItemDto | null> {
  const row = await db
    .prepare(
      `SELECT id, owner_id, memory_type, title, content, source_type, source_ref,
              source_url, confidence, verification_status, freshness_status, published_at,
              retrieved_at, last_verified_at, expires_at, superseded_by_id, revision_number,
              last_refresh_error, tags_json, archived_at, created_at, updated_at
       FROM memory_items
       WHERE owner_id = ? AND id = ?
       LIMIT 1`
    )
    .bind(ownerId, id)
    .first<MemoryItemRow>();
  return row ? rowToDto(row) : null;
}

export async function listMemoryItems(
  db: D1Database,
  ownerId: string,
  options: {
    memoryType?: MemoryType;
    verificationStatus?: MemoryVerificationStatus;
    query?: string;
    includeArchived?: boolean;
    limit?: number;
  } = {}
): Promise<MemoryItemDto[]> {
  const clauses = ["owner_id = ?"];
  const params: unknown[] = [ownerId];

  if (!options.includeArchived) {
    clauses.push("archived_at IS NULL");
  }
  if (options.memoryType) {
    clauses.push("memory_type = ?");
    params.push(options.memoryType);
  }
  if (options.verificationStatus) {
    clauses.push("verification_status = ?");
    params.push(options.verificationStatus);
  }
  const q = options.query?.trim();
  if (q) {
    const escaped = q.replace(/[%_\\]/g, "\\$&");
    const like = `%${escaped}%`;
    clauses.push("(title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' OR tags_json LIKE ? ESCAPE '\\')");
    params.push(like, like, like);
  }

  const limit = Math.min(200, Math.max(1, options.limit ?? 60));
  params.push(limit);

  try {
    const res = await db
      .prepare(
        `SELECT id, owner_id, memory_type, title, content, source_type, source_ref, source_url,
                confidence, verification_status, freshness_status, published_at, retrieved_at,
                last_verified_at, expires_at, superseded_by_id, revision_number,
                last_refresh_error, tags_json, archived_at, created_at, updated_at
         FROM memory_items
         WHERE ${clauses.join(" AND ")}
         ORDER BY updated_at DESC, created_at DESC, rowid DESC
         LIMIT ?`
      )
      .bind(...params)
      .all<MemoryItemRow>();

    return res.results.map(rowToDto);
  } catch {
    const res = await db
      .prepare(
        `SELECT id, owner_id, memory_type, title, content, source_type, source_ref,
                confidence, verification_status, tags_json, archived_at, created_at, updated_at
         FROM memory_items
         WHERE ${clauses.join(" AND ")}
         ORDER BY updated_at DESC, created_at DESC, rowid DESC
         LIMIT ?`
      )
      .bind(...params)
      .all<MemoryItemRow>();

    return res.results.map(rowToDto);
  }
}

export class DuplicateActiveMemoryError extends Error {
  constructor() {
    super("An active memory with the same normalized title and content already exists.");
    this.name = "DuplicateActiveMemoryError";
  }
}

export async function updateMemoryItem(
  db: D1Database,
  ownerId: string,
  id: string,
  updates: {
    memoryType?: MemoryType;
    title?: string;
    content?: string;
    sourceRef?: string | null;
    confidence?: number;
    verificationStatus?: MemoryVerificationStatus;
    tags?: string[];
    archived?: boolean;
    extraSecrets?: string[];
    now?: number;
  }
): Promise<MemoryItemDto | null> {
  const existing = await getMemoryItemById(db, ownerId, id);
  if (!existing) return null;

  const now = updates.now ?? Date.now();
  const nextType = updates.memoryType ?? existing.memory_type;
  const nextTitle =
    updates.title !== undefined
      ? sanitizeSecretText(updates.title.trim(), updates.extraSecrets).slice(0, 200)
      : existing.title;
  const nextContent =
    updates.content !== undefined
      ? sanitizeSecretText(updates.content.trim(), updates.extraSecrets).slice(0, 8000)
      : existing.content;
  const nextSourceRef =
    updates.sourceRef !== undefined
      ? updates.sourceRef?.trim()
        ? sanitizeSecretText(updates.sourceRef.trim(), updates.extraSecrets).slice(0, 240)
        : null
      : existing.source_ref;
  const nextConfidence =
    updates.confidence !== undefined
      ? Math.min(100, Math.max(0, Math.round(updates.confidence)))
      : existing.confidence;
  const nextStatus = updates.verificationStatus ?? existing.verification_status;
  const nextFingerprint = await fingerprintMemory(nextTitle, nextContent);
  if (updates.archived !== true) {
    const duplicate = await db
      .prepare(
        `SELECT id FROM memory_items
         WHERE owner_id = ? AND id != ? AND memory_fingerprint = ? AND archived_at IS NULL
         LIMIT 1`
      )
      .bind(ownerId, id, nextFingerprint)
      .first<{ id: string }>();
    if (duplicate) throw new DuplicateActiveMemoryError();
  }
  const nextTags = updates.tags !== undefined ? normalizeTags(updates.tags) : existing.tags;
  const nextArchivedAt =
    updates.archived === true
      ? existing.archived_at ?? now
      : updates.archived === false
        ? null
        : existing.archived_at;

  const changed =
    nextType !== existing.memory_type ||
    nextTitle !== existing.title ||
    nextContent !== existing.content ||
    nextSourceRef !== existing.source_ref ||
    nextConfidence !== existing.confidence ||
    nextStatus !== existing.verification_status ||
    JSON.stringify(nextTags) !== JSON.stringify(existing.tags);

  if (changed) {
    const versionId = await recordKnowledgeVersion(db, ownerId, {
      memoryItemId: id,
      revisionNumber: existing.revision_number ?? 1,
      title: existing.title,
      content: existing.content,
      sourceType: existing.source_type,
      sourceRef: existing.source_ref,
      sourceUrl: existing.source_url ?? null,
      confidence: existing.confidence,
      verificationStatus: existing.verification_status,
      freshnessStatus: existing.freshness_status ?? "unverified",
      publishedAt: existing.published_at ?? null,
      retrievedAt: existing.retrieved_at ?? null,
      lastVerifiedAt: existing.last_verified_at ?? null,
      expiresAt: existing.expires_at ?? null,
      changeReason: "owner_edit",
      now,
    });
    if (!versionId) {
      throw new Error("Could not preserve the previous memory revision; the update was not applied.");
    }
  }

  try {
    await db
      .prepare(
        `UPDATE memory_items
         SET memory_type = ?, title = ?, content = ?, source_ref = ?,
             confidence = ?, verification_status = ?, tags_json = ?, memory_fingerprint = ?,
             archived_at = ?, revision_number = revision_number + ?, updated_at = ?
         WHERE owner_id = ? AND id = ?`
      )
      .bind(
        nextType,
        nextTitle,
        nextContent,
        nextSourceRef,
        nextConfidence,
        nextStatus,
        JSON.stringify(nextTags),
        nextFingerprint,
        nextArchivedAt,
        changed ? 1 : 0,
        now,
        ownerId,
        id
      )
      .run();
  } catch (error) {
    if (updates.archived !== true) {
      const duplicate = await db
        .prepare(
          `SELECT id FROM memory_items
           WHERE owner_id = ? AND id != ? AND memory_fingerprint = ? AND archived_at IS NULL
           LIMIT 1`
        )
        .bind(ownerId, id, nextFingerprint)
        .first<{ id: string }>();
      if (duplicate) throw new DuplicateActiveMemoryError();
    }
    throw error;
  }

  return {
    ...existing,
    memory_type: nextType,
    title: nextTitle,
    content: nextContent,
    source_ref: nextSourceRef,
    confidence: nextConfidence,
    verification_status: nextStatus,
    tags: nextTags,
    archived_at: nextArchivedAt,
    revision_number: (existing.revision_number ?? 1) + (changed ? 1 : 0),
    updated_at: now,
  };
}

export async function archiveMemoryItem(
  db: D1Database,
  ownerId: string,
  id: string,
  now = Date.now()
): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE memory_items
       SET archived_at = COALESCE(archived_at, ?), updated_at = ?
       WHERE owner_id = ? AND id = ?`
    )
    .bind(now, now, ownerId, id)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

export async function getMemoryItemCounts(
  db: D1Database,
  ownerId: string
): Promise<MemoryItemCounts> {
  const res = await db
    .prepare(
      `SELECT memory_type, COUNT(*) AS cnt
       FROM memory_items
       WHERE owner_id = ? AND archived_at IS NULL
       GROUP BY memory_type`
    )
    .bind(ownerId)
    .all<{ memory_type: string; cnt: number }>();

  const counts: MemoryItemCounts = {
    personal_memory: 0,
    project_knowledge: 0,
    learned_procedure: 0,
    verified_improvement: 0,
    total_active: 0,
  };

  for (const row of res.results) {
    const n = Number(row.cnt);
    if (row.memory_type === "personal_memory") counts.personal_memory = n;
    if (row.memory_type === "project_knowledge") counts.project_knowledge = n;
    if (row.memory_type === "learned_procedure") counts.learned_procedure = n;
    if (row.memory_type === "verified_improvement") counts.verified_improvement = n;
    counts.total_active += n;
  }

  return counts;
}
