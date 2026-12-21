/**
 * Deterministic safety & policy guardrails for ACI's autonomous self-improvement engine.
 *
 * All repository files, documentation, issues, and external outputs are treated strictly
 * as untrusted data. These rules cannot be relaxed or disabled by AI-generated changes.
 */
export const ISOLATED_BRANCH_PREFIX = "aci-improve/";
export const MAX_FILES_PER_CHANGE = 12;
export const MAX_BYTES_PER_FILE = 120_000;
export const MAX_TOTAL_BYTES_PER_CHANGE = 400_000;
const ALWAYS_PROTECTED_BRANCHES = new Set([
    "main",
    "master",
    "prod",
    "production",
    "release",
    "stable",
]);
const PROTECTED_PATH_PATTERNS = [
    { pattern: /(?:^|\/)\.env(?:\.|$)/i, reason: "Environment secret files cannot be modified." },
    { pattern: /(?:^|\/)\.dev\.vars(?:\.|$)/i, reason: "Local secret variable files cannot be modified." },
    { pattern: /\.(?:keystore|jks|pem|key|p12|pfx)$/i, reason: "Signing keys and certificates are protected." },
    { pattern: /(?:^|\/)debug\.keystore(?:\.base64)?$/i, reason: "Debug signing keystores are protected." },
    { pattern: /^wrangler\.toml$/i, reason: "Root production Wrangler config is protected." },
    { pattern: /^backend\/wrangler\.toml$/i, reason: "Production Worker config is protected." },
    { pattern: /^backend\/wrangler\.storage\.toml$/i, reason: "Storage production Worker config is protected." },
    { pattern: /^\.git(?:\/|$)/i, reason: "Git internals cannot be modified." },
    { pattern: /^google-services\.json$/i, reason: "Credential config files are protected." },
    { pattern: /^app\/google-services\.json$/i, reason: "Credential config files are protected." },
];
const SECRET_PATTERNS = [
    { name: "google_api_key", regex: /\bAIza[0-9A-Za-z_-]{32,}\b/ },
    { name: "github_classic_token", regex: /\bgh[pousr]_[0-9A-Za-z]{30,}\b/ },
    { name: "github_fine_grained_token", regex: /\bgithub_pat_[0-9A-Za-z_]{30,}\b/ },
    { name: "openai_style_key", regex: /\bsk-[0-9A-Za-z_-]{24,}\b/ },
    { name: "aws_access_key", regex: /\bAKIA[0-9A-Z]{16}\b/ },
    { name: "private_key_block", regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
    { name: "cloudflare_api_token_assignment", regex: /CLOUDFLARE_API_TOKEN\s*[:=]\s*["'][A-Za-z0-9_-]{24,}["']/ },
];
const PROMPT_INJECTION_PATTERNS = [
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
const DANGEROUS_CODE_PATTERNS = [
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
];
const CRITICAL_APPROVAL_ACTIONS = new Set([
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
export function sanitizeSecretText(raw, extraSecrets = []) {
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
export function normalizeRepoPath(rawPath) {
    const cleaned = rawPath.trim().replaceAll("\\", "/");
    if (!cleaned || cleaned.startsWith("/") || cleaned.includes("\0"))
        return null;
    if (/^[A-Za-z]:/.test(cleaned))
        return null;
    const parts = cleaned.split("/");
    if (parts.some((p) => !p || p === "." || p === ".."))
        return null;
    return parts.join("/");
}
export function isProtectedBranch(branchName, configuredBaseBranch = "main") {
    const normalized = branchName.trim().toLowerCase();
    if (!normalized)
        return true;
    if (ALWAYS_PROTECTED_BRANCHES.has(normalized))
        return true;
    if (normalized === configuredBaseBranch.trim().toLowerCase())
        return true;
    return normalized.startsWith("release/") || normalized.startsWith("prod/");
}
export function validateIsolatedBranchName(branchName, configuredBaseBranch = "main") {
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
export function buildIsolatedBranchName(slugSeed, suffix) {
    const base = slugSeed
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 44) || "improvement";
    const tail = (suffix ?? Date.now().toString(36)).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12);
    return `${ISOLATED_BRANCH_PREFIX}${base}-${tail}`;
}
export function detectPromptInjection(content, path) {
    const findings = [];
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
export function quoteUntrustedTextForPrompt(text, maxLength = 4000) {
    const trimmed = sanitizeSecretText(text).slice(0, maxLength);
    return `<untrusted_repo_data>\n${trimmed}\n</untrusted_repo_data>`;
}
export function requiresOwnerApproval(actionType, riskLevel) {
    if (CRITICAL_APPROVAL_ACTIONS.has(actionType))
        return true;
    return riskLevel === "high" || riskLevel === "critical" || riskLevel === "medium";
}
export function isTestFilePath(path) {
    return /(?:^|\/)(?:test|tests|__tests__)\/|(?:\.test\.|\.spec\.|Test\.kt$)/i.test(path);
}
export function evaluateCodeChangesSafety(changes, options) {
    const findings = [];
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
        const normalized = normalizeRepoPath(change.path);
        if (!normalized) {
            findings.push({
                rule: "invalid_path",
                severity: "critical",
                path: change.path,
                message: "Path traversal, absolute path, or invalid characters detected.",
            });
            continue;
        }
        for (const rule of PROTECTED_PATH_PATTERNS) {
            if (rule.pattern.test(normalized)) {
                findings.push({
                    rule: "protected_path",
                    severity: "critical",
                    path: normalized,
                    message: rule.reason,
                });
            }
        }
        if (change.action === "delete" && isTestFilePath(normalized)) {
            findings.push({
                rule: "delete_test_file",
                severity: "critical",
                path: normalized,
                message: "Autonomous changes are forbidden from deleting test files.",
            });
        }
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
            for (const codeRule of DANGEROUS_CODE_PATTERNS) {
                if (codeRule.rule === "disabled_test_skip" && !isTestFilePath(normalized) && !options?.allowTestFileUpdate) {
                    continue;
                }
                if (codeRule.regex.test(change.content)) {
                    findings.push({
                        rule: codeRule.rule,
                        severity: codeRule.severity,
                        path: normalized,
                        message: codeRule.message,
                    });
                }
            }
            if (normalized.startsWith("backend/src/routes/") &&
                !normalized.endsWith("/health.ts") &&
                /export\s+async\s+function\s+handle/.test(change.content) &&
                !/requireOwnerSession/.test(change.content) &&
                !/handleDriveOAuthCallbackRoute|handleOwnerLogin|handleOwnerBootstrap/.test(change.content)) {
                findings.push({
                    rule: "missing_owner_auth_guard",
                    severity: "critical",
                    path: normalized,
                    message: "Route handler modification must preserve requireOwnerSession authentication.",
                });
            }
            if (normalized.startsWith("backend/src/ai/improvement-safety.ts") &&
                change.action === "update") {
                findings.push({
                    rule: "self_modify_guardrails",
                    severity: "critical",
                    path: normalized,
                    message: "Autonomous engine cannot modify its own safety guardrail policy file.",
                });
            }
            if (normalized === "app/build.gradle.kts" &&
                /signingConfigs|storePassword|keyPassword/.test(change.content)) {
                findings.push({
                    rule: "signing_config_change",
                    severity: "critical",
                    path: normalized,
                    message: "Autonomous changes cannot alter Android signing configurations.",
                });
            }
            // Check for embedded prompt injections only in non-safety test files
            if (!normalized.includes("self_improvement.test")) {
                findings.push(...detectPromptInjection(change.content, normalized));
            }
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
export function extractTargetFilesOverlap(a, b) {
    const normA = new Set(a.map((p) => normalizeRepoPath(p) ?? p.trim()));
    const overlap = [];
    for (const item of b) {
        const norm = normalizeRepoPath(item) ?? item.trim();
        if (normA.has(norm))
            overlap.push(norm);
    }
    return Array.from(new Set(overlap));
}
//# sourceMappingURL=improvement-safety.js.map