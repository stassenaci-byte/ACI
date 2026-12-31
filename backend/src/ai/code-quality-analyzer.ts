/**
 * Deterministic Code Quality & Anti-Pattern Gate for Generated Patches.
 *
 * Complements improvement-safety.ts and improvement-test-guard.ts without
 * duplicating or modifying them. Catches:
 * - Empty / no-op patches (blocks meaningless churn counted as improvements)
 * - Empty catch blocks / swallowed errors
 * - Silent success responses inside error handlers
 * - Unimplemented TODO/FIXME/stub markers introduced in production code
 * - Unbounded while (true) / for (;;) retry loops without exit guard
 * - Unsafe dynamic execution (eval, new Function, string setTimeout/setInterval)
 * - Hardcoded credential-like literals
 */
import type { FileChangeCandidate } from "./improvement-safety.js";

export type QualitySeverity = "info" | "warning" | "error";

export interface CodeQualityFinding {
  rule:
    | "empty_patch"
    | "no_op_patch"
    | "empty_catch_block"
    | "silent_success_catch"
    | "unimplemented_stub"
    | "unbounded_loop"
    | "unsafe_dynamic_eval"
    | "hardcoded_secret_pattern";
  severity: QualitySeverity;
  path: string;
  message: string;
}

export interface CodeQualityReport {
  status: "passed" | "flagged" | "blocked";
  meaningfulChangeCount: number;
  findings: CodeQualityFinding[];
  summary: string;
}

const CODE_EXT_RE = /\.(?:ts|tsx|js|mjs|cjs|kt|java)$/i;
const TEST_FILE_RE = /(?:^|\/)(?:test|tests|__tests__)\/|(?:\.test\.|\.spec\.|Test\.kt$)/i;

function normalizeWhitespaceForNoOp(content: string): string {
  return content.replace(/\r\n/g, "\n").trim();
}

export function evaluateCodeQuality(
  changes: FileChangeCandidate[],
  originalContentByPath: Map<string, string> = new Map()
): CodeQualityReport {
  const findings: CodeQualityFinding[] = [];
  if (!Array.isArray(changes) || changes.length === 0) {
    return {
      status: "blocked",
      meaningfulChangeCount: 0,
      findings: [
        {
          rule: "empty_patch",
          severity: "error",
          path: "",
          message: "Patch contains zero file changes; empty patches cannot be recorded as improvements.",
        },
      ],
      summary: "Blocked: empty patch with zero file changes.",
    };
  }

  let meaningfulChangeCount = 0;

  for (const ch of changes) {
    if (ch.action === "delete") {
      meaningfulChangeCount++;
      continue;
    }

    const content = typeof ch.content === "string" ? ch.content : "";
    const orig = originalContentByPath.get(ch.path);
    const hasOriginal = typeof orig === "string";

    if (content.trim().length === 0) {
      findings.push({
        rule: "empty_patch",
        severity: "error",
        path: ch.path,
        message: `Generated content for "${ch.path}" is empty.`,
      });
      continue;
    }

    if (hasOriginal && normalizeWhitespaceForNoOp(content) === normalizeWhitespaceForNoOp(orig)) {
      findings.push({
        rule: "no_op_patch",
        severity: "error",
        path: ch.path,
        message: `Patch for "${ch.path}" produces no meaningful change compared with the original file.`,
      });
      continue;
    }

    meaningfulChangeCount++;

    if (!CODE_EXT_RE.test(ch.path) || TEST_FILE_RE.test(ch.path)) {
      continue;
    }

    // 1. Empty catch blocks (JS/TS/Kotlin/Java) — skip when original already had the exact same count
    const emptyCatchRe = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/g;
    const nextEmptyCatch = (content.match(emptyCatchRe) ?? []).length;
    const prevEmptyCatch = hasOriginal ? (orig.match(emptyCatchRe) ?? []).length : 0;
    if (nextEmptyCatch > prevEmptyCatch) {
      findings.push({
        rule: "empty_catch_block",
        severity: "error",
        path: ch.path,
        message: `Introduces ${nextEmptyCatch - prevEmptyCatch} empty catch block(s) that swallow errors silently.`,
      });
    }

    // 2. Silent success returns inside catch blocks
    const silentSuccessRe = /\bcatch\s*(?:\([^)]*\))?\s*\{[^{}]{0,180}\breturn\s+(?:true|\{\s*(?:ok|success)\s*:\s*true)/gi;
    const nextSilent = (content.match(silentSuccessRe) ?? []).length;
    const prevSilent = hasOriginal ? (orig.match(silentSuccessRe) ?? []).length : 0;
    if (nextSilent > prevSilent) {
      findings.push({
        rule: "silent_success_catch",
        severity: "error",
        path: ch.path,
        message: "Introduces a catch block that returns a silent success response on error.",
      });
    }

    // 3. Unimplemented stubs / TODO markers introduced in production files (boundary check)
    const stubRe = /(?:\/\/\s*(?:TODO|FIXME)\b|throw\s+new\s+Error\s*\(\s*["']not implemented["']|TODO\s*\(\s*["'])/gi;
    const nextStubs = (content.match(stubRe) ?? []).length;
    const prevStubs = hasOriginal ? (orig.match(stubRe) ?? []).length : 0;
    if (nextStubs > prevStubs) {
      findings.push({
        rule: "unimplemented_stub",
        severity: "warning",
        path: ch.path,
        message: `Introduces ${nextStubs - prevStubs} new TODO/FIXME or unimplemented stub marker(s) in production code.`,
      });
    }

    // 4. Unbounded loops without apparent break/return/throw inside small window
    const unboundedRe = /\b(?:while\s*\(\s*true\s*\)|for\s*\(\s*;\s*;\s*\))\s*\{([^{}]{0,300})\}/g;
    let m: RegExpExecArray | null;
    while ((m = unboundedRe.exec(content)) !== null) {
      const body = m[1] ?? "";
      if (!/\b(?:break|return|throw)\b/.test(body)) {
        findings.push({
          rule: "unbounded_loop",
          severity: "warning",
          path: ch.path,
          message: "Contains an unbounded loop without a visible break, return, or throw guard.",
        });
        break;
      }
    }

    // 5. Unsafe dynamic code execution
    const unsafeEvalRe = /\b(?:eval\s*\(|new\s+Function\s*\(|(?:setTimeout|setInterval)\s*\(\s*["'`])/;
    if (unsafeEvalRe.test(content) && (!hasOriginal || !unsafeEvalRe.test(orig))) {
      findings.push({
        rule: "unsafe_dynamic_eval",
        severity: "error",
        path: ch.path,
        message: "Introduces unsafe dynamic code execution (eval, new Function, or string timer).",
      });
    }

    // 6. Hardcoded credential patterns
    const secretRe = /\b(?:AIza[0-9A-Za-z_-]{35}|sk-[0-9A-Za-z]{20,}|ghp_[0-9A-Za-z]{36}|github_pat_[0-9A-Za-z_]{22,}|AKIA[0-9A-Z]{16})\b/;
    if (secretRe.test(content)) {
      findings.push({
        rule: "hardcoded_secret_pattern",
        severity: "error",
        path: ch.path,
        message: "Contains a hardcoded credential/token pattern.",
      });
    }
  }

  if (meaningfulChangeCount === 0 && !findings.some((f) => f.rule === "empty_patch" || f.rule === "no_op_patch")) {
    findings.push({
      rule: "empty_patch",
      severity: "error",
      path: "",
      message: "Patch contains no meaningful changes.",
    });
  }

  const hasError = findings.some((f) => f.severity === "error");
  const hasWarning = findings.some((f) => f.severity === "warning");
  const status: CodeQualityReport["status"] = hasError ? "blocked" : hasWarning ? "flagged" : "passed";

  return {
    status,
    meaningfulChangeCount,
    findings,
    summary:
      findings.length === 0
        ? `Code quality checks passed across ${meaningfulChangeCount} meaningful file change(s).`
        : `Code quality ${status}: ${findings.length} finding(s) across ${changes.length} file change(s).`,
  };
}
