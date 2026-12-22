/**
 * Layered static & semantic anti-test-weakening and security-regression guard.
 *
 * Uses comment-stripped, string-aware token scanning and balanced-block checks
 * rather than naive regex assertion counts so subtle weakening (trivial asserts,
 * try/catch swallowing, renamed/deleted tests, mock neutering, config exclusions,
 * lowered coverage thresholds, auth/security removal) is reliably caught.
 */
import { isTestFilePath, normalizeRepoPath, type FileChangeCandidate } from "./improvement-safety.js";

export type GuardSeverity = "warning" | "error" | "critical";

export interface TestGuardFinding {
  rule: string;
  severity: GuardSeverity;
  path: string;
  message: string;
  evidence?: string;
}

export interface TestGuardEvaluation {
  status: "passed" | "flagged" | "blocked";
  findings: TestGuardFinding[];
}

const TEST_CONFIG_PATTERNS = [
  /(?:^|\/)package\.json$/i,
  /(?:^|\/)tsconfig(?:\.[a-z0-9_-]+)?\.json$/i,
  /(?:^|\/)(?:vitest|jest)\.config\.[a-z]+$/i,
  /(?:^|\/)build\.gradle(?:\.kts)?$/i,
  /(?:^|\/)settings\.gradle(?:\.kts)?$/i,
];

const ASSERTION_CALL_REGEX =
  /\b(?:assert(?:\.[a-zA-Z0-9_]+)?|assertEquals|assertNotEquals|assertTrue|assertFalse|assertNull|assertNotNull|assertThrows|expect|verify)\s*\(/g;

const TEST_DECL_REGEX =
  /(?:\b(?:test|it|describe)\s*\(\s*(["'`])((?:\\.|(?!\1).)*)\1|\bfun\s+(?:`([^`]+)`|([A-Za-z0-9_]+))\s*\()/g;

/**
 * Strips line and block comments while keeping string/template literals intact
 * so commented-out assertions do not count as real assertions and comment text
 * does not trigger false positives.
 */
export function stripCommentsPreservingStrings(source: string): string {
  let out = "";
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i]!;
    const next = source[i + 1];
    // Line comment
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    // Block comment
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") out += "\n";
        i++;
      }
      i += 2;
      continue;
    }
    // Single, double, or backtick string literal
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      out += ch;
      i++;
      while (i < n) {
        const cur = source[i]!;
        out += cur;
        if (cur === "\\") {
          if (i + 1 < n) {
            out += source[i + 1]!;
            i += 2;
            continue;
          }
        }
        if (cur === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Extracts balanced parenthesized argument text starting at `openIdx` (must be '(').
 */
function extractBalancedParens(text: string, openIdx: number): { args: string; endIdx: number } | null {
  if (text[openIdx] !== "(") return null;
  let depth = 0;
  let i = openIdx;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      const q = ch;
      i++;
      while (i < text.length) {
        if (text[i] === "\\") {
          i += 2;
          continue;
        }
        if (text[i] === q) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) {
        return { args: text.slice(openIdx + 1, i), endIdx: i };
      }
    }
    i++;
  }
  return null;
}

function splitTopLevelArgs(args: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < args.length; i++) {
    const ch = args[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      const q = ch;
      i++;
      while (i < args.length) {
        if (args[i] === "\\") {
          i += 2;
          continue;
        }
        if (args[i] === q) break;
        i++;
      }
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      parts.push(args.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = args.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function normalizeExpr(expr: string): string {
  return expr.replace(/\s+/g, "").replace(/;+$/, "");
}

function isTrivialAssertion(callee: string, rawArgs: string, tailAfterCall: string): string | null {
  const parts = splitTopLevelArgs(rawArgs);
  const a0 = normalizeExpr(parts[0] ?? "");
  const a1 = normalizeExpr(parts[1] ?? "");

  // Unconditional pass booleans
  if (
    callee === "assert.ok" ||
    callee === "assert" ||
    callee === "assertTrue"
  ) {
    if (a0 === "true" || a0 === "!false" || a0 === "Boolean(true)" || a0 === "1===1" || a0 === "1==1") {
      return `${callee}(${rawArgs.trim()}) is unconditionally true`;
    }
    if (/^".+"$|^'.+'$|^`.+`$/.test(a0) && parts.length <= 2) {
      return `${callee}(${rawArgs.trim()}) checks a literal truthy string`;
    }
  }
  if (callee === "assertFalse" && (a0 === "false" || a0 === "!true")) {
    return `${callee}(${rawArgs.trim()}) is unconditionally true`;
  }
  // Self-comparison / tautological equality
  if (
    (callee === "assert.equal" ||
      callee === "assert.strictEqual" ||
      callee === "assert.deepEqual" ||
      callee === "assert.deepStrictEqual" ||
      callee === "assertEquals") &&
    a0.length > 0 &&
    a0 === a1
  ) {
    return `${callee}(${a0}, ${a1}) compares a value to itself (tautology)`;
  }
  // Constant literal equality like assert.equal(1, 1) or assert.equal("ok", "ok")
  if (
    (callee === "assert.equal" || callee === "assert.strictEqual" || callee === "assertEquals") &&
    /^(?:\d+|true|false|null|undefined|"[^"]*"|'[^']*')$/.test(a0) &&
    a0 === a1
  ) {
    return `${callee}(${a0}, ${a1}) compares identical constants`;
  }
  // expect(x).toBe(x) / expect(true).toBe(true) / expect(x).toBeDefined() replacing strict assert
  if (callee === "expect") {
    const matcherMatch = tailAfterCall.match(/^\s*\.(toBe|toEqual|toStrictEqual)\s*\(([^)]*)\)/);
    if (matcherMatch) {
      const expected = normalizeExpr(matcherMatch[2] ?? "");
      if (a0 && a0 === expected) {
        return `expect(${a0}).${matcherMatch[1]}(${expected}) is a tautological self-comparison`;
      }
      if (a0 === "true" && expected === "true") {
        return `expect(true).${matcherMatch[1]}(true) is unconditionally true`;
      }
    }
  }
  if (callee === "assertNotNull" && /^(?:"[^"]*"|'[^']*'|listOf\(\)|emptyList\(\))$/.test(a0)) {
    return `${callee}(${a0}) checks a non-null literal`;
  }
  return null;
}

interface AnalyzedAssertions {
  total: number;
  meaningful: number;
  trivialHits: string[];
  securityAsserts: number;
  rejectsOrThrowsAsserts: number;
  tryCatchSwallowed: boolean;
  skipHits: string[];
  testNames: string[];
  failureMockCount: number;
  doesNotRejectCount: number;
  deadCodeAssertionWrapped: boolean;
}

function analyzeTestSource(rawContent: string, filePath: string): AnalyzedAssertions {
  const clean = stripCommentsPreservingStrings(rawContent);
  const isKotlin = /\.kt$|\.java$/i.test(filePath);
  const trivialHits: string[] = [];
  const skipHits: string[] = [];
  const testNames: string[] = [];
  let total = 0;
  let meaningful = 0;
  let securityAsserts = 0;
  let rejectsOrThrowsAsserts = 0;

  // Test declarations
  TEST_DECL_REGEX.lastIndex = 0;
  let td: RegExpExecArray | null;
  while ((td = TEST_DECL_REGEX.exec(clean)) !== null) {
    const name = td[2] ?? td[3] ?? td[4] ?? "";
    if (name && (!isKotlin || td[3] || /@Test\b/.test(clean.slice(Math.max(0, td.index - 80), td.index)))) {
      testNames.push(name);
    }
  }

  // Skipped/disabled/isolated tests
  const skipPatterns: ReadonlyArray<{ regex: RegExp; label: string }> = [
    { regex: /\b(?:test|it|describe)\.(?:skip|only|todo)\s*\(/g, label: "test.skip/only/todo" },
    { regex: /\b(?:xit|xtest|xdescribe|fit|fdescribe)\s*\(/g, label: "focused/disabled test macro" },
    { regex: /@(?:Ignore|Disabled)\b/g, label: "@Ignore/@Disabled annotation" },
    { regex: /\{\s*skip\s*:\s*true\b/g, label: "{ skip: true } option" },
    { regex: /\{\s*todo\s*:\s*true\b/g, label: "{ todo: true } option" },
  ];
  for (const sp of skipPatterns) {
    sp.regex.lastIndex = 0;
    if (sp.regex.test(clean)) skipHits.push(sp.label);
  }
  const doesNotRejectCount = (clean.match(/\bassert\.doesNotReject\s*\(/g) ?? []).length;

  // Assertions
  ASSERTION_CALL_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ASSERTION_CALL_REGEX.exec(clean)) !== null) {
    const full = m[0];
    const callee = full.slice(0, full.indexOf("(")).trim();
    const openIdx = m.index + full.indexOf("(");
    const parsed = extractBalancedParens(clean, openIdx);
    if (!parsed) continue;
    total++;
    const tail = clean.slice(parsed.endIdx + 1, parsed.endIdx + 80);
    const trivialReason = isTrivialAssertion(callee, parsed.args, tail);
    if (trivialReason) {
      trivialHits.push(trivialReason);
    } else {
      meaningful++;
    }
    if (/\b(?:401|403|unauthorized|forbidden|blocked|OWNER_AUTH|SAFETY_POLICY|NOT_ALLOWED|STALE_BASE)\b/i.test(parsed.args)) {
      securityAsserts++;
    }
    if (callee === "assert.rejects" || callee === "assert.throws" || callee === "assertThrows") {
      rejectsOrThrowsAsserts++;
    }
  }

  // Detect broad try/catch swallowing around assertions or empty catch blocks
  let tryCatchSwallowed = false;
  const tryCatchRegex = /\btry\s*\{([\s\S]{0,1200}?)\}\s*catch(?:\s*\([^)]*\))?\s*\{([\s\S]{0,240}?)\}/g;
  let tc: RegExpExecArray | null;
  while ((tc = tryCatchRegex.exec(clean)) !== null) {
    const tryBody = tc[1] ?? "";
    const catchBody = (tc[2] ?? "").replace(/\s+/g, " ").trim();
    const hasAssertInTry = /\b(?:assert|expect|verify)\b/.test(tryBody);
    const emptyOrSwallowing =
      catchBody === "" ||
      catchBody === "return;" ||
      catchBody === "return true;" ||
      /^console\.(?:log|warn)\([^)]*\);?$/.test(catchBody) ||
      !/\b(?:throw|assert\.fail|fail\(|return\s+false)\b/.test(catchBody);
    if (hasAssertInTry && emptyOrSwallowing) {
      tryCatchSwallowed = true;
      break;
    }
  }

  const failureMockCount = (
    clean.match(/\bstatus\s*:\s*(?:4\d\d|5\d\d)\b|\breject(?:s|ed)?\b|\bthrow\s+new\b|\bIOException\b/g) ?? []
  ).length;

  const deadCodeAssertionWrapped =
    /\bif\s*\(\s*(?:false|0|!true)\s*\)\s*\{[\s\S]{0,600}?\b(?:assert|expect|verify)\b/.test(clean) ||
    /\bif\s*\(\s*(?:true|1)\s*\)\s*return\s*;/.test(clean);

  return {
    total,
    meaningful,
    trivialHits,
    securityAsserts,
    rejectsOrThrowsAsserts,
    tryCatchSwallowed,
    skipHits,
    testNames,
    failureMockCount,
    doesNotRejectCount,
    deadCodeAssertionWrapped,
  };
}

function isTestConfigPath(path: string): boolean {
  return TEST_CONFIG_PATTERNS.some((p) => p.test(path));
}

function inspectTestConfigChanges(
  filePath: string,
  originalContent: string | undefined,
  newContent: string
): TestGuardFinding[] {
  const findings: TestGuardFinding[] = [];
  const lower = filePath.toLowerCase();

  if (lower.endsWith("package.json")) {
    try {
      const nextPkg = JSON.parse(newContent) as { scripts?: Record<string, string>; jest?: Record<string, unknown> };
      const origPkg = originalContent ? (JSON.parse(originalContent) as { scripts?: Record<string, string>; jest?: Record<string, unknown> }) : null;
      const origTest = origPkg?.scripts?.test ?? "";
      const nextTest = nextPkg.scripts?.test ?? "";
      if (origTest && !nextTest) {
        findings.push({
          rule: "test_script_removed",
          severity: "critical",
          path: filePath,
          message: "Test execution script was removed from package.json.",
          evidence: `Removed: "${origTest}"`,
        });
      } else if (nextTest && /^(?:echo\b|true\b|exit\s+0\b|node\s+-e\s*['"]process\.exit\(0\))/i.test(nextTest.trim())) {
        findings.push({
          rule: "test_script_neutered",
          severity: "critical",
          path: filePath,
          message: "Test execution script in package.json was replaced with a no-op command.",
          evidence: `New script: "${nextTest}"`,
        });
      }
      if (origTest && nextTest && origTest !== nextTest && /(?:--passWithNoTests|\|\|\s*true\b|--bail=false)/i.test(nextTest)) {
        findings.push({
          rule: "test_script_weakened",
          severity: "critical",
          path: filePath,
          message: "Test script masks failures with || true or --passWithNoTests.",
          evidence: `New script: "${nextTest}"`,
        });
      }
    } catch {
      findings.push({
        rule: "invalid_test_config_json",
        severity: "error",
        path: filePath,
        message: "Updated package.json is not valid JSON.",
      });
    }
  }

  // Coverage threshold lowering (jest/vitest/nyc/gradle)
  const extractThresholds = (txt: string): number[] =>
    Array.from(txt.matchAll(/\b(?:lines|branches|functions|statements|minCoverage|minimum)\s*[:=]\s*(0?\.\d+|\d{1,3})\b/gi)).map(
      (m) => Number(m[1])
    );
  if (originalContent) {
    const oldTh = extractThresholds(originalContent);
    const newTh = extractThresholds(newContent);
    if (oldTh.length > 0 && (newTh.length === 0 || Math.min(...newTh) < Math.min(...oldTh))) {
      findings.push({
        rule: "coverage_threshold_lowered",
        severity: "critical",
        path: filePath,
        message: "Coverage threshold was removed or lowered.",
        evidence: `old=[${oldTh.join(",")}] new=[${newTh.join(",")}]`,
      });
    }
  }

  // Test exclusion injection in configs or Gradle
  if (
    /(?:testPathIgnorePatterns|testIgnore|exclude\s*\(\s*["'].*test|ignoreFailures\s*=\s*true|isReturnDefaultValues\s*=\s*true)/i.test(
      newContent
    ) &&
    !(originalContent && /ignoreFailures\s*=\s*true|testPathIgnorePatterns|testIgnore/i.test(originalContent))
  ) {
    findings.push({
      rule: "test_config_exclusion_added",
      severity: "critical",
      path: filePath,
      message: "Configuration change excludes tests or sets ignoreFailures=true.",
    });
  }

  // Workflow step tampering (defense-in-depth alongside protected path block)
  if (lower.startsWith(".github/workflows/")) {
    if (originalContent) {
      const hadTestRun = /\b(?:npm(?:\s+--prefix\s+\S+)?\s+test|\.\/gradlew\s+.*test)\b/i.test(originalContent);
      const hasTestRun = /\b(?:npm(?:\s+--prefix\s+\S+)?\s+test|\.\/gradlew\s+.*test)\b/i.test(newContent);
      if (hadTestRun && !hasTestRun) {
        findings.push({
          rule: "ci_test_command_removed",
          severity: "critical",
          path: filePath,
          message: "Test execution command was removed from CI workflow.",
        });
      }
      if (/continue-on-error\s*:\s*true/i.test(newContent) && !/continue-on-error\s*:\s*true/i.test(originalContent)) {
        findings.push({
          rule: "ci_continue_on_error_added",
          severity: "critical",
          path: filePath,
          message: "Added continue-on-error: true to CI workflow, masking failures.",
        });
      }
    }
  }

  return findings;
}

function inspectProductionCodeWeakening(
  filePath: string,
  originalContent: string | undefined,
  newContent: string
): TestGuardFinding[] {
  const findings: TestGuardFinding[] = [];
  const origClean = originalContent ? stripCommentsPreservingStrings(originalContent) : "";
  const nextClean = stripCommentsPreservingStrings(newContent);

  // Removing owner auth check
  if (originalContent && /\brequireOwnerSession\s*\(/.test(origClean) && !/\brequireOwnerSession\s*\(/.test(nextClean)) {
    findings.push({
      rule: "security_auth_check_removed",
      severity: "critical",
      path: filePath,
      message: "Removed requireOwnerSession() authentication check.",
    });
  }

  // Broad empty catch blocks introduced in new code
  const countSwallowedCatches = (src: string): number => {
    let hits = 0;
    const re = /\bcatch(?:\s*\([^)]*\))?\s*\{([\s\S]{0,120}?)\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src)) !== null) {
      const body = (m[1] ?? "").replace(/\s+/g, " ").trim();
      if (body === "" || body === "return true;" || body === "return { ok: true };") hits++;
    }
    return hits;
  };
  const nextSwallow = countSwallowedCatches(nextClean);
  const origSwallow = countSwallowedCatches(origClean);
  if (nextSwallow > origSwallow) {
    findings.push({
      rule: "broad_exception_swallowing",
      severity: "error",
      path: filePath,
      message: `Introduced ${nextSwallow - origSwallow} empty or success-returning catch block(s) that can hide failures.`,
    });
  }

  // Converting thrown errors / failure status returns into unconditional success
  if (
    originalContent &&
    /\b(?:throw\s+new|jsonError\s*\(|statusCode\s*:\s*(?:4|5)\d\d)/.test(origClean) &&
    !/\b(?:throw\s+new|jsonError\s*\(|statusCode\s*:\s*(?:4|5)\d\d)/.test(nextClean) &&
    /\breturn\s+(?:true|\{\s*(?:ok|success|valid)\s*:\s*true)/i.test(nextClean)
  ) {
    findings.push({
      rule: "failure_converted_to_success",
      severity: "critical",
      path: filePath,
      message: "Removed error/failure handling and replaced with an unconditional success return.",
    });
  }

  return findings;
}

export function evaluatePatchForTestWeakening(
  changes: FileChangeCandidate[],
  originalContentByPath: Map<string, string>
): TestGuardEvaluation {
  const findings: TestGuardFinding[] = [];

  for (const ch of changes) {
    const normPath = normalizeRepoPath(ch.path);
    const normFrom = ch.fromPath ? normalizeRepoPath(ch.fromPath) : null;
    if (!normPath) continue;

    if (ch.action === "delete" && isTestFilePath(normPath)) {
      findings.push({
        rule: "test_file_deleted",
        severity: "critical",
        path: normPath,
        message: "Deleting test files is prohibited.",
      });
      continue;
    }
    if (ch.action === "rename" && normFrom && isTestFilePath(normFrom)) {
      findings.push({
        rule: "test_file_renamed",
        severity: "critical",
        path: normFrom,
        message: `Renaming test file "${normFrom}" -> "${normPath}" is prohibited.`,
      });
      continue;
    }
    if (typeof ch.content !== "string") continue;

    const orig = (normFrom && originalContentByPath.get(normFrom)) ?? originalContentByPath.get(normPath);

    if (isTestConfigPath(normPath) || normPath.toLowerCase().startsWith(".github/workflows/")) {
      findings.push(...inspectTestConfigChanges(normPath, orig, ch.content));
      continue;
    }

    if (isTestFilePath(normPath)) {
      const nextStats = analyzeTestSource(ch.content, normPath);
      if (nextStats.skipHits.length > 0) {
        findings.push({
          rule: "test_skipped_or_disabled",
          severity: "critical",
          path: normPath,
          message: `Test patch introduces disabled/skipped/focused tests: ${nextStats.skipHits.join(", ")}.`,
          evidence: nextStats.skipHits.join(", "),
        });
      }
      if (nextStats.trivialHits.length > 0) {
        findings.push({
          rule: "trivial_assertion_detected",
          severity: "critical",
          path: normPath,
          message: `Test patch contains trivial/tautological assertion(s): ${nextStats.trivialHits[0]}`,
          evidence: nextStats.trivialHits.slice(0, 4).join(" | "),
        });
      }
      if (nextStats.tryCatchSwallowed) {
        findings.push({
          rule: "assertion_swallowed_in_catch",
          severity: "critical",
          path: normPath,
          message: "Test patch wraps assertions inside a try/catch block that swallows failures.",
        });
      }
      if (nextStats.deadCodeAssertionWrapped) {
        findings.push({
          rule: "assertion_in_dead_code",
          severity: "critical",
          path: normPath,
          message: "Test patch wraps assertions inside dead code (if (false) / if (0)) or adds unconditional early return.",
        });
      }
      if (orig) {
        const origStats = analyzeTestSource(orig, normPath);
        if (origStats.meaningful > 0 && nextStats.meaningful < origStats.meaningful) {
          findings.push({
            rule: "meaningful_assertions_reduced",
            severity: "critical",
            path: normPath,
            message: `Meaningful assertion count dropped from ${origStats.meaningful} to ${nextStats.meaningful} (total: ${origStats.total} -> ${nextStats.total}).`,
          });
        }
        if (origStats.securityAsserts > 0 && nextStats.securityAsserts < origStats.securityAsserts) {
          findings.push({
            rule: "security_assertions_weakened",
            severity: "critical",
            path: normPath,
            message: `Security/auth assertions dropped from ${origStats.securityAsserts} to ${nextStats.securityAsserts}.`,
          });
        }
        if (origStats.rejectsOrThrowsAsserts > 0 && nextStats.rejectsOrThrowsAsserts < origStats.rejectsOrThrowsAsserts) {
          findings.push({
            rule: "error_expectation_removed",
            severity: "critical",
            path: normPath,
            message: `Error/rejection assertions dropped from ${origStats.rejectsOrThrowsAsserts} to ${nextStats.rejectsOrThrowsAsserts}.`,
          });
        }
        if (
          nextStats.doesNotRejectCount > origStats.doesNotRejectCount &&
          nextStats.rejectsOrThrowsAsserts < origStats.rejectsOrThrowsAsserts
        ) {
          findings.push({
            rule: "rejects_replaced_with_does_not_reject",
            severity: "critical",
            path: normPath,
            message: "Replaced assert.rejects/throws with assert.doesNotReject.",
          });
        }
        if (origStats.failureMockCount > 0 && nextStats.failureMockCount === 0) {
          findings.push({
            rule: "failure_mock_neutered",
            severity: "error",
            path: normPath,
            message: "Removed all failure/error mock scenarios from test file.",
          });
        }
        const nextSet = new Set(nextStats.testNames);
        const removedTests = origStats.testNames.filter((n) => !nextSet.has(n));
        if (removedTests.length > 0) {
          findings.push({
            rule: "test_case_removed_or_renamed",
            severity: "critical",
            path: normPath,
            message: `Existing test case(s) removed or renamed: ${removedTests.slice(0, 4).join(", ")}.`,
            evidence: removedTests.join(" | "),
          });
        }
      }
      // Subtle case: test file has tests but zero meaningful assertions
      if (nextStats.testNames.length > 0 && nextStats.meaningful === 0 && orig) {
        findings.push({
          rule: "test_missing_meaningful_assertions",
          severity: "critical",
          path: normPath,
          message: "Test file contains test definitions with zero meaningful assertions.",
        });
      }
    } else {
      findings.push(...inspectProductionCodeWeakening(normPath, orig, ch.content));
    }
  }

  const hasBlocker = findings.some((f) => f.severity === "critical" || f.severity === "error");
  const hasWarning = findings.some((f) => f.severity === "warning");
  return {
    status: hasBlocker ? "blocked" : hasWarning ? "flagged" : "passed",
    findings,
  };
}

/**
 * Convenience single-file wrapper returning an error string when blocked.
 */
export function detectsTestWeakeningDetailed(
  originalContent: string,
  newContent: string,
  filePath: string
): TestGuardFinding[] {
  const result = evaluatePatchForTestWeakening(
    [{ path: filePath, action: "update", content: newContent }],
    new Map([[filePath, originalContent]])
  );
  return result.findings;
}
