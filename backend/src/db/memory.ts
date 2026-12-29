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

export interface CreateMemoryItemResult {
  item: MemoryItemDto;
  duplicate: boolean;
  existing_id: string | null;
  fingerprint: string;
}

export class MemoryConflictError extends Error {
  readonly code = "DUPLICATE_MEMORY_CONFLICT" as const;

  constructor(
    message: string,
    public readonly existingId: string,
    public readonly fingerprint: string
  ) {
    super(message);
    this.name = "MemoryConflictError";
  }
}

export function normalizeMemoryText(text: string): string {
  return text.normalize("NFC").toLowerCase().trim().replace(/\s+/g, " ");
}

export async function computeMemoryContentFingerprint(
  title: string,
  content: string
): Promise<string> {
  const canonical = `${normalizeMemoryText(title)}\u0000${normalizeMemoryText(content)}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function isMissingFingerprintColumnError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return /no such column:\s*content_fingerprint/i.test(msg);
}

function isActiveFingerprintUniqueViolation(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return (
    /unique constraint failed/i.test(msg) &&
    /(content_fingerprint|idx_memory_items_owner_active_fingerprint)/i.test(msg)
  );
}

async function selectActiveMemoryByFingerprint(
  db: D1Database,
  ownerId: string,
  fingerprint: string,
  excludeId?: string
): Promise<MemoryItemDto | null> {
  const excludeClause = excludeId ? "AND id != ?" : "";
  const binds = excludeId ? [ownerId, fingerprint, excludeId] : [ownerId, fingerprint];
  let columnAvailable = true;

  try {
    const row = await db
      .prepare(
        `SELECT id, owner_id, memory_type, title, content, source_type, source_ref,
                source_url, confidence, verification_status, freshness_status, published_at,
                retrieved_at, last_verified_at, expires_at, superseded_by_id, revision_number,
                last_refresh_error, tags_json, archived_at, created_at, updated_at
         FROM memory_items
         WHERE owner_id = ? AND archived_at IS NULL AND content_fingerprint = ? ${excludeClause}
         LIMIT 1`
      )
      .bind(...binds)
      .first<MemoryItemRow>();
    if (row) return rowToDto(row);
  } catch (error) {
    if (isMissingFingerprintColumnError(error)) {
      columnAvailable = false;
    } else {
      // Older test schemas might omit freshness columns (0011); retry minimal columns
      try {
        const row = await db
          .prepare(
            `SELECT id, owner_id, memory_type, title, content, source_type, source_ref,
                    confidence, verification_status, tags_json, archived_at, created_at, updated_at
             FROM memory_items
             WHERE owner_id = ? AND archived_at IS NULL AND content_fingerprint = ? ${excludeClause}
             LIMIT 1`
          )
          .bind(...binds)
          .first<MemoryItemRow>();
        if (row) return rowToDto(row);
      } catch (innerError) {
        if (isMissingFingerprintColumnError(innerError)) {
          columnAvailable = false;
        } else {
          throw innerError;
        }
      }
    }
  }

  // Scan legacy active rows (content_fingerprint IS NULL) or all active rows on pre-0015 DBs.
  const scanWhere = columnAvailable
    ? `owner_id = ? AND archived_at IS NULL AND content_fingerprint IS NULL ${excludeClause}`
    : `owner_id = ? AND archived_at IS NULL ${excludeClause}`;
  const scanBinds = excludeId ? [ownerId, excludeId] : [ownerId];

  let legacyRows: MemoryItemRow[] = [];
  try {
    const res = await db
      .prepare(
        `SELECT id, owner_id, memory_type, title, content, source_type, source_ref,
                source_url, confidence, verification_status, freshness_status, published_at,
                retrieved_at, last_verified_at, expires_at, superseded_by_id, revision_number,
                last_refresh_error, tags_json, archived_at, created_at, updated_at
         FROM memory_items
         WHERE ${scanWhere}
         ORDER BY created_at ASC, rowid ASC
         LIMIT 500`
      )
      .bind(...scanBinds)
      .all<MemoryItemRow>();
    legacyRows = res.results;
  } catch {
    const res = await db
      .prepare(
        `SELECT id, owner_id, memory_type, title, content, source_type, source_ref,
                confidence, verification_status, tags_json, archived_at, created_at, updated_at
         FROM memory_items
         WHERE ${scanWhere}
         ORDER BY created_at ASC, rowid ASC
         LIMIT 500`
      )
      .bind(...scanBinds)
      .all<MemoryItemRow>();
    legacyRows = res.results;
  }

  for (const row of legacyRows) {
    const rowFingerprint = await computeMemoryContentFingerprint(row.title, row.content);
    if (rowFingerprint === fingerprint) {
      return rowToDto(row);
    }
  }

  return null;
}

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
): Promise<CreateMemoryItemResult> {
  const now = params.now ?? Date.now();
  const id = params.id?.trim() || crypto.randomUUID();
  const safeTitle = sanitizeSecretText(params.title.trim(), params.extraSecrets).slice(0, 200);
  const safeContent = sanitizeSecretText(params.content.trim(), params.extraSecrets).slice(0, 8000);
  const sourceType = params.sourceType ?? "owner_input";
  const sourceRef = params.sourceRef?.trim()
    ? sanitizeSecretText(params.sourceRef.trim(), params.extraSecrets).slice(0, 240)
    : null;
  const confidence = Math.min(
    100,
    Math.max(0, Math.round(Number.isFinite(params.confidence) ? Number(params.confidence) : 70))
  );
  // Fail-closed: verified_improvement requires explicit verified status only when backed by evidence
  const verificationStatus = params.verificationStatus ?? "unverified";
  const tags = normalizeTags(params.tags ?? []);
  const fingerprint = await computeMemoryContentFingerprint(safeTitle, safeContent);

  const existing = await selectActiveMemoryByFingerprint(db, params.ownerId, fingerprint);
  if (existing) {
    return {
      item: existing,
      duplicate: true,
      existing_id: existing.id,
      fingerprint,
    };
  }

  try {
    await db
      .prepare(
        `INSERT INTO memory_items (
           id, owner_id, memory_type, title, content, source_type, source_ref,
           confidence, verification_status, tags_json, content_fingerprint,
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
        fingerprint,
        now,
        now
      )
      .run();
  } catch (error) {
    if (isActiveFingerprintUniqueViolation(error)) {
      const winner = await selectActiveMemoryByFingerprint(db, params.ownerId, fingerprint);
      if (winner) {
        return {
          item: winner,
          duplicate: true,
          existing_id: winner.id,
          fingerprint,
        };
      }
      throw new MemoryConflictError(
        "A duplicate active memory item was created concurrently.",
        id,
        fingerprint
      );
    }
    if (isMissingFingerprintColumnError(error)) {
      await db
        .prepare(
          `INSERT INTO memory_items (
             id, owner_id, memory_type, title, content, source_type, source_ref,
             confidence, verification_status, tags_json, archived_at, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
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
          now,
          now
        )
        .run();
    } else {
      throw error;
    }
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
    existing_id: null,
    fingerprint,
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
  const nextTags = updates.tags !== undefined ? normalizeTags(updates.tags) : existing.tags;
  const nextArchivedAt =
    updates.archived === true
      ? existing.archived_at ?? now
      : updates.archived === false
        ? null
        : existing.archived_at;

  const nextFingerprint = await computeMemoryContentFingerprint(nextTitle, nextContent);
  if (nextArchivedAt === null) {
    const conflict = await selectActiveMemoryByFingerprint(db, ownerId, nextFingerprint, id);
    if (conflict) {
      throw new MemoryConflictError(
        `An active memory item with the same normalized title and content already exists (${conflict.id}).`,
        conflict.id,
        nextFingerprint
      );
    }
  }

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
             confidence = ?, verification_status = ?, tags_json = ?,
             content_fingerprint = ?, archived_at = ?, revision_number = revision_number + ?, updated_at = ?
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
    if (isActiveFingerprintUniqueViolation(error)) {
      const conflict = await selectActiveMemoryByFingerprint(db, ownerId, nextFingerprint, id);
      throw new MemoryConflictError(
        `An active memory item with the same normalized title and content already exists${conflict ? ` (${conflict.id})` : ""}.`,
        conflict?.id ?? id,
        nextFingerprint
      );
    }
    if (isMissingFingerprintColumnError(error)) {
      await db
        .prepare(
          `UPDATE memory_items
           SET memory_type = ?, title = ?, content = ?, source_ref = ?,
               confidence = ?, verification_status = ?, tags_json = ?,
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
          nextArchivedAt,
          changed ? 1 : 0,
          now,
          ownerId,
          id
        )
        .run();
    } else {
      throw error;
    }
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
