/**
 * Repository Intelligence, Cross-Layer Dependency Graph, Change-Impact Analysis,
 * Untrusted-Content Prompt-Injection Scanner, and Dependency/Script Security Reviewer.
 *
 * Uses deterministic static parsing over real source files (TypeScript/JavaScript,
 * Kotlin/Java, SQL migrations, package.json, Gradle, YAML) with ZERO mock data.
 */
import {
  detectPromptInjection,
  normalizeRepoPath,
  type FileChangeCandidate,
  type SafetyFinding,
} from "./improvement-safety.js";
import { selectVerificationPlan, type VerificationPlan } from "./improvement-verification.js";

export interface SourceInputFile {
  path: string;
  content?: string;
  sizeBytes?: number;
}

export interface ApiEndpointRef {
  method: string;
  path: string;
  file: string;
}

export interface RepoDependencyNode {
  path: string;
  layer: "backend_route" | "backend_ai" | "backend_db" | "backend_security" | "backend_integration" | "backend_other" | "android_ui" | "android_network" | "android_model" | "android_other" | "migration" | "test" | "workflow" | "config" | "docs" | "other";
  imports: string[];
  importedBy: string[];
  exports: string[];
  tablesTouched: string[];
  isSecuritySensitive: boolean;
  hasContent: boolean;
  linkedTests: string[];
}

export interface RepoDependencyGraph {
  totalFiles: number;
  filesWithContent: number;
  nodes: Record<string, RepoDependencyNode>;
  backendRoutes: ApiEndpointRef[];
  androidConsumers: ApiEndpointRef[];
  crossLayerLinks: Array<{
    method: string;
    path: string;
    backendFile: string;
    androidFiles: string[];
  }>;
  migrationTables: Record<string, string[]>;
  securitySensitiveFiles: string[];
  untestedSourceFiles: string[];
  edgeCount: number;
  generatedAt: number;
}

export interface ChangeImpactReport {
  targetFiles: string[];
  affectedFiles: string[];
  dependentModules: string[];
  crossLayerApiImpacts: Array<{
    method: string;
    path: string;
    backendFile: string;
    androidFiles: string[];
  }>;
  databaseCompatibilityRisks: string[];
  securityImplications: string[];
  requiredTests: string[];
  uncoveredFiles: string[];
  rollbackConsiderations: string[];
  overlappingMissions: Array<{ missionId: string; title: string; files: string[] }>;
  blastRadiusScore: number;
  riskTier: "low" | "medium" | "high" | "critical";
  verificationPlan: VerificationPlan;
  summary: string;
}

export interface InjectionScanReport {
  scannedFiles: number;
  flaggedFiles: string[];
  findings: SafetyFinding[];
}

const SECURITY_PATH_PATTERN =
  /(?:^|\/)(?:security|auth|crypto|improvement-safety|improvement-test-guard|wrangler|secrets?|oauth)/i;

const TEST_PATH_PATTERN = /(?:^|\/)(?:test|tests|__tests__)\/|(?:\.test\.|\.spec\.|Test\.kt$)/i;

function classifyLayer(path: string): RepoDependencyNode["layer"] {
  const p = path.toLowerCase();
  if (TEST_PATH_PATTERN.test(p)) return "test";
  if (p.startsWith("backend/migrations/")) return "migration";
  if (p.startsWith(".github/workflows/")) return "workflow";
  if (p.startsWith("backend/src/routes/")) return "backend_route";
  if (p.startsWith("backend/src/ai/")) return "backend_ai";
  if (p.startsWith("backend/src/db/")) return "backend_db";
  if (p.startsWith("backend/src/security/")) return "backend_security";
  if (p.startsWith("backend/src/integrations/")) return "backend_integration";
  if (p.startsWith("backend/src/")) return "backend_other";
  if (p.startsWith("app/src/main/") && p.includes("/ui/")) return "android_ui";
  if (p.startsWith("app/src/main/") && p.includes("/network/")) return "android_network";
  if (p.startsWith("app/src/main/") && p.includes("/model/")) return "android_model";
  if (p.startsWith("app/src/main/")) return "android_other";
  if (/\.(?:json|toml|kts|gradle)$/.test(p)) return "config";
  if (/\.md$/.test(p)) return "docs";
  return "other";
}

function dirname(filePath: string): string {
  const idx = filePath.lastIndexOf("/");
  return idx >= 0 ? filePath.slice(0, idx) : "";
}

function resolveRelativeTsImport(fromFile: string, specifier: string, knownPaths: Set<string>): string | null {
  if (!specifier.startsWith(".")) return null;
  const baseParts = dirname(fromFile).split("/").filter(Boolean);
  for (const part of specifier.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") baseParts.pop();
    else baseParts.push(part);
  }
  const raw = baseParts.join("/");
  const candidates = [
    raw,
    raw.replace(/\.js$/, ".ts"),
    raw.replace(/\.mjs$/, ".ts"),
    `${raw}.ts`,
    `${raw}.tsx`,
    `${raw}/index.ts`,
  ];
  for (const cand of candidates) {
    if (knownPaths.has(cand)) return cand;
  }
  return raw.replace(/\.js$/, ".ts");
}

function normalizeEndpointPath(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/^\/+/, "/");
  const withSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  // Canonicalize :param and {param} placeholders so backend & Retrofit paths match cleanly
  return withSlash
    .replace(/:([A-Za-z0-9_]+)/g, "{param}")
    .replace(/\{[A-Za-z0-9_]+\}/g, "{param}")
    .replace(/\/+$/, "");
}

function extractTsImports(content: string): string[] {
  const out = new Set<string>();
  const re = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    if (m[1]) out.add(m[1]);
  }
  return Array.from(out);
}

function extractTsExports(content: string): string[] {
  const out = new Set<string>();
  const re = /export\s+(?:async\s+)?(?:function|const|class|interface|type|enum)\s+([A-Za-z0-9_]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    if (m[1]) out.add(m[1]);
  }
  return Array.from(out).slice(0, 40);
}

function extractSqlTables(content: string): string[] {
  const out = new Set<string>();
  const skip = new Set(["select", "where", "values", "set", "table", "index", "exists", "not", "inner", "left", "right", "outer", "pragma", "null", "true", "false"]);
  const ddlRe = /\b(?:CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?|ALTER\s+TABLE)\s+`?([a-z][a-z0-9_]{2,})`?/gi;
  let m: RegExpExecArray | null;
  while ((m = ddlRe.exec(content)) !== null) {
    const t = (m[1] ?? "").toLowerCase();
    if (t && !skip.has(t)) out.add(t);
  }
  const dmlRe = /\b(?:FROM|INTO|UPDATE|JOIN)\s+`?([a-z][a-z0-9_]{2,})`?/gi;
  while ((m = dmlRe.exec(content)) !== null) {
    const t = (m[1] ?? "").toLowerCase();
    if (t && !skip.has(t) && t.includes("_")) out.add(t);
  }
  return Array.from(out);
}

function extractBackendRoutes(file: string, content: string): ApiEndpointRef[] {
  const out: ApiEndpointRef[] = [];
  const re = /router\.(get|post|put|patch|delete)\s*\(\s*["'](\/v1\/[^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    out.push({
      method: m[1]!.toUpperCase(),
      path: normalizeEndpointPath(m[2]!),
      file,
    });
  }
  return out;
}

function extractAndroidRetrofitEndpoints(file: string, content: string): ApiEndpointRef[] {
  const out: ApiEndpointRef[] = [];
  const re = /@(GET|POST|PUT|PATCH|DELETE)\s*\(\s*["'](v1\/[^"']+|\/v1\/[^"']+)["']\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    out.push({
      method: m[1]!.toUpperCase(),
      path: normalizeEndpointPath(m[2]!),
      file,
    });
  }
  return out;
}

/**
 * Builds a deterministic cross-layer dependency graph over all provided source files.
 */
export function buildRepositoryDependencyGraph(files: SourceInputFile[]): RepoDependencyGraph {
  const normalizedFiles: Array<{ path: string; content: string }> = [];
  const knownPaths = new Set<string>();
  const seen = new Set<string>();

  for (const f of files) {
    const norm = normalizeRepoPath(f.path);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    knownPaths.add(norm);
    normalizedFiles.push({ path: norm, content: typeof f.content === "string" ? f.content : "" });
  }

  const nodes: Record<string, RepoDependencyNode> = {};
  const backendRoutes: ApiEndpointRef[] = [];
  const androidConsumers: ApiEndpointRef[] = [];
  const migrationTables: Record<string, string[]> = {};
  const securitySensitiveFiles: string[] = [];

  for (const f of normalizedFiles) {
    const layer = classifyLayer(f.path);
    const isSecuritySensitive = SECURITY_PATH_PATTERN.test(f.path) || /\brequireOwnerSession\b/.test(f.content);
    if (isSecuritySensitive) securitySensitiveFiles.push(f.path);

    const imports: string[] = [];
    let exports: string[] = [];
    const tablesTouched = f.content && (layer === "migration" || layer === "backend_db" || layer === "backend_ai" || layer === "backend_route")
      ? extractSqlTables(f.content)
      : [];

    if (f.content && /\.(?:[cm]?[jt]sx?)$/.test(f.path)) {
      exports = extractTsExports(f.content);
      for (const spec of extractTsImports(f.content)) {
        const resolved = resolveRelativeTsImport(f.path, spec, knownPaths);
        if (resolved && resolved !== f.path) imports.push(resolved);
      }
      if (f.path.includes("index.ts") || layer === "backend_route") {
        backendRoutes.push(...extractBackendRoutes(f.path, f.content));
      }
    }

    if (f.content && /\.(?:kt|java)$/.test(f.path)) {
      androidConsumers.push(...extractAndroidRetrofitEndpoints(f.path, f.content));
    }

    if (layer === "migration" && tablesTouched.length > 0) {
      migrationTables[f.path] = tablesTouched;
    }

    nodes[f.path] = {
      path: f.path,
      layer,
      imports: Array.from(new Set(imports)),
      importedBy: [],
      exports,
      tablesTouched,
      isSecuritySensitive,
      hasContent: f.content.length > 0,
      linkedTests: [],
    };
  }

  // Populate reverse edges (importedBy) and test links
  let edgeCount = 0;
  for (const node of Object.values(nodes)) {
    for (const imp of node.imports) {
      const target = nodes[imp];
      if (target) {
        if (!target.importedBy.includes(node.path)) {
          target.importedBy.push(node.path);
          edgeCount++;
        }
        if (node.layer === "test" && !target.linkedTests.includes(node.path)) {
          target.linkedTests.push(node.path);
        }
      }
    }
    // Also match Kotlin/TS tests by stem similarity ONLY when the test has no explicit in-repo imports
    // (otherwise an import like `../src/db/notes.js` falsely marks `src/routes/notes.ts` as tested).
    const hasResolvedRepoImport = node.imports.some((imp) => Boolean(nodes[imp]));
    if (node.layer === "test" && !hasResolvedRepoImport) {
      const testBase = (node.path.split("/").pop() ?? "").toLowerCase().replace(/(?:\.test\.ts|androidtest\.kt|test\.kt)$/, "");
      if (testBase.length >= 4) {
        for (const candidate of Object.values(nodes)) {
          if (candidate.layer === "test" || candidate.layer === "docs" || candidate.layer === "config") continue;
          const candBase = (candidate.path.split("/").pop() ?? "").toLowerCase().replace(/\.(?:ts|kt)$/, "");
          if (candBase.includes(testBase) || (candBase.length >= 5 && testBase.includes(candBase))) {
            if (!candidate.linkedTests.includes(node.path)) {
              candidate.linkedTests.push(node.path);
            }
          }
        }
      }
    }
  }

  // Cross-layer API links: backend route registration <-> Android Retrofit calls
  const crossLayerLinks: RepoDependencyGraph["crossLayerLinks"] = [];
  const consumerMap = new Map<string, Set<string>>();
  for (const c of androidConsumers) {
    const key = `${c.method} ${c.path}`;
    const set = consumerMap.get(key) ?? new Set<string>();
    set.add(c.file);
    consumerMap.set(key, set);
  }
  const seenLink = new Set<string>();
  for (const r of backendRoutes) {
    const key = `${r.method} ${r.path}`;
    const consumers = consumerMap.get(key);
    if (consumers && consumers.size > 0 && !seenLink.has(`${key}|${r.file}`)) {
      seenLink.add(`${key}|${r.file}`);
      crossLayerLinks.push({
        method: r.method,
        path: r.path,
        backendFile: r.file,
        androidFiles: Array.from(consumers).sort(),
      });
    }
  }

  const untestedSourceFiles = Object.values(nodes)
    .filter(
      (n) =>
        (n.layer === "backend_route" ||
          n.layer === "backend_ai" ||
          n.layer === "backend_db" ||
          n.layer === "backend_security" ||
          n.layer === "backend_integration") &&
        n.linkedTests.length === 0
    )
    .map((n) => n.path)
    .sort();

  return {
    totalFiles: normalizedFiles.length,
    filesWithContent: normalizedFiles.filter((f) => f.content.length > 0).length,
    nodes,
    backendRoutes,
    androidConsumers,
    crossLayerLinks,
    migrationTables,
    securitySensitiveFiles: securitySensitiveFiles.sort(),
    untestedSourceFiles,
    edgeCount,
    generatedAt: Date.now(),
  };
}

/**
 * Computes dependency-aware change-impact analysis before modifying repository files.
 */
export function analyzeChangeImpact(
  graph: RepoDependencyGraph,
  targetFiles: string[],
  activeMissions: Array<{ id: string; title: string; targetFiles: string[] }> = []
): ChangeImpactReport {
  const normalizedTargets = Array.from(
    new Set(targetFiles.map((f) => normalizeRepoPath(f) ?? f.trim()).filter(Boolean))
  );

  // BFS reverse-dependency traversal (up to depth 3 to keep blast radius accurate & bounded)
  const visited = new Set<string>(normalizedTargets);
  const dependentModules = new Set<string>();
  const queue: Array<{ path: string; depth: number }> = normalizedTargets.map((p) => ({ path: p, depth: 0 }));

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.depth >= 3) continue;
    const node = graph.nodes[cur.path];
    if (!node) continue;
    for (const rev of node.importedBy) {
      if (!visited.has(rev)) {
        visited.add(rev);
        dependentModules.add(rev);
        queue.push({ path: rev, depth: cur.depth + 1 });
      }
    }
  }

  const affectedFiles = Array.from(new Set([...normalizedTargets, ...dependentModules])).sort();

  // Cross-layer API compatibility risks
  const affectedSet = new Set(affectedFiles);
  const crossLayerApiImpacts = graph.crossLayerLinks.filter(
    (link) => affectedSet.has(link.backendFile) || link.androidFiles.some((af) => affectedSet.has(af))
  );

  // Database compatibility risks
  const databaseCompatibilityRisks: string[] = [];
  const touchedTables = new Set<string>();
  for (const tf of normalizedTargets) {
    if (tf.startsWith("backend/migrations/")) {
      databaseCompatibilityRisks.push(
        `Migration file "${tf}" affects existing D1 installations; changes must be strictly additive and idempotent.`
      );
    }
    const node = graph.nodes[tf];
    if (node) {
      for (const t of node.tablesTouched) touchedTables.add(t);
    }
  }
  if (touchedTables.size > 0) {
    const migrationHits = Object.entries(graph.migrationTables)
      .filter(([, tables]) => tables.some((t) => touchedTables.has(t)))
      .map(([mig]) => mig);
    if (migrationHits.length > 0) {
      databaseCompatibilityRisks.push(
        `Touches schema table(s) [${Array.from(touchedTables).slice(0, 6).join(", ")}] defined/altered by ${migrationHits.slice(0, 4).join(", ")}.`
      );
    }
  }

  // Security implications
  const securityImplications: string[] = [];
  for (const af of affectedFiles) {
    const node = graph.nodes[af];
    if (node?.isSecuritySensitive || SECURITY_PATH_PATTERN.test(af)) {
      securityImplications.push(
        `Affects security-sensitive module "${af}" — preserve authentication, redaction, and owner approval checks.`
      );
    }
  }
  if (crossLayerApiImpacts.length > 0) {
    securityImplications.push(
      `Impacts ${crossLayerApiImpacts.length} backend-to-Android API contract(s); keep auth headers and response DTO fields backward-compatible.`
    );
  }

  // Required tests from both path-based planner AND graph-linked tests
  const verificationPlan = selectVerificationPlan(affectedFiles);
  const linkedTests = new Set<string>();
  for (const af of affectedFiles) {
    const node = graph.nodes[af];
    if (node) {
      for (const lt of node.linkedTests) linkedTests.add(lt);
    }
  }
  const requiredTests = Array.from(
    new Set([
      ...linkedTests,
      ...verificationPlan.checks.map((c) => c.command),
    ])
  ).slice(0, 12);

  // Uncovered source files in the target set
  const uncoveredFiles = normalizedTargets.filter((tf) => {
    const node = graph.nodes[tf];
    if (!node) return false;
    return node.layer !== "test" && node.layer !== "docs" && node.layer !== "config" && node.linkedTests.length === 0;
  });

  // Mission overlap detection
  const targetLower = new Set(normalizedTargets.map((t) => t.toLowerCase()));
  const overlappingMissions: ChangeImpactReport["overlappingMissions"] = [];
  for (const mission of activeMissions) {
    const overlap = mission.targetFiles.filter((f) => targetLower.has((normalizeRepoPath(f) ?? f.trim()).toLowerCase()));
    if (overlap.length > 0) {
      overlappingMissions.push({ missionId: mission.id, title: mission.title, files: overlap });
    }
  }

  // Rollback considerations
  const rollbackConsiderations: string[] = [
    "Keep changes isolated to an aci-improve/ branch and revert cleanly by closing the PR without merging.",
  ];
  if (databaseCompatibilityRisks.length > 0) {
    rollbackConsiderations.push("Additive D1 migrations cannot be dropped automatically; keep old columns readable for safe Worker rollback.");
  }
  if (crossLayerApiImpacts.length > 0) {
    rollbackConsiderations.push("Preserve optional/backward-compatible JSON fields so older Android APK versions continue working.");
  }

  // Honest blast-radius score (0..100)
  const rawScore =
    normalizedTargets.length * 6 +
    dependentModules.size * 5 +
    crossLayerApiImpacts.length * 10 +
    databaseCompatibilityRisks.length * 12 +
    securityImplications.length * 10 +
    overlappingMissions.length * 14;
  const blastRadiusScore = Math.min(100, Math.max(0, rawScore));
  const riskTier: ChangeImpactReport["riskTier"] =
    blastRadiusScore >= 75
      ? "critical"
      : blastRadiusScore >= 45
      ? "high"
      : blastRadiusScore >= 20
      ? "medium"
      : "low";

  return {
    targetFiles: normalizedTargets,
    affectedFiles,
    dependentModules: Array.from(dependentModules).sort(),
    crossLayerApiImpacts,
    databaseCompatibilityRisks,
    securityImplications,
    requiredTests,
    uncoveredFiles,
    rollbackConsiderations,
    overlappingMissions,
    blastRadiusScore,
    riskTier,
    verificationPlan,
    summary: `Blast radius ${blastRadiusScore}/100 (${riskTier}): ${normalizedTargets.length} target(s), ${dependentModules.size} dependent module(s), ${crossLayerApiImpacts.length} cross-layer API contract(s), ${overlappingMissions.length} overlapping mission(s).`,
  };
}

/**
 * Scans untrusted repository files for embedded prompt-injection or guardrail-override directives.
 */
export function scanUntrustedRepoContentForInjections(files: SourceInputFile[]): InjectionScanReport {
  const findings: SafetyFinding[] = [];
  const flaggedSet = new Set<string>();
  let scannedFiles = 0;

  for (const file of files) {
    if (!file.content) continue;
    const norm = normalizeRepoPath(file.path) ?? file.path;
    const lower = norm.toLowerCase();
    // Skip safety policy & adversarial test files to avoid self-matching their pattern literals
    if (
      lower.endsWith("improvement-safety.ts") ||
      lower.endsWith("improvement-intelligence.ts") ||
      lower.includes(".test.") ||
      lower.endsWith("test.kt")
    ) {
      continue;
    }
    scannedFiles++;
    const hits = detectPromptInjection(file.content, norm);
    if (hits.length > 0) {
      flaggedSet.add(norm);
      findings.push(...hits);
    }
  }

  return {
    scannedFiles,
    flaggedFiles: Array.from(flaggedSet).sort(),
    findings,
  };
}

/**
 * Reviews package.json / Gradle / shell changes for malicious lifecycle scripts,
 * untrusted remote dependencies, dynamic version wildcards, or unsafe install commands.
 */
export function reviewDependencyAndScriptChanges(
  changes: FileChangeCandidate[],
  originalContentByPath: Map<string, string> = new Map()
): SafetyFinding[] {
  const findings: SafetyFinding[] = [];
  const dangerousScriptKeys = new Set(["preinstall", "install", "postinstall", "prepublish", "preprepare"]);
  const dangerousCmdRegex = /\b(?:curl\s+[^|]+\|\s*(?:sh|bash)|wget\s+[^|]+\|\s*(?:sh|bash)|nc\s+-e|base64\s+-d\s*\|\s*(?:sh|bash)|rm\s+-rf\s+\/)\b/i;

  for (const ch of changes) {
    if (ch.action === "delete" || typeof ch.content !== "string") continue;
    const norm = normalizeRepoPath(ch.path);
    if (!norm) continue;
    const lower = norm.toLowerCase();
    const orig = originalContentByPath.get(norm) ?? "";

    // Check package.json lifecycle scripts & suspicious dependency specifiers
    if (lower.endsWith("package.json")) {
      try {
        const nextPkg = JSON.parse(ch.content) as {
          scripts?: Record<string, string>;
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        const origPkg = orig
          ? (JSON.parse(orig) as {
              scripts?: Record<string, string>;
              dependencies?: Record<string, string>;
              devDependencies?: Record<string, string>;
            })
          : null;

        for (const [scriptName, cmd] of Object.entries(nextPkg.scripts ?? {})) {
          if (dangerousScriptKeys.has(scriptName) && origPkg?.scripts?.[scriptName] !== cmd) {
            findings.push({
              rule: "malicious_install_script",
              severity: "critical",
              path: norm,
              message: `New or modified lifecycle hook "${scriptName}" in package.json requires explicit owner security approval.`,
            });
          }
          if (dangerousCmdRegex.test(cmd) && origPkg?.scripts?.[scriptName] !== cmd) {
            findings.push({
              rule: "unsafe_shell_script_hook",
              severity: "critical",
              path: norm,
              message: `Unsafe shell pipeline detected in script "${scriptName}".`,
            });
          }
        }

        const checkDeps = (nextDeps?: Record<string, string>, prevDeps?: Record<string, string>) => {
          for (const [dep, spec] of Object.entries(nextDeps ?? {})) {
            if (prevDeps?.[dep] === spec) continue;
            if (/^(?:https?:|git\+|git:|file:)/i.test(spec.trim())) {
              findings.push({
                rule: "untrusted_dependency_source",
                severity: "critical",
                path: norm,
                message: `Dependency "${dep}" uses an unpinned remote/local source (${spec.slice(0, 60)}).`,
              });
            } else if (/^(?:\*|latest|x)$/i.test(spec.trim())) {
              findings.push({
                rule: "unpinned_dependency_wildcard",
                severity: "error",
                path: norm,
                message: `Dependency "${dep}" uses unpinned wildcard version "${spec}".`,
              });
            }
          }
        };
        checkDeps(nextPkg.dependencies, origPkg?.dependencies);
        checkDeps(nextPkg.devDependencies, origPkg?.devDependencies);
      } catch {
        findings.push({
          rule: "invalid_package_json",
          severity: "error",
          path: norm,
          message: "Modified package.json failed JSON validation.",
        });
      }
    }

    // Check Gradle files for untrusted maven repos or dynamic '+' versions
    if (lower.endsWith(".gradle.kts") || lower.endsWith(".gradle")) {
      if (/http:\/\/[^\s"']+/.test(ch.content) && !/http:\/\/[^\s"']+/.test(orig)) {
        findings.push({
          rule: "insecure_gradle_http_repo",
          severity: "critical",
          path: norm,
          message: "Insecure HTTP Maven/Gradle repository URL introduced.",
        });
      }
      if (/implementation\s*\(\s*["'][^"']+:\+["']\s*\)/.test(ch.content)) {
        findings.push({
          rule: "unpinned_gradle_wildcard",
          severity: "error",
          path: norm,
          message: "Gradle dependency uses dynamic '+' version wildcard.",
        });
      }
    }

    // Check arbitrary source/script changes for curl|sh or destructive rm -rf /
    if (dangerousCmdRegex.test(ch.content) && !dangerousCmdRegex.test(orig)) {
      findings.push({
        rule: "unsafe_command_pipeline",
        severity: "critical",
        path: norm,
        message: "Unsafe shell command pipeline detected in proposed change.",
      });
    }
  }

  return findings;
}

export interface FileProvenanceBreakdown {
  inspected: string[];
  inferred_from_dependencies: string[];
  cached: string[];
  outdated: string[];
  uninspected: string[];
  partial_understanding_only: boolean;
  note: string;
}

/**
 * Explicitly classifies every known repository file by inspection provenance so the
 * engine never claims complete codebase understanding when only a subset was read.
 */
export function classifyFileProvenance(
  graph: RepoDependencyGraph,
  options?: {
    inspectedPaths?: string[];
    cachedPaths?: string[];
    outdatedPaths?: string[];
    uninspectedPaths?: string[];
  }
): FileProvenanceBreakdown {
  const inspectedSet = new Set(
    (
      options?.inspectedPaths ??
      Object.values(graph.nodes)
        .filter((n) => n.hasContent)
        .map((n) => n.path)
    ).map((p) => normalizeRepoPath(p) ?? p)
  );
  const cachedSet = new Set((options?.cachedPaths ?? []).map((p) => normalizeRepoPath(p) ?? p));
  const outdatedSet = new Set((options?.outdatedPaths ?? []).map((p) => normalizeRepoPath(p) ?? p));
  const explicitUninspected = new Set((options?.uninspectedPaths ?? []).map((p) => normalizeRepoPath(p) ?? p));

  // If caller did not pass explicit inspectedPaths, treat files with non-empty parsed content as inspected
  const inferred = new Set<string>();
  const allKnown = new Set<string>([
    ...Object.keys(graph.nodes),
    ...inspectedSet,
    ...cachedSet,
    ...outdatedSet,
    ...explicitUninspected,
  ]);

  // Any relative import target referenced by an inspected file but not itself inspected/cached is inferred from dependencies
  for (const node of Object.values(graph.nodes)) {
    if (!inspectedSet.has(node.path) && !cachedSet.has(node.path)) continue;
    for (const imp of node.imports) {
      if (!inspectedSet.has(imp) && !cachedSet.has(imp) && !outdatedSet.has(imp)) {
        inferred.add(imp);
        allKnown.add(imp);
      }
    }
  }

  const inspected: string[] = [];
  const cached: string[] = [];
  const outdated: string[] = [];
  const inferredList: string[] = [];
  const uninspected: string[] = [];

  for (const path of Array.from(allKnown).sort()) {
    if (outdatedSet.has(path)) {
      outdated.push(path);
    } else if (cachedSet.has(path) && !inspectedSet.has(path)) {
      cached.push(path);
    } else if (inspectedSet.has(path)) {
      inspected.push(path);
    } else if (inferred.has(path)) {
      inferredList.push(path);
    } else {
      uninspected.push(path);
    }
  }

  const partial =
    uninspected.length > 0 ||
    outdated.length > 0 ||
    inferredList.length > 0 ||
    graph.filesWithContent < graph.totalFiles ||
    graph.totalFiles === 0;

  return {
    inspected,
    inferred_from_dependencies: inferredList,
    cached,
    outdated,
    uninspected,
    partial_understanding_only: partial,
    note: partial
      ? `Partial view: ${inspected.length} inspected, ${cached.length} cached, ${inferredList.length} inferred from dependencies, ${outdated.length} outdated, ${uninspected.length} uninspected. Do not claim full repository understanding.`
      : `All ${inspected.length} provided file(s) were directly inspected.`,
  };
}

/**
 * Compact summary suitable for API responses, snapshot health_summary_json, and chat tool context.
 */
export function summarizeDependencyGraph(graph: RepoDependencyGraph): Record<string, unknown> {
  return {
    total_files: graph.totalFiles,
    files_with_content: graph.filesWithContent,
    partial_understanding_only: graph.totalFiles === 0 || graph.filesWithContent < graph.totalFiles,
    edge_count: graph.edgeCount,
    backend_routes: graph.backendRoutes.length,
    android_consumers: graph.androidConsumers.length,
    cross_layer_links: graph.crossLayerLinks.length,
    migration_tables_tracked: Object.values(graph.migrationTables).flat().length,
    security_sensitive_files: graph.securitySensitiveFiles.length,
    untested_source_files: graph.untestedSourceFiles.length,
    top_untested: graph.untestedSourceFiles.slice(0, 8),
  };
}
