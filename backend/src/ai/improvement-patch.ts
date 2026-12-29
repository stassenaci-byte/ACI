import type { FileChangeCandidate } from "./improvement-safety.js";

export interface AnchoredPatchHunk {
  search: string;
  replace: string;
  contextLabel?: string;
}

export type AnchoredPatchOperation =
  | {
      mode: "create_file";
      path: string;
      content: string;
    }
  | {
      mode: "replace_anchored";
      path: string;
      expectedSha256?: string;
      hunks: AnchoredPatchHunk[];
    }
  | {
      mode: "full_replace";
      path: string;
      expectedSha256?: string;
      content: string;
    };

export interface PatchApplicationError {
  path: string;
  code:
    | "INVALID_PATH"
    | "DUPLICATE_PATH"
    | "FILE_ALREADY_EXISTS"
    | "MISSING_SOURCE"
    | "STALE_SOURCE_SHA"
    | "EMPTY_HUNKS"
    | "EMPTY_ANCHOR"
    | "ANCHOR_NOT_FOUND"
    | "AMBIGUOUS_ANCHOR";
  message: string;
  hunkIndex?: number;
}

export interface PatchDiffSummary {
  path: string;
  mode: AnchoredPatchOperation["mode"];
  action: FileChangeCandidate["action"];
  beforeSha256: string | null;
  afterSha256: string;
  hunksApplied: number;
  linesAdded: number;
  linesRemoved: number;
  byteSize: number;
}

export type ApplyAnchoredPatchesResult =
  | {
      ok: true;
      changes: FileChangeCandidate[];
      summaries: PatchDiffSummary[];
    }
  | {
      ok: false;
      errors: PatchApplicationError[];
    };

export async function sha256HexText(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function validateRelativeRepoPath(rawPath: string): string | null {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes("\0") || trimmed.includes("\\")) return null;
  if (trimmed.startsWith("/") || /^[A-Za-z]:/.test(trimmed)) return null;
  const parts = trimmed.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return null;
  return trimmed;
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let offset = 0;
  while (offset <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, offset);
    if (idx === -1) break;
    count += 1;
    offset = idx + Math.max(1, needle.length);
  }
  return count;
}

function computeLineDelta(before: string, after: string): { added: number; removed: number } {
  const beforeLines = before ? before.split(/\r?\n/) : [];
  const afterLines = after ? after.split(/\r?\n/) : [];

  const beforeCounts = new Map<string, number>();
  for (const line of beforeLines) {
    beforeCounts.set(line, (beforeCounts.get(line) ?? 0) + 1);
  }

  let matched = 0;
  for (const line of afterLines) {
    const remaining = beforeCounts.get(line) ?? 0;
    if (remaining > 0) {
      beforeCounts.set(line, remaining - 1);
      matched += 1;
    }
  }

  return {
    added: Math.max(0, afterLines.length - matched),
    removed: Math.max(0, beforeLines.length - matched),
  };
}

/**
 * Applies source-preserving anchored patch operations against fetched original file bytes.
 * Fails closed on path traversal, duplicate paths, missing source, stale SHA-256,
 * missing anchors, or ambiguous anchors matching more than one location.
 */
export async function applyAnchoredPatches(
  operations: readonly AnchoredPatchOperation[],
  originalContents: ReadonlyMap<string, string>
): Promise<ApplyAnchoredPatchesResult> {
  const errors: PatchApplicationError[] = [];
  const seenPaths = new Set<string>();
  const changes: FileChangeCandidate[] = [];
  const summaries: PatchDiffSummary[] = [];

  for (const op of operations) {
    const path = validateRelativeRepoPath(op.path);
    if (!path) {
      errors.push({
        path: String(op.path ?? ""),
        code: "INVALID_PATH",
        message: `Invalid repository path "${op.path}". Use normalized relative paths without traversal.`,
      });
      continue;
    }
    if (seenPaths.has(path)) {
      errors.push({
        path,
        code: "DUPLICATE_PATH",
        message: `Duplicate patch operation for "${path}". Combine hunks into a single operation.`,
      });
      continue;
    }
    seenPaths.add(path);

    const hasOriginal = originalContents.has(path);
    const original = originalContents.get(path);

    if (op.mode === "create_file") {
      if (hasOriginal) {
        errors.push({
          path,
          code: "FILE_ALREADY_EXISTS",
          message: `Cannot create "${path}" because it already exists in the fetched base snapshot.`,
        });
        continue;
      }
      const afterSha256 = await sha256HexText(op.content);
      const delta = computeLineDelta("", op.content);
      changes.push({ path, action: "create", content: op.content });
      summaries.push({
        path,
        mode: op.mode,
        action: "create",
        beforeSha256: null,
        afterSha256,
        hunksApplied: 1,
        linesAdded: delta.added,
        linesRemoved: delta.removed,
        byteSize: new TextEncoder().encode(op.content).byteLength,
      });
      continue;
    }

    if (!hasOriginal || original === undefined) {
      errors.push({
        path,
        code: "MISSING_SOURCE",
        message: `Original source content for "${path}" was not fetched; refusing blind ${op.mode}.`,
      });
      continue;
    }

    const beforeSha256 = await sha256HexText(original);
    if (
      op.expectedSha256 &&
      op.expectedSha256.trim().toLowerCase() !== beforeSha256.toLowerCase()
    ) {
      errors.push({
        path,
        code: "STALE_SOURCE_SHA",
        message: `Source SHA-256 mismatch for "${path}": expected ${op.expectedSha256}, actual ${beforeSha256}.`,
      });
      continue;
    }

    if (op.mode === "full_replace") {
      const afterSha256 = await sha256HexText(op.content);
      const delta = computeLineDelta(original, op.content);
      changes.push({ path, action: "update", content: op.content });
      summaries.push({
        path,
        mode: op.mode,
        action: "update",
        beforeSha256,
        afterSha256,
        hunksApplied: 1,
        linesAdded: delta.added,
        linesRemoved: delta.removed,
        byteSize: new TextEncoder().encode(op.content).byteLength,
      });
      continue;
    }

    // replace_anchored
    if (!Array.isArray(op.hunks) || op.hunks.length === 0) {
      errors.push({
        path,
        code: "EMPTY_HUNKS",
        message: `Anchored patch for "${path}" must supply at least one hunk.`,
      });
      continue;
    }

    let working = original;
    let fileFailed = false;
    for (let i = 0; i < op.hunks.length; i += 1) {
      const hunk = op.hunks[i]!;
      if (!hunk.search) {
        errors.push({
          path,
          code: "EMPTY_ANCHOR",
          hunkIndex: i,
          message: `Hunk ${i} for "${path}" has an empty search anchor.`,
        });
        fileFailed = true;
        break;
      }
      const matches = countOccurrences(working, hunk.search);
      if (matches === 0) {
        errors.push({
          path,
          code: "ANCHOR_NOT_FOUND",
          hunkIndex: i,
          message: `Hunk ${i}${hunk.contextLabel ? ` (${hunk.contextLabel})` : ""} anchor not found in "${path}".`,
        });
        fileFailed = true;
        break;
      }
      if (matches > 1) {
        errors.push({
          path,
          code: "AMBIGUOUS_ANCHOR",
          hunkIndex: i,
          message: `Hunk ${i}${hunk.contextLabel ? ` (${hunk.contextLabel})` : ""} matched ${matches} locations in "${path}". Provide a unique anchor.`,
        });
        fileFailed = true;
        break;
      }
      const idx = working.indexOf(hunk.search);
      working =
        working.slice(0, idx) + hunk.replace + working.slice(idx + hunk.search.length);
    }

    if (fileFailed) continue;

    const afterSha256 = await sha256HexText(working);
    const delta = computeLineDelta(original, working);
    changes.push({ path, action: "update", content: working });
    summaries.push({
      path,
      mode: op.mode,
      action: "update",
      beforeSha256,
      afterSha256,
      hunksApplied: op.hunks.length,
      linesAdded: delta.added,
      linesRemoved: delta.removed,
      byteSize: new TextEncoder().encode(working).byteLength,
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, changes, summaries };
}
