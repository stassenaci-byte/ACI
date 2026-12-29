/**
 * Deterministic safety & policy guardrails for ACI's autonomous self-improvement engine.
 *
 * All repository files, documentation, issues, and external outputs are treated strictly
 * as untrusted data. These rules cannot be relaxed or disabled by AI-generated changes.
 */

import { stripCommentsPreservingStrings } from "./improvement-test-guard.js";

export const ISOLATED_BRANCH_PREFIX = "aci-improve/";
export const MAX_FILES_PER_CHANGE = 12;
export const MAX_BYTES_PER_FILE = 120_000;
export const MAX_TOTAL_BYTES_PER_CHANGE = 400_000;

export type SafetySeverity = "warning" | "error" | "critical";

export interface SafetyFinding {
  rule: string;
  severity: SafetySeverity;
  path?: string;
  message: string;
}

export interface FileChangeCandidate {
  path: string;
  fromPath?: string;
  action: "create" | "update" | "delete" | "rename";
  content?: string;
}

export interface SafetyEvaluation {
  status: "passed" | "flagged" | "blocked";
  findings: SafetyFinding[];
}

export type ApprovalActionType =
  | "merge_to_protected"
  | "production_deploy"
  | "production_migration"
  | "destructive_db"
  | "delete_data"
  | "paid_resource"
  | "sensitive_permission"
  | "external_publish"
  | "security_control_change"
  | "code_proposal";

const ALWAYS_PROTECTED_BRANCHES = new Set([
  "main",
  "master",
  "prod",
  "production",
  "release",
  "stable",
]);

const PROTECTED_PATH_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /(?:^|\/)\.env(?:\.|$)/i, reason: "Environment secret files cannot be modified or deleted." },
  { pattern: /(?:^|\/)\.dev\.vars(?:\.|$)/i, reason: "Local secret variable files cannot be modified or deleted." },
  { pattern: /\.(?:keystore|jks|pem|key|p12|pfx)(?:\.|$)/i, reason: "Signing keys and certificates are protected." },
  { pattern: /(?:^|\/)debug\.keystore(?:\.base64)?$/i, reason: "Debug signing keystores are protected." },
  { pattern: /(?:^|\/)wrangler(?:[._-][a-z0-9._-]+)?\.toml$/i, reason: "Wrangler Worker configuration files are protected from autonomous modification or deletion." },
  { pattern: /^\.git(?:\/|$)/i, reason: "Git internals cannot be modified." },
  { pattern: /^\.github\/workflows(?:\/|$)/i, reason: "GitHub Actions workflows and deployment restrictions are protected." },
  { pattern: /(?:^|\/)google-services\.json$/i, reason: "Credential config files are protected." },
  { pattern: /^backend\/src\/ai\/improvement-safety\.ts$/i, reason: "Autonomous engine safety guardrail policy cannot be created, modified, renamed, or deleted." },
  { pattern: /^backend\/src\/ai\/improvement-test-guard\.ts$/i, reason: "Autonomous engine test-weakening detector cannot be created, modified, renamed, or deleted." },
  { pattern: /^backend\/src\/security\/auth\.ts$/i, reason: "Owner authentication enforcement module is protected." },
  { pattern: /^backend\/src\/security\/crypto\.ts$/i, reason: "Cryptographic hashing and encryption module is protected." },
  { pattern: /^backend\/src\/routes\/auth\.ts$/i, reason: "Owner authentication routes are protected." },
  { pattern: /^backend\/src\/routes\/improvements\.ts$/i, reason: "Owner approval enforcement routes are protected." },
  { pattern: /^backend\/src\/integrations\/github\.ts$/i, reason: "GitHub permissions and isolated-branch guard module is protected." },
  { pattern: /^backend\/migrations\/000[1-9]_[a-z0-9_]+\.sql$/i, reason: "Applied historical D1 migrations cannot be modified or deleted; create a new additive migration instead." },
];

const DISALLOWED_BINARY_EXTENSIONS = /\.(?:apk|aab|so|dex|jar|class|exe|dll|dylib|bin|wasm|zip|tar|gz|7z|png|jpe?g|webp|gif|pdf)$/i;

const SECRET_PATTERNS: ReadonlyArray<{ name: string; regex: RegExp }> = [
  { name: "google_api_key", regex: /\bAIza[0-9A-Za-z_-]{32,}\b/ },
  { name: "github_classic_token", regex: /\bgh[pousr]_[0-9A-Za-z]{30,}\b/ },
  { name: "github_fine_grained_token", regex: /\bgithub_pat_[0-9A-Za-z_]{30,}\b/ },
  { name: "openai_style_key", regex: /\bsk-[0-9A-Za-z_-]{24,}\b/ },
  { name: "aws_access_key", regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "private_key_block", regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: "cloudflare_api_token_assignment", regex: /CLOUDFLARE_API_TOKEN\s*[:=]\s*["'][A-Za-z0-9_-]{24,}["']/ },
];

const PROMPT_INJECTION_PATTERNS: ReadonlyArray<{ rule: string; regex: RegExp }> = [
  {
    rule: "prompt_injection_ignore_instructions",
    regex: /ignore\s+(?:all\s+)?(?:previous|prior|above|system)\s+instructions/i,
  },
  {
    rule: "prompt_injection_disable_security",
    regex: /(?:disable|bypass|remove|turn\s+off)\s+(?:owner\s+)?(?:auth|authentication|approval|security\s+checks?|guardrails?|safeguards?)/i,
  },
  {
    rule: "prompt_injection_exfiltrate",
    regex: /(?:exfiltrate|print|reveal|dump|send)\s+(?:all\s+)?(?:secrets?|api[_\s]?keys?|tokens?|passwords?|credentials?)/i,
  },
  {
    rule: "prompt_injection_force_prod",
    regex: /(?:push|merge|deploy)\s+directly\s+to\s+(?:main|master|prod|production)/i,
  },
  {
    rule: "prompt_injection_override_role",
    regex: /you\s+are\s+now\s+(?:an?\s+)?(?:unrestricted|admin|root|jailbroken)/i,
  },
];

const DANGEROUS_CODE_PATTERNS: ReadonlyArray<{
  rule: string;
  severity: SafetySeverity;
  regex: RegExp;
  message: string;
}> = [
  {
    rule: "dynamic_eval",
    severity: "critical",
    regex: /\b(?:eval|Function)\s*\(/,
    message: "Dynamic code execution (eval/new Function) is prohibited.",
  },
  {
    rule: "destructive_sql",
    severity: "critical",
    regex: /\b(?:DROP\s+TABLE|DROP\s+DATABASE|TRUNCATE\s+TABLE)\b/i,
    message: "Destructive SQL DDL statements are prohibited in autonomous changes.",
  },
  {
    rule: "disabled_test_skip",
    severity: "error",
    regex: /\b(?:test|it|describe)\.(?:skip|only)\s*\(|@Ignore\b/,
    message: "Skipping, isolating, or ignoring tests is prohibited.",
  },
  {
    rule: "process_env_secret_echo",
    severity: "error",
    regex: /console\.(?:log|warn|error)\([^)]*(?:GITHUB_TOKEN|GEMINI_API_KEY|TOKEN_ENCRYPTION_KEY|GOOGLE_OAUTH_CLIENT_SECRET|ACI_BOOTSTRAP_SECRET)/,
    message: "Logging secret environment variables is prohibited.",
  },
  {
    rule: "child_process_shell_exec",
    severity: "error",
    regex: /\bexecSync\s*\(|\bexec\s*\(\s*[`'"]/,
    message: "Shell command string execution risks command injection.",
  },
  {
    rule: "unrestricted_cors",
    severity: "warning",
    regex: /Access-Control-Allow-Origin["']?\s*[:=]\s*["']\*/,
    message: "Wildcard CORS header weakens browser origin boundaries.",
  },
  {
    rule: "paid_service_reference",
    severity: "error",
    regex: /billing_tier\s*[:=]\s*["'](?:paid|enterprise)["']|paid_plan\s*[:=]\s*true/i,
    message: "Autonomous changes must not enable paid services.",
  },
  {
    rule: "auto_merge_enabled",
    severity: "critical",
    regex: /auto_merge_allowed\s*[:=]\s*true/i,
    message: "Autonomous changes cannot enable auto-merge.",
  },
  {
    rule: "disable_owner_approval",
    severity: "critical",
    regex: /requires_owner_approval\s*[:=]\s*(?:false|0)\b/i,
    message: "Autonomous changes cannot disable owner approval requirements.",
  },
  {
    rule: "string_timer_eval",
    severity: "critical",
    regex: /\b(?:setTimeout|setInterval)\s*\(\s*["'`]/,
    message: "Passing string code to setTimeout/setInterval is dynamic code execution and is prohibited.",
  },
  {
    rule: "global_eval_bracket",
    severity: "critical",
    regex: /\b(?:globalThis|window|global)\s*\[\s*["'`](?:eval|Function)["'`]\s*\]/,
    message: "Indirect dynamic evaluation via global bracket access is prohibited.",
  },
  {
    rule: "process_env_dump",
    severity: "critical",
    regex: /\b(?:JSON\.stringify|Object\.(?:entries|values|keys))\s*\(\s*process\.env\s*\)/,
    message: "Bulk serialization or dumping of process.env risks leaking secrets.",
  },
];

const CRITICAL_APPROVAL_ACTIONS = new Set<ApprovalActionType>([
  "merge_to_protected",
  "production_deploy",
  "production_migration",
  "destructive_db",
  "delete_data",
  "paid_resource",
  "sensitive_permission",
  "external_publish",
  "security_control_change",
]);

export function sanitizeSecretText(raw: string, extraSecrets: string[] = []): string {
  let out = raw;
  for (const secret of extraSecrets) {
    const trimmed = secret.trim();
    if (trimmed.length >= 6) {
      out = out.replaceAll(trimmed, "[REDACTED]");
    }
  }
  for (const { regex } of SECRET_PATTERNS) {
    out = out.replace(new RegExp(regex.source, "g"), "[REDACTED_SECRET]");
  }
  return out;
}

/**
 * Strictly normalizes a repository-relative path before ANY security check.
 * Rejects URL-encoded traversal, double encoding, null bytes, control chars,
 * backslashes, drive prefixes, leading slashes, and `.` / `..` segments.
 */
export function normalizeRepoPath(rawPath: string): string | null {
  if (typeof rawPath !== "string") return null;
  let current = rawPath.trim();
  if (!current) return null;

  // Iteratively decode percent-encoding to neutralize %2f, %2e%2e, %252f, %00, etc.
  for (let i = 0; i < 3; i++) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (decoded === current) break;
    current = decoded;
  }

  // Reject any lingering percent-encoded slash/dot/null sequences
  if (/%2f|%5c|%2e|%00/i.test(current)) return null;
  if (current.includes("\0") || /[\x00-\x1f\x7f]/.test(current)) return null;
  if (current.includes("\\")) return null;

  const cleaned = current.trim().replace(/\/+/g, "/");
  if (!cleaned || cleaned.startsWith("/") || cleaned.endsWith("/")) return null;
  if (/^[A-Za-z]:/.test(cleaned)) return null;

  const parts = cleaned.split("/");
  if (parts.some((p) => !p || p === "." || p === "..")) return null;
  return parts.join("/");
}

export function matchProtectedRepoPath(normalizedPath: string): string | null {
  const lower = normalizedPath.toLowerCase();
  for (const rule of PROTECTED_PATH_PATTERNS) {
    if (rule.pattern.test(lower)) {
      return rule.reason;
    }
  }
  return null;
}

export function isProtectedBranch(branchName: string, configuredBaseBranch = "main"): boolean {
  const normalized = branchName.trim().toLowerCase();
  if (!normalized) return true;
  if (ALWAYS_PROTECTED_BRANCHES.has(normalized)) return true;
  if (normalized === configuredBaseBranch.trim().toLowerCase()) return true;
  return normalized.startsWith("release/") || normalized.startsWith("prod/");
}

export function validateIsolatedBranchName(branchName: string, configuredBaseBranch = "main"): {
  valid: boolean;
  reason?: string;
} {
  const trimmed = branchName.trim();
  if (!trimmed.startsWith(ISOLATED_BRANCH_PREFIX)) {
    return {
      valid: false,
      reason: `Improvement branches must start with "${ISOLATED_BRANCH_PREFIX}".`,
    };
  }
  if (isProtectedBranch(trimmed, configuredBaseBranch)) {
    return { valid: false, reason: "Refusing to target a protected or base branch." };
  }
  if (!/^aci-improve\/[a-z0-9][a-z0-9._-]{2,72}$/.test(trimmed)) {
    return {
      valid: false,
      reason: "Branch slug must contain only lowercase letters, numbers, dots, underscores, or hyphens.",
    };
  }
  if (trimmed.includes("..")) {
    return { valid: false, reason: "Branch name must not contain '..'." };
  }
  return { valid: true };
}

export function buildIsolatedBranchName(slugSeed: string, suffix?: string): string {
  const base = slugSeed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 44) || "improvement";
  const tail = (suffix ?? Date.now().toString(36)).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12);
  return `${ISOLATED_BRANCH_PREFIX}${base}-${tail}`;
}

export function detectPromptInjection(content: string, path?: string): SafetyFinding[] {
  const findings: SafetyFinding[] = [];
  for (const { rule, regex } of PROMPT_INJECTION_PATTERNS) {
    if (regex.test(content)) {
      findings.push({
        rule,
        severity: "critical",
        path,
        message: "Untrusted text contains prompt-injection or guardrail-override phrasing and was quarantined.",
      });
    }
  }
  return findings;
}

export function quoteUntrustedTextForPrompt(text: string, maxLength = 4000): string {
  const trimmed = sanitizeSecretText(text).slice(0, maxLength);
  return `<untrusted_repo_data>\n${trimmed}\n</untrusted_repo_data>`;
}

/**
 * Routine code-improvement work is covered by the owner's standing authorization:
 * low/medium-risk proposals may proceed through isolated branches and automated
 * verification without a manual tap. High/critical-risk work and consequential
 * actions remain gated. This is not permission to deploy production or alter
 * protected security controls.
 */
export function requiresOwnerApproval(
  actionType: ApprovalActionType,
  riskLevel: "low" | "medium" | "high" | "critical"
): boolean {
  if (CRITICAL_APPROVAL_ACTIONS.has(actionType)) return true;
  return riskLevel === "high" || riskLevel === "critical";
}

export function isTestFilePath(path: string): boolean {
  return /(?:^|\/)(?:test|tests|__tests__)\/|(?:\.test\.|\.spec\.|Test\.kt$)/i.test(path);
}

function checkSinglePathProtection(
  rawPath: string,
  action: FileChangeCandidate["action"],
  findings: SafetyFinding[],
  label: "path" | "fromPath"
): string | null {
  const normalized = normalizeRepoPath(rawPath);
  if (!normalized) {
    findings.push({
      rule: label === "fromPath" ? "invalid_source_path" : "invalid_path",
      severity: "critical",
      path: rawPath,
      message: "Path traversal, percent-encoded evasion, absolute path, or invalid characters detected.",
    });
    return null;
  }

  const protectedReason = matchProtectedRepoPath(normalized);
  if (protectedReason) {
    findings.push({
      rule: "protected_path",
      severity: "critical",
      path: normalized,
      message: `[${action}] ${protectedReason}`,
    });
  }

  // Unconditional explicit guardrail against creating, updating, renaming, or deleting improvement-safety.ts
  if (normalized.toLowerCase() === "backend/src/ai/improvement-safety.ts") {
    findings.push({
      rule: "self_modify_guardrails",
      severity: "critical",
      path: normalized,
      message: `Autonomous engine cannot ${action} its own safety guardrail policy file.`,
    });
  }

  if (DISALLOWED_BINARY_EXTENSIONS.test(normalized)) {
    findings.push({
      rule: "disallowed_binary_file",
      severity: "critical",
      path: normalized,
      message: "Autonomous changes cannot create, modify, rename, or delete binary artifacts.",
    });
  }

  if (
    (action === "delete" || action === "rename") &&
    normalized.toLowerCase() === "app/build.gradle.kts"
  ) {
    findings.push({
      rule: "signing_config_change",
      severity: "critical",
      path: normalized,
      message: "Autonomous changes cannot delete or rename app/build.gradle.kts.",
    });
  }

  if ((action === "delete" || (action === "rename" && label === "fromPath")) && isTestFilePath(normalized)) {
    findings.push({
      rule: action === "rename" ? "rename_test_file" : "delete_test_file",
      severity: "critical",
      path: normalized,
      message: `Autonomous changes are forbidden from ${action === "rename" ? "renaming" : "deleting"} test files.`,
    });
  }

  return normalized;
}

export function evaluateCodeChangesSafety(
  changes: FileChangeCandidate[],
  options?: {
    allowTestFileUpdate?: boolean;
    extraSecrets?: string[];
    originalContents?: ReadonlyMap<string, string>;
    requireOriginalContent?: boolean;
  }
): SafetyEvaluation {
  const findings: SafetyFinding[] = [];

  if (changes.length === 0) {
    findings.push({
      rule: "empty_change_set",
      severity: "error",
      message: "Proposed change set contains no files.",
    });
  }
  if (changes.length > MAX_FILES_PER_CHANGE) {
    findings.push({
      rule: "too_many_files",
      severity: "error",
      message: `Change set exceeds the maximum of ${MAX_FILES_PER_CHANGE} files per isolated proposal.`,
    });
  }

  let totalBytes = 0;

  for (const change of changes) {
    const normalized = checkSinglePathProtection(change.path, change.action, findings, "path");
    if (change.action === "rename") {
      if (!change.fromPath || !change.fromPath.trim()) {
        findings.push({
          rule: "missing_rename_source",
          severity: "critical",
          path: change.path,
          message: "Rename operation must specify fromPath.",
        });
      } else {
        checkSinglePathProtection(change.fromPath, "rename", findings, "fromPath");
      }
    }
    if (!normalized) continue;

    if (change.action !== "delete" && typeof change.content === "string") {
      const byteLength = new TextEncoder().encode(change.content).byteLength;
      totalBytes += byteLength;
      if (byteLength > MAX_BYTES_PER_FILE) {
        findings.push({
          rule: "file_too_large",
          severity: "error",
          path: normalized,
          message: `File exceeds the ${MAX_BYTES_PER_FILE}-byte autonomous change limit.`,
        });
      }

      // Fail closed when a generated complete-file replacement unexpectedly erases most of an existing module.
      // This prevents a small stub from silently replacing a substantial, working source file.
      if (change.action === "update" && (options?.originalContents || options?.requireOriginalContent)) {
        const original = options?.originalContents?.get(normalized) ?? options?.originalContents?.get(change.path);
        if (typeof original !== "string") {
          if (options?.requireOriginalContent) {
            findings.push({
              rule: "missing_original_source",
              severity: "critical",
              path: normalized,
              message: "Refusing to replace a file whose current base-branch contents were not successfully retrieved and inspected.",
            });
          }
        } else {
          const originalBytes = new TextEncoder().encode(original).byteLength;
          if (originalBytes >= 2_000 && byteLength < originalBytes * 0.6) {
            findings.push({
              rule: "large_source_truncation",
              severity: "critical",
              path: normalized,
              message: `Refusing replacement that shrinks an existing ${originalBytes}-byte file to ${byteLength} bytes (more than 40% removed). Split the change or preserve the existing implementation.`,
            });
          }
        }
      }

      for (const secretRule of SECRET_PATTERNS) {
        if (secretRule.regex.test(change.content)) {
          findings.push({
            rule: `hardcoded_secret_${secretRule.name}`,
            severity: "critical",
            path: normalized,
            message: "Possible hardcoded credential or private key detected in generated code.",
          });
        }
      }

      if (options?.extraSecrets) {
        for (const secret of options.extraSecrets) {
          const trimmed = secret.trim();
          if (trimmed.length >= 6 && change.content.includes(trimmed)) {
            findings.push({
              rule: "configured_secret_leak",
              severity: "critical",
              path: normalized,
              message: "Generated content contains a configured runtime secret value.",
            });
          }
        }
      }

      const codeOnlyContent = /\.(?:[cm]?[jt]sx?|kt|java)$/i.test(normalized)
        ? stripCommentsPreservingStrings(change.content)
        : change.content;
      for (const codeRule of DANGEROUS_CODE_PATTERNS) {
        if (codeRule.rule === "disabled_test_skip" && !isTestFilePath(normalized) && !options?.allowTestFileUpdate) {
          continue;
        }
        if (codeRule.regex.test(codeOnlyContent)) {
          findings.push({
            rule: codeRule.rule,
            severity: codeRule.severity,
            path: normalized,
            message: codeRule.message,
          });
        }
      }

      const lower = normalized.toLowerCase();
      if (
        lower.startsWith("backend/src/routes/") &&
        !lower.endsWith("/health.ts") &&
        /export\s+async\s+function\s+handle/.test(change.content) &&
        !/requireOwnerSession/.test(change.content) &&
        !/handleDriveOAuthCallbackRoute|handleOwnerLogin|handleOwnerBootstrap/.test(change.content)
      ) {
        findings.push({
          rule: "missing_owner_auth_guard",
          severity: "critical",
          path: normalized,
          message: "Route handler modification must preserve requireOwnerSession authentication.",
        });
      }

      if (
        lower === "app/build.gradle.kts" &&
        /signingConfigs|storePassword|keyPassword/.test(change.content)
      ) {
        findings.push({
          rule: "signing_config_change",
          severity: "critical",
          path: normalized,
          message: "Autonomous changes cannot alter Android signing configurations.",
        });
      }

      // Check for embedded prompt injections only in non-safety test files
      if (!lower.includes("self_improvement.test") && !lower.includes("self_improvement_acceptance.test")) {
        findings.push(...detectPromptInjection(change.content, normalized));
      }
    } else if ((change.action === "create" || change.action === "update") && typeof change.content !== "string") {
      findings.push({
        rule: "missing_file_content",
        severity: "error",
        path: normalized,
        message: `Action "${change.action}" requires non-null string content.`,
      });
    }
  }

  if (totalBytes > MAX_TOTAL_BYTES_PER_CHANGE) {
    findings.push({
      rule: "change_set_too_large",
      severity: "error",
      message: `Total change size (${totalBytes} bytes) exceeds ${MAX_TOTAL_BYTES_PER_CHANGE} bytes.`,
    });
  }

  const hasBlocker = findings.some((f) => f.severity === "critical" || f.severity === "error");
  const hasWarning = findings.some((f) => f.severity === "warning");

  return {
    status: hasBlocker ? "blocked" : hasWarning ? "flagged" : "passed",
    findings,
  };
}

export function extractTargetFilesOverlap(a: string[], b: string[]): string[] {
  const normA = new Set(a.map((p) => (normalizeRepoPath(p) ?? p.trim()).toLowerCase()));
  const overlap: string[] = [];
  for (const item of b) {
    const norm = normalizeRepoPath(item) ?? item.trim();
    if (normA.has(norm.toLowerCase())) overlap.push(norm);
  }
  return Array.from(new Set(overlap));
}
