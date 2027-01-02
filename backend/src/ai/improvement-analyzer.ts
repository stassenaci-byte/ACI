/**
 * Real source-content repository analyzer with SHA- & hash-verified incremental caching,
 * secret redaction, strict binary/secret/build-artifact exclusion, bounded context/time windows,
 * deleted/renamed cache pruning, and honest tracking of inspected vs cached vs uninspected files.
 */
import type { Env } from "../env.js";
import type { GitHubClient, GitHubTreeEntry } from "../integrations/github.js";
import { sha256Hex } from "../security/crypto.js";
import { matchProtectedRepoPath, normalizeRepoPath, sanitizeSecretText } from "./improvement-safety.js";

const ANALYZABLE_EXTENSIONS = /\.(?:kt|java|ts|tsx|js|mjs|cjs|sql|json|yaml|yml|toml|gradle|md)$/i;

const EXCLUDED_PATH_PREFIXES = [
  "node_modules/",
  "backend/node_modules/",
  "backend/dist-test/",
  "dist-test/",
  "dist/",
  "build/",
  "app/build/",
  ".gradle/",
  ".wrangler/",
  "backend/.wrangler/",
  ".git/",
  ".kotlin/",
  ".idea/",
  ".android-preview/",
];

const EXCLUDED_FILE_PATTERNS = [
  /\.(?:apk|aab|so|dex|jar|class|exe|dll|dylib|bin|wasm|map|png|jpe?g|webp|gif|svg|ico|pdf|zip|tar|gz|7z|ttf|otf|woff2?)$/i,
  /(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/i,
  /(?:^|\/)\.env(?:\.|$)/i,
  /(?:^|\/)\.dev\.vars(?:\.|$)/i,
  /\.(?:keystore|jks|pem|key|p12|pfx)(?:\.|$)/i,
  /(?:^|\/)google-services\.json$/i,
];

export const ANALYZER_VERSION = "2.1.0";

export interface InspectedSourceFile {
  path: string;
  sha: string;
  sizeBytes: number;
  lineCount: number;
  content: string;
  contentSha256: string;
  fromCache: boolean;
}

export interface FileCacheRecord {
  blobSha: string;
  commitSha: string | null;
  sizeBytes: number;
  lineCount: number;
  cachedContent: string | null;
  contentSha256: string | null;
  isTruncated: boolean;
  findingsJson: string;
}

export interface RepositoryInspectionResult {
  branch: string;
  commitSha: string;
  treeTruncated: boolean;
  totalTreeBlobs: number;
  discoveredTreePaths: string[];
  inspectedFiles: InspectedSourceFile[];
  cachedSourceFiles: InspectedSourceFile[];
  cachedPaths: string[];
  uninspectedPaths: string[];
  corruptedCachePaths: string[];
  deletedCachePaths: string[];
  skipped: Array<{ path: string; reason: string }>;
  skippedByReason: Record<string, number>;
  analyzerVersion: string;
  totalBytesFetched: number;
  timedOut: boolean;
  analyzedAt: number;
}

export function isExcludedRepoPath(rawPath: string): string | null {
  const normalized = normalizeRepoPath(rawPath);
  if (!normalized) return "invalid_path";
  const lower = normalized.toLowerCase();
  for (const prefix of EXCLUDED_PATH_PREFIXES) {
    if (lower.startsWith(prefix)) return "excluded_generated_or_dependency_dir";
  }
  for (const pattern of EXCLUDED_FILE_PATTERNS) {
    if (pattern.test(lower)) return "excluded_binary_lock_or_secret";
  }
  if (lower.includes("/build/") || lower.includes("/node_modules/") || lower.includes("/dist-test/")) {
    return "excluded_generated_or_dependency_dir";
  }
  return null;
}

export function isAnalyzableSourcePath(rawPath: string): boolean {
  const normalized = normalizeRepoPath(rawPath);
  if (!normalized) return false;
  if (isExcludedRepoPath(normalized)) return false;
  return ANALYZABLE_EXTENSIONS.test(normalized) || normalized.endsWith(".gradle.kts");
}

export const ACI_ANDROID_CORE_SOURCE_PATHS = [
  "app/build.gradle.kts",
  "app/src/main/java/com/example/MainActivity.kt",
  "app/src/main/java/com/example/ui/screens/HomeScreen.kt",
  "app/src/main/java/com/example/core/update/SelfUpdateManager.kt",
  "app/src/test/java/com/example/ClipboardAndImagesRepairTest.kt",
] as const;

export function splitCandidatePathsForRotation(
  entries: GitHubTreeEntry[],
  priorityPaths?: ReadonlySet<string>
): { priorityHead: GitHubTreeEntry[]; rotatingTail: GitHubTreeEntry[] } {
  const guaranteed = new Set(
    [...ACI_ANDROID_CORE_SOURCE_PATHS, ...(priorityPaths ?? [])].map((path) => path.toLowerCase())
  );
  return {
    priorityHead: entries.filter((entry) => guaranteed.has(entry.path.toLowerCase())),
    rotatingTail: entries.filter((entry) => !guaranteed.has(entry.path.toLowerCase())),
  };
}

export function prioritizeCandidatePaths(
  entries: GitHubTreeEntry[],
  priorityPaths?: ReadonlySet<string>
): GitHubTreeEntry[] {
  const requested = new Set(
    [...ACI_ANDROID_CORE_SOURCE_PATHS, ...(priorityPaths ?? [])].map((path) => path.toLowerCase())
  );
  const score = (path: string): number => {
    if (requested.has(path.toLowerCase())) return 200;
    const p = path.toLowerCase();
    if (p.startsWith("backend/src/routes/")) return 100;
    if (p.startsWith("backend/src/ai/")) return 95;
    if (p.startsWith("backend/src/security/")) return 92;
    if (p.startsWith("backend/src/integrations/")) return 90;
    if (p.startsWith("backend/src/db/")) return 86;
    if (p.startsWith("backend/src/")) return 80;
    if (p.startsWith("app/src/main/java/")) return 74;
    if (p.startsWith("backend/migrations/")) return 70;
    if (p.startsWith("backend/test/")) return 65;
    if (p.startsWith("app/src/test/")) return 60;
    if (p.endsWith(".gradle.kts") || p.endsWith("package.json") || p.endsWith("tsconfig.json")) return 55;
    if (p.endsWith(".md")) return 40;
    return 50;
  };
  return [...entries].sort((a, b) => score(b.path) - score(a.path) || a.path.localeCompare(b.path));
}

export async function loadFileCacheMap(
  db: D1Database,
  ownerId: string,
  repoName: string,
  branchName: string
): Promise<Map<string, FileCacheRecord>> {
  const map = new Map<string, FileCacheRecord>();
  try {
    const res = await db
      .prepare(
        `SELECT file_path, blob_sha, commit_sha, size_bytes, line_count,
                cached_content, content_sha256, is_truncated, findings_json
         FROM improvement_file_cache
         WHERE owner_id = ? AND repo_name = ? AND branch_name = ?`
      )
      .bind(ownerId, repoName, branchName)
      .all<Record<string, unknown>>();
    for (const row of res.results) {
      map.set(String(row.file_path), {
        blobSha: String(row.blob_sha),
        commitSha: row.commit_sha ? String(row.commit_sha) : null,
        sizeBytes: Number(row.size_bytes ?? 0),
        lineCount: Number(row.line_count ?? 0),
        cachedContent: typeof row.cached_content === "string" ? row.cached_content : null,
        contentSha256: row.content_sha256 ? String(row.content_sha256) : null,
        isTruncated: Number(row.is_truncated ?? 0) === 1,
        findingsJson: String(row.findings_json ?? "[]"),
      });
    }
  } catch {
    // Fallback for pre-0006 schemas: return metadata-only entries (content null forces safe re-fetch)
    try {
      const legacy = await db
        .prepare(
          `SELECT file_path, blob_sha, commit_sha, size_bytes, line_count, findings_json
           FROM improvement_file_cache
           WHERE owner_id = ? AND repo_name = ? AND branch_name = ?`
        )
        .bind(ownerId, repoName, branchName)
        .all<Record<string, unknown>>();
      for (const row of legacy.results) {
        map.set(String(row.file_path), {
          blobSha: String(row.blob_sha),
          commitSha: row.commit_sha ? String(row.commit_sha) : null,
          sizeBytes: Number(row.size_bytes ?? 0),
          lineCount: Number(row.line_count ?? 0),
          cachedContent: null,
          contentSha256: null,
          isTruncated: false,
          findingsJson: String(row.findings_json ?? "[]"),
        });
      }
    } catch {
      // Non-fatal if migration 0005/0006 not applied
    }
  }
  return map;
}

export async function pruneDeletedCacheEntries(
  db: D1Database,
  ownerId: string,
  repoName: string,
  branchName: string,
  currentTreePaths: Set<string>,
  existingCache: Map<string, FileCacheRecord>
): Promise<string[]> {
  const deleted: string[] = [];
  for (const cachedPath of existingCache.keys()) {
    if (!currentTreePaths.has(cachedPath)) {
      deleted.push(cachedPath);
      try {
        await db
          .prepare(
            `DELETE FROM improvement_file_cache
             WHERE owner_id = ? AND repo_name = ? AND branch_name = ? AND file_path = ?`
          )
          .bind(ownerId, repoName, branchName, cachedPath)
          .run();
      } catch {
        // Non-fatal
      }
    }
  }
  return deleted;
}

export async function upsertFileCacheEntries(
  db: D1Database,
  params: {
    ownerId: string;
    repoName: string;
    branchName: string;
    commitSha: string;
    entries: Array<{
      path: string;
      sha: string;
      sizeBytes: number;
      lineCount: number;
      content?: string;
      findings?: unknown[];
    }>;
    extraSecrets?: string[];
    maxContentBytes?: number;
    now?: number;
  }
): Promise<void> {
  const now = params.now ?? Date.now();
  const maxContentBytes = Math.max(1024, Math.min(150_000, params.maxContentBytes ?? 64_000));
  const encoder = new TextEncoder();

  for (const entry of params.entries) {
    const redacted =
      typeof entry.content === "string"
        ? sanitizeSecretText(entry.content, params.extraSecrets ?? [])
        : null;
    let storedContent = redacted;
    let isTruncated = 0;
    if (storedContent !== null && encoder.encode(storedContent).byteLength > maxContentBytes) {
      storedContent = storedContent.slice(0, maxContentBytes);
      isTruncated = 1;
    }
    const contentSha = storedContent !== null ? await sha256Hex(storedContent) : null;
    const findingsEnvelope = JSON.stringify({
      analyzer_version: ANALYZER_VERSION,
      items: entry.findings ?? [],
    });

    try {
      await db
        .prepare(
          `INSERT INTO improvement_file_cache (
             id, owner_id, repo_name, branch_name, file_path, blob_sha, commit_sha,
             size_bytes, line_count, cached_content, content_sha256, is_truncated, findings_json, analyzed_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (owner_id, repo_name, branch_name, file_path) DO UPDATE SET
             blob_sha = excluded.blob_sha,
             commit_sha = excluded.commit_sha,
             size_bytes = excluded.size_bytes,
             line_count = excluded.line_count,
             cached_content = excluded.cached_content,
             content_sha256 = excluded.content_sha256,
             is_truncated = excluded.is_truncated,
             findings_json = excluded.findings_json,
             analyzed_at = excluded.analyzed_at`
        )
        .bind(
          crypto.randomUUID(),
          params.ownerId,
          params.repoName,
          params.branchName,
          entry.path,
          entry.sha,
          params.commitSha,
          entry.sizeBytes,
          entry.lineCount,
          storedContent,
          contentSha,
          isTruncated,
          findingsEnvelope,
          now
        )
        .run();
    } catch {
      return;
    }
  }
}

function readCachedAnalyzerVersion(findingsJson: string): string | null {
  try {
    const parsed = JSON.parse(findingsJson) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const ver = (parsed as Record<string, unknown>).analyzer_version;
      return typeof ver === "string" && ver.trim().length > 0 ? ver.trim() : null;
    }
  } catch {
    // Legacy array format or malformed JSON
  }
  return null;
}

export async function fetchAndInspectRepositorySources(
  env: Env,
  ownerId: string,
  client: GitHubClient,
  options?: {
    repoName?: string;
    branchName?: string;
    maxFilesToFetch?: number;
    maxBytesPerFile?: number;
    maxTotalBytes?: number;
    maxDurationMs?: number;
    priorityPaths?: string[];
    rotationCursor?: number;
    forceReanalyze?: boolean;
    extraSecrets?: string[];
  }
): Promise<RepositoryInspectionResult> {
  const branch = options?.branchName ?? client.baseBranch;
  const repoName = options?.repoName ?? env.GITHUB_REPO ?? "unknown/repo";
  const maxFiles = Math.max(1, Math.min(35, options?.maxFilesToFetch ?? 20));
  const maxBytesPerFile = Math.max(1024, Math.min(150_000, options?.maxBytesPerFile ?? 64_000));
  const maxTotalBytes = Math.max(4096, Math.min(600_000, options?.maxTotalBytes ?? 240_000));
  const maxDurationMs = Math.max(1000, Math.min(30_000, options?.maxDurationMs ?? 15_000));
  const startedAt = Date.now();
  const extraSecrets = options?.extraSecrets ?? [];
  const prioritySet = new Set((options?.priorityPaths ?? []).map((p) => p.trim().toLowerCase()).filter(Boolean));
  const rotationCursor = Math.max(0, Math.floor(options?.rotationCursor ?? 0));

  const tree = await client.getRepoTree(branch);
  const blobs = tree.entries.filter((e) => e.type === "blob");
  const currentBlobPaths = new Set(blobs.map((b) => b.path));
  const discoveredTreePaths: string[] = [];
  const skipped: Array<{ path: string; reason: string }> = [];
  const candidates: GitHubTreeEntry[] = [];

  for (const entry of blobs) {
    const excl = isExcludedRepoPath(entry.path);
    if (excl) {
      skipped.push({ path: entry.path, reason: excl });
      continue;
    }
    if (!isAnalyzableSourcePath(entry.path)) {
      skipped.push({ path: entry.path, reason: "unsupported_extension" });
      continue;
    }
    discoveredTreePaths.push(entry.path);
    if (entry.size > maxBytesPerFile) {
      skipped.push({ path: entry.path, reason: `exceeds_max_file_bytes_${maxBytesPerFile}` });
      continue;
    }
    if (matchProtectedRepoPath(entry.path)?.toLowerCase().includes("secret")) {
      skipped.push({ path: entry.path, reason: "excluded_protected_secret" });
      continue;
    }
    candidates.push(entry);
  }

  const ordered = prioritizeCandidatePaths(candidates, prioritySet);
  // Android core and active-proposal paths are guaranteed priority; only the remaining tail rotates.
  const { priorityHead, rotatingTail } = splitCandidatePathsForRotation(ordered, prioritySet);
  const rotatedTail =
    rotationCursor > 0 && rotatingTail.length > 0
      ? (() => {
          const offset = rotationCursor % rotatingTail.length;
          return [...rotatingTail.slice(offset), ...rotatingTail.slice(0, offset)];
        })()
      : rotatingTail;
  const prioritized = [...priorityHead, ...rotatedTail];

  const cache = await loadFileCacheMap(env.DB, ownerId, repoName, branch);

  // Prune deleted/renamed entries only when we received the complete tree
  const deletedCachePaths = !tree.truncated
    ? await pruneDeletedCacheEntries(env.DB, ownerId, repoName, branch, currentBlobPaths, cache)
    : [];

  const cachedSourceFiles: InspectedSourceFile[] = [];
  const cachedPaths: string[] = [];
  const corruptedCachePaths: string[] = [];
  const toFetch: string[] = [];
  const uninspectedPaths: string[] = [];

  for (const entry of prioritized) {
    const cached = cache.get(entry.path);
    if (!options?.forceReanalyze && cached && cached.blobSha === entry.sha) {
      const cachedVersion = readCachedAnalyzerVersion(cached.findingsJson);
      const versionStale = cachedVersion !== null && cachedVersion !== ANALYZER_VERSION;
      // Strictly validate integrity: must have non-null, non-truncated content whose SHA-256 matches
      if (
        !versionStale &&
        typeof cached.cachedContent === "string" &&
        !cached.isTruncated &&
        typeof cached.contentSha256 === "string" &&
        cached.contentSha256.length === 64
      ) {
        const computedSha = await sha256Hex(cached.cachedContent);
        if (computedSha === cached.contentSha256) {
          cachedPaths.push(entry.path);
          cachedSourceFiles.push({
            path: entry.path,
            sha: entry.sha,
            sizeBytes: cached.sizeBytes,
            lineCount: cached.lineCount,
            content: sanitizeSecretText(cached.cachedContent, extraSecrets),
            contentSha256: cached.contentSha256,
            fromCache: true,
          });
          continue;
        }
        corruptedCachePaths.push(entry.path);
      } else {
        // Missing/truncated/version-stale cache entry cannot supply verified fresh analysis -> re-fetch safely
        corruptedCachePaths.push(entry.path);
      }
    }
    if (toFetch.length < maxFiles) {
      toFetch.push(entry.path);
    } else {
      uninspectedPaths.push(entry.path);
      skipped.push({ path: entry.path, reason: "deferred_bounded_budget" });
    }
  }

  let timedOut = false;
  let fetchedResult: { files: Array<{ path: string; sha: string; sizeBytes: number; content: string }>; skipped: Array<{ path: string; reason: string }>; totalBytes: number } = {
    files: [],
    skipped: [],
    totalBytes: 0,
  };

  if (toFetch.length > 0) {
    if (Date.now() - startedAt > maxDurationMs) {
      timedOut = true;
      for (const p of toFetch) {
        uninspectedPaths.push(p);
        skipped.push({ path: p, reason: "processing_time_budget_exceeded" });
      }
    } else {
      fetchedResult = await client.readFilesBounded(toFetch, tree.commitSha, {
        maxFiles,
        maxBytesPerFile,
        maxTotalBytes,
        extraSecrets,
      });
    }
  }

  for (const sk of fetchedResult.skipped) {
    skipped.push(sk);
    uninspectedPaths.push(sk.path);
  }

  const skippedByReason: Record<string, number> = {};
  for (const s of skipped) {
    skippedByReason[s.reason] = (skippedByReason[s.reason] ?? 0) + 1;
  }

  const inspectedFiles: InspectedSourceFile[] = [];
  for (const f of fetchedResult.files) {
    const redacted = sanitizeSecretText(f.content, extraSecrets);
    const contentSha256 = await sha256Hex(redacted);
    inspectedFiles.push({
      path: f.path,
      sha: f.sha,
      sizeBytes: f.sizeBytes,
      lineCount: redacted.split("\n").length,
      content: redacted,
      contentSha256,
      fromCache: false,
    });
  }

  return {
    branch,
    commitSha: tree.commitSha,
    treeTruncated: tree.truncated,
    totalTreeBlobs: blobs.length,
    discoveredTreePaths,
    inspectedFiles,
    cachedSourceFiles,
    cachedPaths,
    uninspectedPaths,
    corruptedCachePaths,
    deletedCachePaths,
    skipped,
    skippedByReason,
    analyzerVersion: ANALYZER_VERSION,
    totalBytesFetched: fetchedResult.totalBytes,
    timedOut,
    analyzedAt: startedAt,
  };
}

export function buildBoundedSourceContext(
  files: Array<{ path: string; content?: string }>,
  options?: { maxFiles?: number; maxCharsPerFile?: number; maxTotalChars?: number; extraSecrets?: string[] }
): string {
  const maxFiles = options?.maxFiles ?? 8;
  const maxCharsPerFile = options?.maxCharsPerFile ?? 2400;
  const maxTotalChars = options?.maxTotalChars ?? 12_000;

  let used = 0;
  const chunks: string[] = [];

  for (const file of files.slice(0, maxFiles)) {
    if (!file.content) continue;
    if (used >= maxTotalChars) break;
    const sanitized = sanitizeSecretText(file.content, options?.extraSecrets ?? []);
    const budget = Math.min(maxCharsPerFile, maxTotalChars - used);
    const snippet = sanitized.slice(0, budget);
    const numbered = snippet
      .split("\n")
      .map((line, idx) => `${idx + 1}: ${line}`)
      .join("\n");
    const block = `### FILE: ${file.path}\n${numbered}`;
    chunks.push(block);
    used += block.length;
  }

  return chunks.join("\n\n");
}
