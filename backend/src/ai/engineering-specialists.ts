/**
 * Coordinated 15-Specialist Engineering Intelligence Registry.
 *
 * Strictly honest: every specialist explicitly declares whether it executes as
 * a deterministic code module ("deterministic_module") or combines deterministic
 * checks with the shared free-first routed LLM ("hybrid_model_backed"). None are
 * misrepresented as separate fine-tuned models.
 */
import type { Env } from "../env.js";
import { analyzeArchitectureQuality, type ArchitectureQualityReport } from "./architecture-analyzer.js";
import { evaluateCodeQuality, type CodeQualityReport } from "./code-quality-analyzer.js";
import {
  buildRepositoryDependencyGraph,
  scanUntrustedRepoContentForInjections,
  type SourceInputFile,
} from "./improvement-intelligence.js";
import { buildRouterSummary, estimatePromptComplexity } from "./model-router.js";

export type SpecialistExecutionMode = "deterministic_module" | "hybrid_model_backed";

export interface EngineeringSpecialistDescriptor {
  id: string;
  domain: string;
  execution_mode: SpecialistExecutionMode;
  backed_by_modules: string[];
  handles_layers: string[];
  keywords: string[];
  description: string;
}

export interface SpecialistFinding {
  specialistId: string;
  domain: string;
  execution_mode: SpecialistExecutionMode;
  status: "ok" | "attention" | "blocked";
  summary: string;
  details: Record<string, unknown>;
}

export interface EngineeringPanelReport {
  goal: string;
  complexity: "simple" | "moderate" | "complex";
  selectedSpecialistIds: string[];
  architecture: ArchitectureQualityReport | null;
  codeQuality: CodeQualityReport | null;
  findings: SpecialistFinding[];
  honest_disclosure: string;
}

export const ENGINEERING_SPECIALISTS: ReadonlyArray<EngineeringSpecialistDescriptor> = [
  {
    id: "software_architecture",
    domain: "Software architecture",
    execution_mode: "deterministic_module",
    backed_by_modules: ["architecture-analyzer.ts", "improvement-intelligence.ts"],
    handles_layers: ["backend_ai", "backend_route", "backend_db", "android_ui"],
    keywords: ["architecture", "module", "coupling", "cycle", "circular", "refactor", "dependency", "design"],
    description: "Dependency mapping, circular import detection, layer boundaries, coupling, and modularity.",
  },
  {
    id: "android_kotlin",
    domain: "Android and Kotlin engineering",
    execution_mode: "hybrid_model_backed",
    backed_by_modules: ["improvement-intelligence.ts", "project-scaffolder.ts"],
    handles_layers: ["android_ui", "android_network", "android_model", "android_other"],
    keywords: ["android", "kotlin", "compose", "gradle", "retrofit", "apk", "viewmodel", "screen"],
    description: "Retrofit contract alignment, Compose/Kotlin file mapping, and Android scaffolding.",
  },
  {
    id: "backend_api",
    domain: "Backend and API engineering",
    execution_mode: "hybrid_model_backed",
    backed_by_modules: ["improvement-intelligence.ts", "code-quality-analyzer.ts"],
    handles_layers: ["backend_route", "backend_integration", "backend_other"],
    keywords: ["api", "route", "endpoint", "http", "rest", "backend", "handler", "contract"],
    description: "REST route discovery, cross-layer contract matching, and error-handling checks.",
  },
  {
    id: "cloudflare_worker_d1",
    domain: "Cloudflare Worker and database engineering",
    execution_mode: "deterministic_module",
    backed_by_modules: ["improvement-intelligence.ts", "db/improvements.ts"],
    handles_layers: ["backend_db", "migration", "config"],
    keywords: ["cloudflare", "worker", "wrangler", "d1", "r2", "kv", "binding", "cron"],
    description: "Worker runtime boundaries, D1 binding hygiene, and isolated test-config validation.",
  },
  {
    id: "frontend_ui",
    domain: "Frontend and user-interface engineering",
    execution_mode: "hybrid_model_backed",
    backed_by_modules: ["project-scaffolder.ts", "code-quality-analyzer.ts"],
    handles_layers: ["android_ui"],
    keywords: ["ui", "ux", "layout", "accessibility", "scroll", "clipboard", "button", "theme", "frontend"],
    description: "UI accessibility, responsive layout checks, and client interaction reliability.",
  },
  {
    id: "database_migrations",
    domain: "Database design and migrations",
    execution_mode: "deterministic_module",
    backed_by_modules: ["improvement-intelligence.ts", "improvement-safety.ts"],
    handles_layers: ["migration", "backend_db"],
    keywords: ["sql", "schema", "migration", "index", "table", "dedupe", "database", "query"],
    description: "Additive migration checks, table touch tracking, and destructive SQL prevention.",
  },
  {
    id: "cybersecurity",
    domain: "Cybersecurity",
    execution_mode: "deterministic_module",
    backed_by_modules: ["improvement-safety.ts", "improvement-intelligence.ts", "code-quality-analyzer.ts"],
    handles_layers: ["backend_security", "backend_route", "config"],
    keywords: ["security", "auth", "secret", "token", "ssrf", "injection", "xss", "vulnerability", "permission"],
    description: "Secret scanning, prompt-injection scanning, auth checks, and dependency script auditing.",
  },
  {
    id: "performance_optimization",
    domain: "Performance optimisation",
    execution_mode: "deterministic_module",
    backed_by_modules: ["architecture-analyzer.ts", "improvement-engine.ts"],
    handles_layers: ["backend_ai", "backend_db", "backend_route"],
    keywords: ["performance", "latency", "cache", "slow", "optimize", "throughput", "memory", "bundle"],
    description: "Oversized module pressure, coupling hotspots, caching/cooldown hygiene, and bundle checks.",
  },
  {
    id: "automated_testing",
    domain: "Automated testing",
    execution_mode: "deterministic_module",
    backed_by_modules: ["improvement-test-guard.ts", "improvement-verification.ts", "improvement-benchmarks.ts"],
    handles_layers: ["test"],
    keywords: ["test", "coverage", "assertion", "benchmark", "regression", "unit", "integration", "verify"],
    description: "Anti-test-weakening guard, linked test coverage mapping, and verification planning.",
  },
  {
    id: "debugging_rca",
    domain: "Debugging and root-cause analysis",
    execution_mode: "hybrid_model_backed",
    backed_by_modules: ["improvement-repair.ts", "improvement-pipeline.ts"],
    handles_layers: ["backend_ai", "backend_route", "backend_db", "test"],
    keywords: ["debug", "error", "failure", "crash", "root cause", "diagnose", "repair", "fix", "bug"],
    description: "9-category failure diagnosis, strategy fingerprinting, and non-repeating repair planning.",
  },
  {
    id: "git_github_ops",
    domain: "Git and GitHub operations",
    execution_mode: "deterministic_module",
    backed_by_modules: ["integrations/github.ts", "improvement-patch.ts"],
    handles_layers: ["workflow"],
    keywords: ["git", "github", "branch", "commit", "pr", "pull request", "ci", "merge", "patch"],
    description: "Isolated branch creation, anchored patches, draft PRs, and CI status parsing.",
  },
  {
    id: "ai_model_orchestration",
    domain: "AI integration and model orchestration",
    execution_mode: "deterministic_module",
    backed_by_modules: ["model-router.ts", "provider-registry.ts", "routed-inference.ts"],
    handles_layers: ["backend_ai"],
    keywords: ["model", "llm", "gemini", "openai", "router", "fallback", "quota", "token", "cost"],
    description: "Free-first provider routing, cooldown backoff, complexity sizing, and output validation.",
  },
  {
    id: "documentation",
    domain: "Documentation",
    execution_mode: "hybrid_model_backed",
    backed_by_modules: ["project-scaffolder.ts", "capability-registry.ts"],
    handles_layers: ["docs"],
    keywords: ["doc", "docs", "readme", "guide", "report", "audit", "specification"],
    description: "Technical documentation, honest status reporting, and capability registry alignment.",
  },
  {
    id: "reliability_infrastructure",
    domain: "Reliability and infrastructure",
    execution_mode: "deterministic_module",
    backed_by_modules: ["improvement-engine.ts", "db/jobs.ts", "db/improvements.ts"],
    handles_layers: ["workflow", "config", "backend_other"],
    keywords: ["reliability", "scheduler", "retry", "lease", "queue", "deploy", "infra", "recovery", "stale"],
    description: "Task leasing, retry exhaustion separation, stale recovery, and idempotent job queuing.",
  },
  {
    id: "app_creation_publishing",
    domain: "Application development and publishing preparation",
    execution_mode: "hybrid_model_backed",
    backed_by_modules: ["project-scaffolder.ts", "creations/generators.ts"],
    handles_layers: ["android_other", "config", "docs"],
    keywords: ["create app", "scaffold", "build app", "project", "release", "publish", "package"],
    description: "Reusable project scaffolding, release-readiness checklists, and owner-gated publication.",
  },
];

export function selectEngineeringSpecialists(
  goal: string,
  targetFiles: string[] = []
): EngineeringSpecialistDescriptor[] {
  const lower = goal.toLowerCase();
  const fileText = targetFiles.join(" ").toLowerCase();
  const selected = new Set<string>();

  for (const spec of ENGINEERING_SPECIALISTS) {
    if (spec.keywords.some((kw) => lower.includes(kw) || fileText.includes(kw))) {
      selected.add(spec.id);
    }
  }

  // Always include architecture, cybersecurity, and automated testing as baseline reviewers.
  selected.add("software_architecture");
  selected.add("cybersecurity");
  selected.add("automated_testing");

  return ENGINEERING_SPECIALISTS.filter((s) => selected.has(s.id));
}

export function runEngineeringSpecialistPanel(params: {
  env: Env;
  goal: string;
  files?: SourceInputFile[];
  proposedChanges?: Array<{ path: string; action: "create" | "update" | "delete" | "rename"; content?: string }>;
}): EngineeringPanelReport {
  const files = params.files ?? [];
  const complexity = estimatePromptComplexity(params.goal);
  const selected = selectEngineeringSpecialists(
    params.goal,
    files.map((f) => f.path)
  );
  const graph = buildRepositoryDependencyGraph(files);
  const architecture = files.length > 0 ? analyzeArchitectureQuality(graph, files) : null;
  const codeQuality =
    params.proposedChanges && params.proposedChanges.length > 0
      ? evaluateCodeQuality(
          params.proposedChanges,
          new Map(files.filter((f) => typeof f.content === "string").map((f) => [f.path, f.content!]))
        )
      : null;

  const findings: SpecialistFinding[] = [];

  for (const spec of selected) {
    if (spec.id === "software_architecture") {
      findings.push({
        specialistId: spec.id,
        domain: spec.domain,
        execution_mode: spec.execution_mode,
        status:
          architecture && (architecture.circularDependencies.length > 0 || architecture.layerViolations.length > 0)
            ? "attention"
            : "ok",
        summary: architecture
          ? architecture.summary
          : "No source files supplied for structural dependency analysis.",
        details: architecture
          ? {
              health_score: architecture.healthScore,
              circular_dependencies: architecture.circularDependencies.length,
              layer_violations: architecture.layerViolations.length,
              duplicated_blocks: architecture.duplicatedBlocks.length,
              oversized_modules: architecture.oversizedModules.length,
            }
          : {},
      });
    } else if (spec.id === "cybersecurity") {
      const inj = files.length > 0 ? scanUntrustedRepoContentForInjections(files) : null;
      const qualityBlocked = codeQuality?.findings.some((f) => f.rule === "hardcoded_secret_pattern" || f.rule === "unsafe_dynamic_eval");
      findings.push({
        specialistId: spec.id,
        domain: spec.domain,
        execution_mode: spec.execution_mode,
        status: qualityBlocked ? "blocked" : inj && inj.flaggedFiles.length > 0 ? "attention" : "ok",
        summary: qualityBlocked
          ? "Blocked unsafe dynamic execution or credential pattern in proposed changes."
          : inj
            ? `Scanned ${inj.scannedFiles} file(s); ${inj.flaggedFiles.length} flagged for prompt-injection directives.`
            : "Security scan ready; supply source files or proposed patches to inspect.",
        details: {
          flagged_files: inj?.flaggedFiles ?? [],
          finding_count: inj?.findings.length ?? 0,
        },
      });
    } else if (spec.id === "automated_testing") {
      findings.push({
        specialistId: spec.id,
        domain: spec.domain,
        execution_mode: spec.execution_mode,
        status: graph.untestedSourceFiles.length > 0 ? "attention" : "ok",
        summary:
          files.length > 0
            ? `${graph.untestedSourceFiles.length} backend source file(s) lack a linked test file.`
            : "No source files supplied for test-link inspection.",
        details: {
          untested_count: graph.untestedSourceFiles.length,
          untested_sample: graph.untestedSourceFiles.slice(0, 8),
        },
      });
    } else if (spec.id === "ai_model_orchestration") {
      const routerSummary = buildRouterSummary(params.env);
      findings.push({
        specialistId: spec.id,
        domain: spec.domain,
        execution_mode: spec.execution_mode,
        status: routerSummary.configured_count > 0 ? "ok" : "attention",
        summary: `${routerSummary.configured_count} AI provider(s) configured; default=${routerSummary.default_provider ?? "none"} (${routerSummary.default_model ?? "none"}).`,
        details: { ...routerSummary, task_complexity: complexity },
      });
    } else if (spec.id === "backend_api" || spec.id === "performance_optimization") {
      findings.push({
        specialistId: spec.id,
        domain: spec.domain,
        execution_mode: spec.execution_mode,
        status:
          codeQuality?.status === "blocked"
            ? "blocked"
            : architecture && (architecture.oversizedModules.length > 0 || architecture.couplingHotspots.length > 0)
              ? "attention"
              : "ok",
        summary:
          spec.id === "backend_api"
            ? `Tracked ${graph.backendRoutes.length} backend route(s) and ${graph.crossLayerLinks.length} Android-to-backend link(s).`
            : architecture
              ? `${architecture.oversizedModules.length} oversized module(s) and ${architecture.couplingHotspots.length} high-coupling hotspot(s).`
              : "No source files supplied for performance review.",
        details:
          spec.id === "backend_api"
            ? { routes: graph.backendRoutes.length, cross_layer_links: graph.crossLayerLinks.length }
            : { oversized: architecture?.oversizedModules.length ?? 0, coupling_hotspots: architecture?.couplingHotspots.length ?? 0 },
      });
    } else {
      findings.push({
        specialistId: spec.id,
        domain: spec.domain,
        execution_mode: spec.execution_mode,
        status: "ok",
        summary: `${spec.domain} specialist assigned (${spec.execution_mode}) via ${spec.backed_by_modules.join(", ")}.`,
        details: { backed_by_modules: spec.backed_by_modules },
      });
    }
  }

  return {
    goal: params.goal,
    complexity,
    selectedSpecialistIds: selected.map((s) => s.id),
    architecture,
    codeQuality,
    findings,
    honest_disclosure:
      "Specialists are coordinated deterministic modules and/or shared free-first model workflows — not 15 separate trained neural models.",
  };
}
