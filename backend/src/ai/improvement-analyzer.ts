/**
 * Real source-content repository analyzer with incremental SHA-based caching,
 * strict binary/secret/build-artifact exclusion, bounded context windows,
 * and honest tracking of which files were actually inspected vs skipped.
 */
import type { Env } from "../env.js";
import type { GitHubClient, GitHubTreeEntry } from "../integrations/github.js";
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

export interface InspectedSourceFile {
  path: string;
  sha: string;
  sizeBytes: number;
  lineCount: number;
  content: string;
  fromCache: boolean;
}

export interface RepositoryInspectionResult {
  branch: string;
  commitSha: string;
  treeTruncated: boolean;
  totalTreeBlobs: number;
  inspectedFiles: InspectedSourceFile[];
  cachedPaths: string[];
  uninspectedPaths: string[];
  skipped: Array<{ path: string; reason: string }>;
  totalBytesFetched: number;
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

function prioritizeCandidatePaths(entries: GitHubTreeEntry[]): GitHubTreeEntry[] {
  const score = (path: string): number => {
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
): Promise<Map<string, { blobSha: string; sizeBytes: number; lineCount: number; findingsJson: string }>> {
  const map = new Map<string, { blobSha: string; sizeBytes: number; lineCount: number; findingsJson: string }>();
  try {
    const res = await db
      .prepare(
        `SELECT file_path, blob_sha, size_bytes, line_count, findings_json
         FROM improvement_file_cache
         WHERE owner_id = ? AND repo_name = ? AND branch_name = ?`
      )
      .bind(ownerId, repoName, branchName)
      .all<Record<string, unknown>>();
    for (const row of res.results) {
      map.set(String(row.file_path), {
        blobSha: String(row.blob_sha),
        sizeBytes: Number(row.size_bytes ?? 0),
        lineCount: Number(row.line_count ?? 0),
        findingsJson: String(row.findings_json ?? "[]"),
      });
    }
  } catch {
    // Graceful when migration 0005 has not been applied yet on a test DB
  }
  return map;
}

export async function upsertFileCacheEntries(
  db: D1Database,
  params: {
    ownerId: string;
    repoName: string;
    branchName: string;
    commitSha: string;
    entries: Array<{ path: string; sha: string; sizeBytes: number; lineCount: number; findings?: unknown[] }>;
    now?: number;
  }
): Promise<void> {
  const now = params.now ?? Date.now();
  for (const entry of params.entries) {
    try {
      await db
        .prepare(
          `INSERT INTO improvement_file_cache (
             id, owner_id, repo_name, branch_name, file_path, blob_sha, commit_sha,
             size_bytes, line_count, findings_json, analyzed_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (owner_id, repo_name, branch_name, file_path) DO UPDATE SET
             blob_sha = excluded.blob_sha,
             commit_sha = excluded.commit_sha,
             size_bytes = excluded.size_bytes,
             line_count = excluded.line_count,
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
          JSON.stringify(entry.findings ?? []),
          now
        )
        .run();
    } catch {
      // Non-fatal if migration 0005 is not yet applied
      return;
    }
  }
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
    extraSecrets?: string[];
  }
): Promise<RepositoryInspectionResult> {
  const branch = options?.branchName ?? client.baseBranch;
  const repoName = options?.repoName ?? env.GITHUB_REPO ?? "unknown/repo";
  const maxFiles = Math.max(1, Math.min(35, options?.maxFilesToFetch ?? 20));
  const maxBytesPerFile = Math.max(1024, Math.min(80_000, options?.maxBytesPerFile ?? 32_000));
  const maxTotalBytes = Math.max(4096, Math.min(400_000, options?.maxTotalBytes ?? 160_000));
  const now = Date.now();

  const tree = await client.getRepoTree(branch);
  const blobs = tree.entries.filter((e) => e.type === "blob");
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
    if (entry.size > maxBytesPerFile) {
      skipped.push({ path: entry.path, reason: `exceeds_max_file_bytes_${maxBytesPerFile}` });
      continue;
    }
    // Never pull protected secret files even if someone renamed an extension
    if (matchProtectedRepoPath(entry.path)?.toLowerCase().includes("secret")) {
      skipped.push({ path: entry.path, reason: "excluded_protected_secret" });
      continue;
    }
    candidates.push(entry);
  }

  const prioritized = prioritizeCandidatePaths(candidates);
  const cache = await loadFileCacheMap(env.DB, ownerId, repoName, branch);

  const cachedPaths: string[] = [];
  const toFetch: string[] = [];
  const uninspectedPaths: string[] = [];

  for (const entry of prioritized) {
    const cached = cache.get(entry.path);
    if (cached && cached.blobSha === entry.sha) {
      cachedPaths.push(entry.path);
      continue;
    }
    if (toFetch.length < maxFiles) {
      toFetch.push(entry.path);
    } else {
      uninspectedPaths.push(entry.path);
      skipped.push({ path: entry.path, reason: "deferred_bounded_budget" });
    }
  }

  const fetchedResult =
    toFetch.length > 0
      ? await client.readFilesBounded(toFetch, tree.commitSha, {
          maxFiles,
          maxBytesPerFile,
          maxTotalBytes,
          extraSecrets: options?.extraSecrets,
        })
      : { files: [], skipped: [], totalBytes: 0 };

  for (const sk of fetchedResult.skipped) {
    skipped.push(sk);
    uninspectedPaths.push(sk.path);
  }

  const inspectedFiles: InspectedSourceFile[] = fetchedResult.files.map((f) => ({
    path: f.path,
    sha: f.sha,
    sizeBytes: f.sizeBytes,
    lineCount: f.content.split("\n").length,
    content: f.content,
    fromCache: false,
  }));

  return {
    branch,
    commitSha: tree.commitSha,
    treeTruncated: tree.truncated,
    totalTreeBlobs: blobs.length,
    inspectedFiles,
    cachedPaths,
    uninspectedPaths,
    skipped,
    totalBytesFetched: fetchedResult.totalBytes,
    analyzedAt: now,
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
