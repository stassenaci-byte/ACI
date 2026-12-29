import { computeFreshnessStatus } from "../../ai/knowledge-freshness.js";
import type { MemoryItemDto, MemoryItemRow } from "../memory.js";

export function parseTags(raw: string | null | undefined): string[] {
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

export function normalizeTags(tags: unknown): string[] {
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

export function rowToDto(row: MemoryItemRow): MemoryItemDto {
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

export function isMissingFingerprintColumnError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return /no such column:\s*content_fingerprint/i.test(msg);
}

export function isActiveFingerprintUniqueViolation(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return (
    /unique constraint failed/i.test(msg) &&
    /(content_fingerprint|idx_memory_items_owner_active_fingerprint)/i.test(msg)
  );
}
