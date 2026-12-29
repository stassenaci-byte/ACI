/**
 * D1 persistence helpers for knowledge freshness metadata, immutable version history,
 * conflict-safe updates, and live retrieval audit logging (migration 0011).
 */
import {
  computeFreshnessStatus,
  getTrustedSystemTime,
  shouldAllowSourceOverwrite,
  type FreshnessStatus,
  type LiveRetrievalAttempt,
  type LiveRetrievedItem,
} from "../ai/knowledge-freshness.js";
import { sanitizeSecretText } from "../ai/improvement-safety.js";

export interface KnowledgeVersionDto {
  id: string;
  memory_item_id: string;
  revision_number: number;
  title: string;
  content: string;
  source_type: string;
  source_ref: string | null;
  source_url: string | null;
  confidence: number;
  verification_status: string;
  freshness_status: FreshnessStatus;
  published_at: number | null;
  retrieved_at: number | null;
  last_verified_at: number | null;
  expires_at: number | null;
  change_reason: string;
  created_at: number;
}

export interface RetrievalLogDto {
  id: string;
  query: string;
  source_id: string;
  source_url: string | null;
  status: "succeeded" | "empty" | "failed" | "blocked_injection";
  result_count: number;
  http_status: number | null;
  error_message: string | null;
  latency_ms: number;
  retrieved_at: number;
}

export interface FreshnessStatusCounts {
  current_verified: number;
  valid_older: number;
  potentially_outdated: number;
  unverified: number;
  superseded: number;
  contradicted: number;
  total: number;
}

export interface ExtendedMemoryFreshnessRow {
  id: string;
  memory_type: string;
  title: string;
  content: string;
  source_type: string;
  source_ref: string | null;
  source_url: string | null;
  confidence: number;
  verification_status: string;
  freshness_status: FreshnessStatus;
  published_at: number | null;
  retrieved_at: number | null;
  last_verified_at: number | null;
  expires_at: number | null;
  superseded_by_id: string | null;
  revision_number: number;
  last_refresh_error: string | null;
  archived_at: number | null;
  created_at: number;
  updated_at: number;
}

export async function logKnowledgeRetrievalAttempts(
  db: D1Database,
  ownerId: string,
  query: string,
  attempts: LiveRetrievalAttempt[],
  extraSecrets: string[] = []
): Promise<boolean> {
  if (attempts.length === 0) return true;
  const safeQuery = sanitizeSecretText(query.trim(), extraSecrets).slice(0, 240);
  let persisted = true;
  for (const a of attempts) {
    try {
      await db
        .prepare(
          `INSERT INTO knowledge_retrieval_logs (
             id, owner_id, query, source_id, source_url, status,
             result_count, http_status, error_message, latency_ms, retrieved_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          crypto.randomUUID(),
          ownerId,
          safeQuery,
          a.sourceId.slice(0, 80),
          a.sourceUrl ? sanitizeSecretText(a.sourceUrl, extraSecrets).slice(0, 320) : null,
          a.status,
          Math.max(0, a.resultCount),
          a.httpStatus ?? null,
          a.errorMessage ? sanitizeSecretText(a.errorMessage, extraSecrets).slice(0, 300) : null,
          Math.max(0, Math.round(a.latencyMs)),
          a.retrievedAt
        )
        .run();
    } catch {
      // Non-fatal if migration 0011 has not yet been applied on an older DB
      persisted = false;
      break;
    }
  }
  return persisted;
}

export async function listRecentRetrievalLogs(
  db: D1Database,
  ownerId: string,
  limit = 20
): Promise<RetrievalLogDto[]> {
  try {
    const res = await db
      .prepare(
        `SELECT id, query, source_id, source_url, status, result_count,
                http_status, error_message, latency_ms, retrieved_at
         FROM knowledge_retrieval_logs
         WHERE owner_id = ?
         ORDER BY retrieved_at DESC, rowid DESC
         LIMIT ?`
      )
      .bind(ownerId, Math.min(100, Math.max(1, limit)))
      .all<RetrievalLogDto>();
    return res.results;
  } catch {
    return [];
  }
}

export async function getLastSuccessfulRetrieval(
  db: D1Database,
  ownerId: string
): Promise<RetrievalLogDto | null> {
  try {
    return await db
      .prepare(
        `SELECT id, query, source_id, source_url, status, result_count,
                http_status, error_message, latency_ms, retrieved_at
         FROM knowledge_retrieval_logs
         WHERE owner_id = ? AND status = 'succeeded' AND result_count > 0
         ORDER BY retrieved_at DESC, rowid DESC
         LIMIT 1`
      )
      .bind(ownerId)
      .first<RetrievalLogDto>();
  } catch {
    return null;
  }
}

export async function getRecentRetrievalFailureStats(
  db: D1Database,
  ownerId: string,
  windowMs = 24 * 60 * 60 * 1000
): Promise<{ total: number; failed: number; succeeded: number; blockedInjection: number }> {
  const since = getTrustedSystemTime().epochMs - windowMs;
  try {
    const row = await db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
                SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END) AS succeeded,
                SUM(CASE WHEN status = 'blocked_injection' THEN 1 ELSE 0 END) AS blocked
         FROM knowledge_retrieval_logs
         WHERE owner_id = ? AND retrieved_at >= ?`
      )
      .bind(ownerId, since)
      .first<{ total: number; failed: number | null; succeeded: number | null; blocked: number | null }>();
    return {
      total: Number(row?.total ?? 0),
      failed: Number(row?.failed ?? 0),
      succeeded: Number(row?.succeeded ?? 0),
      blockedInjection: Number(row?.blocked ?? 0),
    };
  } catch {
    return { total: 0, failed: 0, succeeded: 0, blockedInjection: 0 };
  }
}

export async function recordKnowledgeVersion(
  db: D1Database,
  ownerId: string,
  snapshot: {
    memoryItemId: string;
    revisionNumber: number;
    title: string;
    content: string;
    sourceType: string;
    sourceRef: string | null;
    sourceUrl: string | null;
    confidence: number;
    verificationStatus: string;
    freshnessStatus: FreshnessStatus;
    publishedAt: number | null;
    retrievedAt: number | null;
    lastVerifiedAt: number | null;
    expiresAt: number | null;
    changeReason: string;
    now?: number;
  }
): Promise<string | null> {
  const id = crypto.randomUUID();
  const now = snapshot.now ?? getTrustedSystemTime().epochMs;
  try {
    await db
      .prepare(
        `INSERT OR IGNORE INTO knowledge_versions (
           id, owner_id, memory_item_id, revision_number, title, content,
           source_type, source_ref, source_url, confidence, verification_status,
           freshness_status, published_at, retrieved_at, last_verified_at,
           expires_at, change_reason, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        ownerId,
        snapshot.memoryItemId,
        snapshot.revisionNumber,
        snapshot.title,
        snapshot.content,
        snapshot.sourceType,
        snapshot.sourceRef,
        snapshot.sourceUrl,
        snapshot.confidence,
        snapshot.verificationStatus,
        snapshot.freshnessStatus,
        snapshot.publishedAt,
        snapshot.retrievedAt,
        snapshot.lastVerifiedAt,
        snapshot.expiresAt,
        snapshot.changeReason.slice(0, 240),
        now
      )
      .run();
    const stored = await db
      .prepare(
        `SELECT id FROM knowledge_versions
         WHERE owner_id = ? AND memory_item_id = ? AND revision_number = ?
         LIMIT 1`
      )
      .bind(ownerId, snapshot.memoryItemId, snapshot.revisionNumber)
      .first<{ id: string }>();
    return stored?.id ?? null;
  } catch {
    return null;
  }
}

export async function listKnowledgeVersions(
  db: D1Database,
  ownerId: string,
  memoryItemId: string,
  limit = 25
): Promise<KnowledgeVersionDto[]> {
  const res = await db
    .prepare(
      `SELECT id, memory_item_id, revision_number, title, content, source_type,
              source_ref, source_url, confidence, verification_status, freshness_status,
              published_at, retrieved_at, last_verified_at, expires_at, change_reason, created_at
       FROM knowledge_versions
       WHERE owner_id = ? AND memory_item_id = ?
       ORDER BY revision_number DESC, created_at DESC
       LIMIT ?`
    )
    .bind(ownerId, memoryItemId, Math.min(100, Math.max(1, limit)))
    .all<KnowledgeVersionDto>();
  return res.results;
}

export async function getFreshnessStatusCounts(
  db: D1Database,
  ownerId: string,
  nowMs?: number
): Promise<FreshnessStatusCounts> {
  const counts: FreshnessStatusCounts = {
    current_verified: 0,
    valid_older: 0,
    potentially_outdated: 0,
    unverified: 0,
    superseded: 0,
    contradicted: 0,
    total: 0,
  };
  try {
    const res = await db
      .prepare(
        `SELECT verification_status, freshness_status, last_verified_at,
                retrieved_at, published_at, expires_at, superseded_by_id
         FROM memory_items
         WHERE owner_id = ? AND archived_at IS NULL`
      )
      .bind(ownerId)
      .all<{
        verification_status: string;
        freshness_status: string;
        last_verified_at: number | null;
        retrieved_at: number | null;
        published_at: number | null;
        expires_at: number | null;
        superseded_by_id: string | null;
      }>();

    for (const row of res.results) {
      const computed = computeFreshnessStatus({
        verificationStatus: row.verification_status,
        lastVerifiedAt: row.last_verified_at,
        retrievedAt: row.retrieved_at,
        publishedAt: row.published_at,
        expiresAt: row.expires_at,
        supersededById: row.superseded_by_id,
        nowMs,
      });
      counts[computed] += 1;
      counts.total += 1;
    }
  } catch {
    // Fallback for pre-0011 schemas: classify existing rows as unverified/valid_older
    const res = await db
      .prepare(
        `SELECT verification_status, updated_at
         FROM memory_items
         WHERE owner_id = ? AND archived_at IS NULL`
      )
      .bind(ownerId)
      .all<{ verification_status: string; updated_at: number }>();
    for (const row of res.results) {
      const computed = computeFreshnessStatus({
        verificationStatus: row.verification_status,
        lastVerifiedAt: row.verification_status === "verified" ? row.updated_at : null,
        nowMs,
      });
      counts[computed] += 1;
      counts.total += 1;
    }
  }
  return counts;
}

export async function listOutdatedMemoryItems(
  db: D1Database,
  ownerId: string,
  limit = 20,
  nowMs?: number
): Promise<ExtendedMemoryFreshnessRow[]> {
  try {
    const res = await db
      .prepare(
        `SELECT id, memory_type, title, content, source_type, source_ref, source_url,
                confidence, verification_status, freshness_status, published_at, retrieved_at,
                last_verified_at, expires_at, superseded_by_id, revision_number,
                last_refresh_error, archived_at, created_at, updated_at
         FROM memory_items
         WHERE owner_id = ? AND archived_at IS NULL
         ORDER BY COALESCE(last_verified_at, retrieved_at, updated_at) ASC
         LIMIT ?`
      )
      .bind(ownerId, Math.min(100, Math.max(1, limit * 3)))
      .all<ExtendedMemoryFreshnessRow>();

    return res.results
      .map((row) => ({
        ...row,
        freshness_status: computeFreshnessStatus({
          verificationStatus: row.verification_status,
          lastVerifiedAt: row.last_verified_at,
          retrievedAt: row.retrieved_at,
          publishedAt: row.published_at,
          expiresAt: row.expires_at,
          supersededById: row.superseded_by_id,
          nowMs,
        }),
      }))
      .filter((r) => r.freshness_status === "potentially_outdated" || r.freshness_status === "unverified" || r.freshness_status === "contradicted")
      .slice(0, limit);
  } catch {
    return [];
  }
}

export async function upsertFreshKnowledgeRecord(
  db: D1Database,
  ownerId: string,
  item: LiveRetrievedItem,
  options: {
    extraSecrets?: string[];
    nowMs?: number;
  } = {}
): Promise<{
  action: "created" | "updated" | "kept_existing" | "flagged_conflict";
  memoryItemId: string;
  revisionNumber: number;
  reason: string;
}> {
  const now = options.nowMs ?? getTrustedSystemTime().epochMs;
  const safeTitle = sanitizeSecretText(item.title.trim(), options.extraSecrets).slice(0, 200);
  const safeContent = sanitizeSecretText((item.articleText ?? item.summary).trim(), options.extraSecrets).slice(0, 8000);
  const safeSourceUrl = sanitizeSecretText(item.sourceUrl.trim(), options.extraSecrets).slice(0, 320);
  const incomingVerificationStatus =
    item.sourceTier === "official_registry" && item.freshnessStatus === "current_verified"
      ? "verified"
      : "unverified";

  const existing = await db
    .prepare(
      `SELECT id, memory_type, title, content, source_type, source_ref, source_url,
              confidence, verification_status, freshness_status, published_at, retrieved_at,
              last_verified_at, expires_at, superseded_by_id, revision_number,
              last_refresh_error, archived_at, created_at, updated_at
       FROM memory_items
       WHERE owner_id = ? AND archived_at IS NULL AND (source_url = ? OR title = ?)
       ORDER BY updated_at DESC
       LIMIT 1`
    )
    .bind(ownerId, safeSourceUrl, safeTitle)
    .first<ExtendedMemoryFreshnessRow>();

  if (!existing) {
    const id = crypto.randomUUID();
    await db
      .prepare(
        `INSERT INTO memory_items (
           id, owner_id, memory_type, title, content, source_type, source_ref, source_url,
           confidence, verification_status, freshness_status, published_at, retrieved_at,
           last_verified_at, expires_at, superseded_by_id, revision_number, last_refresh_error,
           tags_json, archived_at, created_at, updated_at
         ) VALUES (?, ?, 'project_knowledge', ?, ?, 'conversation', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, NULL, ?, NULL, ?, ?)`
      )
      .bind(
        id,
        ownerId,
        safeTitle,
        safeContent,
        item.sourceName.slice(0, 200),
        safeSourceUrl,
        item.confidence,
        incomingVerificationStatus,
        item.freshnessStatus,
        item.publishedAt,
        item.retrievedAt,
        item.lastVerifiedAt,
        item.expiresAt,
        JSON.stringify(["live-retrieved", item.sourceId]),
        now,
        now
      )
      .run();

    await recordKnowledgeVersion(db, ownerId, {
      memoryItemId: id,
      revisionNumber: 1,
      title: safeTitle,
      content: safeContent,
      sourceType: "conversation",
      sourceRef: item.sourceName,
      sourceUrl: safeSourceUrl,
      confidence: item.confidence,
      verificationStatus: incomingVerificationStatus,
      freshnessStatus: item.freshnessStatus,
      publishedAt: item.publishedAt,
      retrievedAt: item.retrievedAt,
      lastVerifiedAt: item.lastVerifiedAt,
      expiresAt: item.expiresAt,
      changeReason: `Initial live retrieval from ${item.sourceName}`,
      now,
    });

    return {
      action: "created",
      memoryItemId: id,
      revisionNumber: 1,
      reason: `Stored new live-retrieved record from ${item.sourceName} as ${incomingVerificationStatus}.`,
    };
  }

  // Always preserve prior state before changing anything
  const currentRev = Number(existing.revision_number ?? 1);
  const contentChanged = existing.content.trim() !== safeContent.trim();

  if (contentChanged) {
    const overwrite = shouldAllowSourceOverwrite({
      existingConfidence: Number(existing.confidence),
      existingVerificationStatus: existing.verification_status,
      incomingReliabilityScore: item.reliabilityScore,
      incomingConfidence: item.confidence,
    });

    if (!overwrite.allow) {
      await db
        .prepare(
          `UPDATE memory_items
           SET freshness_status = 'contradicted', last_refresh_error = ?, updated_at = ?
           WHERE owner_id = ? AND id = ?`
        )
        .bind(overwrite.reason.slice(0, 280), now, ownerId, existing.id)
        .run();

      await recordKnowledgeVersion(db, ownerId, {
        memoryItemId: existing.id,
        revisionNumber: currentRev,
        title: existing.title,
        content: existing.content,
        sourceType: existing.source_type,
        sourceRef: existing.source_ref,
        sourceUrl: existing.source_url,
        confidence: existing.confidence,
        verificationStatus: existing.verification_status,
        freshnessStatus: "contradicted",
        publishedAt: existing.published_at,
        retrievedAt: item.retrievedAt,
        lastVerifiedAt: existing.last_verified_at,
        expiresAt: existing.expires_at,
        changeReason: `Conflict flagged: ${overwrite.reason}`,
        now,
      });

      return {
        action: "flagged_conflict",
        memoryItemId: existing.id,
        revisionNumber: currentRev,
        reason: overwrite.reason,
      };
    }

    // Archive existing snapshot in knowledge_versions BEFORE updating
    await recordKnowledgeVersion(db, ownerId, {
      memoryItemId: existing.id,
      revisionNumber: currentRev,
      title: existing.title,
      content: existing.content,
      sourceType: existing.source_type,
      sourceRef: existing.source_ref,
      sourceUrl: existing.source_url,
      confidence: existing.confidence,
      verificationStatus: existing.verification_status,
      freshnessStatus: "superseded",
      publishedAt: existing.published_at,
      retrievedAt: existing.retrieved_at,
      lastVerifiedAt: existing.last_verified_at,
      expiresAt: existing.expires_at,
      changeReason: `Preserved prior revision before refresh from ${item.sourceName}`,
      now,
    });

    const nextRev = currentRev + 1;
    await db
      .prepare(
        `UPDATE memory_items
         SET title = ?, content = ?, source_ref = ?, source_url = ?, confidence = ?,
             verification_status = ?, freshness_status = ?, published_at = ?,
             retrieved_at = ?, last_verified_at = ?, expires_at = ?, revision_number = ?,
             last_refresh_error = NULL, updated_at = ?
         WHERE owner_id = ? AND id = ?`
      )
      .bind(
        safeTitle,
        safeContent,
        item.sourceName.slice(0, 200),
        safeSourceUrl,
        item.confidence,
        incomingVerificationStatus,
        item.freshnessStatus,
        item.publishedAt,
        item.retrievedAt,
        item.lastVerifiedAt,
        item.expiresAt,
        nextRev,
        now,
        ownerId,
        existing.id
      )
      .run();

    await recordKnowledgeVersion(db, ownerId, {
      memoryItemId: existing.id,
      revisionNumber: nextRev,
      title: safeTitle,
      content: safeContent,
      sourceType: existing.source_type,
      sourceRef: item.sourceName,
      sourceUrl: safeSourceUrl,
      confidence: item.confidence,
      verificationStatus: incomingVerificationStatus,
      freshnessStatus: item.freshnessStatus,
      publishedAt: item.publishedAt,
      retrievedAt: item.retrievedAt,
      lastVerifiedAt: item.lastVerifiedAt,
      expiresAt: item.expiresAt,
      changeReason: `Refreshed from ${item.sourceName} (rev ${nextRev})`,
      now,
    });

    return {
      action: "updated",
      memoryItemId: existing.id,
      revisionNumber: nextRev,
      reason: `Updated record to revision ${nextRev} from ${item.sourceName} as ${incomingVerificationStatus}; prior revision preserved.`,
    };
  }

  // Content unchanged: simply update verification timestamps without duplicating history
  await db
    .prepare(
      `UPDATE memory_items
       SET retrieved_at = ?, last_verified_at = ?, expires_at = ?,
           verification_status = CASE WHEN verification_status IN ('verified', 'disputed', 'deprecated')
             THEN verification_status ELSE ? END,
           freshness_status = ?, last_refresh_error = NULL, updated_at = ?
       WHERE owner_id = ? AND id = ?`
    )
    .bind(item.retrievedAt, item.lastVerifiedAt, item.expiresAt, incomingVerificationStatus, item.freshnessStatus, now, ownerId, existing.id)
    .run();

  return {
    action: "kept_existing",
    memoryItemId: existing.id,
    revisionNumber: currentRev,
    reason: `Refreshed existing record from ${item.sourceName}; content unchanged. Verification state: ${incomingVerificationStatus}.`,
  };
}

export async function recordKnowledgeRefreshError(
  db: D1Database,
  ownerId: string,
  memoryItemId: string,
  errorMessage: string,
  nowMs?: number
): Promise<void> {
  const now = nowMs ?? getTrustedSystemTime().epochMs;
  try {
    await db
      .prepare(
        `UPDATE memory_items
         SET last_refresh_error = ?, updated_at = ?
         WHERE owner_id = ? AND id = ?`
      )
      .bind(errorMessage.slice(0, 280), now, ownerId, memoryItemId)
      .run();
  } catch {
    // Non-fatal
  }
}
