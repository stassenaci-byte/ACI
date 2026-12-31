/**
 * Unified ACI Cognitive Core Ecosystem Registry & Goal Coordinator.
 *
 * Brings every specialist engine in ACI under ONE versioned CognitiveEngine
 * contract coordinated by executeCognitivePlan():
 * - research.multi_source         (40 zero-cost public sources, ranking, conflict, gap & graph synthesis)
 * - knowledge.graph_synthesis     (Entity extraction, BFS multi-hop paths, consensus, entropy)
 * - reasoning.structured_analysis (Decomposition, 12-rule fallacy scan, Bayes, MCDA, Fermi, premortem)
 * - images.public_search          (Openverse, Wikimedia Commons, NASA Images, Library of Congress)
 * - science.math_vibration        (Safe parser, integration, harmonics, resonance, DFT, stats, linear/root/opt)
 * - media.studio_plan             (Video storyboard/continuity bible, SRT/VTT, music theory)
 * - memory.retrieve               (Persistent D1 memory retrieval with injection quarantine)
 * - self_dev.*                    (Existing 7 self-improvement adapters from cognitive-improvement.ts)
 */
import type { Env } from "../env.js";
import { appendAuditEvent } from "../db/improvements.js";
import { searchPublicImages, type ImageLicenseFilter, type ImageSourceFilter } from "../integrations/image-search.js";
import {
  COGNITIVE_PLAN_SCHEMA_VERSION,
  executeCognitivePlan,
  type CognitiveEngine,
  type CognitiveEngineDescriptor,
  type CognitiveExecutionReport,
  type CognitivePlan,
  type CognitivePlanStep,
} from "./cognitive-core.js";
import { createImprovementCognitiveEngines } from "./cognitive-improvement.js";
import { sanitizeSecretText } from "./improvement-safety.js";
import { createMediaStudioCognitiveEngine } from "./media-studio.js";
import { createProductionValidationCognitiveEngine } from "./production-engine.js";
import { retrieveRelevantMemoryContext } from "./memory-retrieval.js";
import { createResearchCognitiveEngine } from "./research-engine.js";
import { createScienceMathCognitiveEngine } from "./science-math-engine.js";
import { createReasoningCognitiveEngine } from "./reasoning-engine.js";
import { createKnowledgeSynthesisCognitiveEngine } from "./knowledge-synthesis-engine.js";
import { analyzeArchitectureQuality } from "./architecture-analyzer.js";
import { evaluateCodeQuality } from "./code-quality-analyzer.js";
import { runEngineeringSpecialistPanel } from "./engineering-specialists.js";
import { buildRepositoryDependencyGraph, type SourceInputFile } from "./improvement-intelligence.js";
import { scaffoldSoftwareProject, type ProjectTemplateKind } from "./project-scaffolder.js";
import { createCreationWithVersion } from "../db/creations.js";
import { saveCreationArtifactD1 } from "../db/creation-artifacts.js";
import { buildProjectSourceArchive } from "../creations/project-source-archive.js";
import { dispatchGeneratedAndroidBuild } from "../creations/github-android-build.js";
import {
  createComposioDiscoveryCognitiveEngine,
  createComposioExecuteCognitiveEngine,
} from "./composio-intelligence.js";

export function createEcosystemCognitiveEngines(
  env: Env,
  options: { fetchImpl?: typeof fetch } = {}
): CognitiveEngine[] {
  const fetchImpl = options.fetchImpl ?? fetch;

  const imageSearchEngine: CognitiveEngine = {
    descriptor: {
      id: "images.public_search",
      version: "1.1.0",
      capabilities: [
        "image_search",
        "openverse",
        "wikimedia",
        "nasa_images",
        "library_of_congress",
        "license_filtering",
      ],
      status: "ready",
    },
    async execute(input) {
      const query = String(input.query ?? "").trim();
      if (!query) throw new Error("Image search query is required.");
      const rawSource = String(input.source ?? "all").toLowerCase();
      const source: ImageSourceFilter =
        rawSource === "openverse" || rawSource === "wikimedia" || rawSource === "nasa" || rawSource === "loc"
          ? rawSource
          : "all";
      const rawLicense = String(input.license ?? "all").toLowerCase();
      const license: ImageLicenseFilter =
        rawLicense === "commercial" || rawLicense === "public_domain" ? rawLicense : "all";
      return searchPublicImages(env.DB, {
        query,
        limit: typeof input.limit === "number" ? input.limit : 6,
        page: typeof input.page === "number" ? input.page : 1,
        source,
        license,
        bypassCache: Boolean(input.bypassCache),
        fetchImpl,
      });
    },
  };

  const memoryRetrieveEngine: CognitiveEngine = {
    descriptor: {
      id: "memory.retrieve",
      version: "1.0.0",
      capabilities: ["persistent_memory", "relevance_ranking", "injection_quarantine"],
      status: "ready",
    },
    async execute(input, context) {
      const query = String(input.query ?? context.goal.objective).trim();
      if (!query) throw new Error("Memory query is required.");
      return retrieveRelevantMemoryContext(env.DB, context.ownerId, query, {
        maxItems: typeof input.maxItems === "number" ? input.maxItems : 5,
        maxChars: typeof input.maxChars === "number" ? input.maxChars : 2400,
      });
    },
  };

  const architectureEngine: CognitiveEngine = {
    descriptor: {
      id: "engineering.architecture",
      version: "1.0.0",
      capabilities: ["dependency_graph", "circular_dependencies", "layer_violations", "duplication", "coupling"],
      status: "ready",
    },
    async execute(input) {
      const files = Array.isArray(input.files) ? (input.files as SourceInputFile[]) : [];
      const graph = buildRepositoryDependencyGraph(files);
      return analyzeArchitectureQuality(graph, files);
    },
  };

  const codeQualityEngine: CognitiveEngine = {
    descriptor: {
      id: "engineering.code_quality",
      version: "1.0.0",
      capabilities: ["empty_patch_guard", "anti_pattern_detection", "unsafe_eval_guard", "secret_scan"],
      status: "ready",
    },
    async execute(input) {
      const changes = Array.isArray(input.changes)
        ? (input.changes as Array<{ path: string; action: "create" | "update" | "delete" | "rename"; content?: string }>)
        : [];
      const originals =
        input.originals && typeof input.originals === "object"
          ? new Map<string, string>(Object.entries(input.originals as Record<string, string>))
          : new Map<string, string>();
      return evaluateCodeQuality(changes, originals);
    },
  };

  const specialistsEngine: CognitiveEngine = {
    descriptor: {
      id: "engineering.specialists",
      version: "1.0.0",
      capabilities: ["15_engineering_specialists", "coordinated_review", "honest_execution_modes"],
      status: "ready",
    },
    async execute(input, context) {
      const goal = String(input.goal ?? context.goal.objective).trim();
      const files = Array.isArray(input.files) ? (input.files as SourceInputFile[]) : [];
      const proposedChanges = Array.isArray(input.changes)
        ? (input.changes as Array<{ path: string; action: "create" | "update" | "delete" | "rename"; content?: string }>)
        : undefined;
      return runEngineeringSpecialistPanel({ env, goal, files, proposedChanges });
    },
  };

  const androidCreationEngine: CognitiveEngine = {
    descriptor: {
      id: "creation.android_build",
      version: "1.0.0",
      capabilities: ["android_compose_source_generation", "owner_scoped_source_archive", "github_actions_build_dispatch"],
      status: "ready",
    },
    async execute(input, context) {
      const name = String(input.name ?? "ACI Android App").trim().slice(0, 80) || "ACI Android App";
      const goal = String(input.goal ?? context.goal.objective).trim().slice(0, 600) || context.goal.objective;
      const project = scaffoldSoftwareProject({
        name,
        goal,
        template: "android_compose",
        version: typeof input.version === "string" ? input.version : undefined,
      });
      const artifact = await buildProjectSourceArchive(project);
      const creationId = crypto.randomUUID();
      const now = Date.now();
      await createCreationWithVersion(env.DB, {
        id: creationId,
        ownerId: context.ownerId,
        title: project.projectName,
        category: "code",
        summary: artifact.previewText,
        checksumSha256: artifact.sha256Hex,
        changeNote: "Generated Android source archive; target build verification is separate.",
        now,
      });
      const savedArtifact = await saveCreationArtifactD1(env.DB, {
        ownerId: context.ownerId,
        creationId,
        versionNumber: 1,
        artifact,
        now,
      });
      const build = await dispatchGeneratedAndroidBuild(env, {
        projectName: project.projectName,
        projectSlug: project.slug,
        creationId,
        archiveBytes: artifact.bytes,
      }, fetchImpl);
      return {
        creation_id: creationId,
        project_name: project.projectName,
        template: project.template,
        source_file_count: project.files.length,
        source_artifact: {
          filename: savedArtifact.filename,
          size_bytes: savedArtifact.size_bytes,
          sha256_hex: savedArtifact.sha256_hex,
          download_url: `/v1/creations/${creationId}/download?version=1`,
        },
        build: {
          status: build.queued ? "queued" : "not_queued",
          workflow_url: build.workflowUrl,
          dispatch_reason: build.reason,
        },
        honest_disclosure: build.queued
          ? "Android source was generated and saved. GitHub Actions accepted the build request; compilation, tests, APK verification and private APK delivery remain pending."
          : "Android source was generated and saved, but the build was not queued: " + build.reason,
      };
    },
  };

  const projectScaffolderEngine: CognitiveEngine = {
    descriptor: {
      id: "creation.project_scaffold",
      version: "1.0.0",
      capabilities: ["android_compose", "web_ts", "cloudflare_worker_api", "cli_library", "release_readiness"],
      status: "ready",
    },
    async execute(input, context) {
      const rawTemplate = String(input.template ?? "cloudflare_worker_api");
      const template: ProjectTemplateKind =
        rawTemplate === "android_compose" || rawTemplate === "web_ts" || rawTemplate === "cli_library"
          ? rawTemplate
          : "cloudflare_worker_api";
      return scaffoldSoftwareProject({
        name: String(input.name ?? "ACI Project"),
        goal: String(input.goal ?? context.goal.objective),
        template,
        version: typeof input.version === "string" ? input.version : undefined,
      });
    },
  };

  return [
    createResearchCognitiveEngine(fetchImpl),
    createKnowledgeSynthesisCognitiveEngine(),
    createReasoningCognitiveEngine(),
    imageSearchEngine,
    createScienceMathCognitiveEngine(),
    createMediaStudioCognitiveEngine(),
    createProductionValidationCognitiveEngine(),
    memoryRetrieveEngine,
    architectureEngine,
    codeQualityEngine,
    specialistsEngine,
    projectScaffolderEngine,
    androidCreationEngine,
    createComposioDiscoveryCognitiveEngine(env),
    createComposioExecuteCognitiveEngine(env, { fetchImpl }),
    ...createImprovementCognitiveEngines(env, { fetchImpl }),
  ];
}

export function listEcosystemEngineDescriptors(env: Env): CognitiveEngineDescriptor[] {
  return createEcosystemCognitiveEngines(env).map((e) => e.descriptor);
}

/**
 * Deterministic goal-to-plan decomposer that routes natural-language objectives
 * across specialist engines inside one unified CognitivePlan.
 */
export type CognitiveObjectiveDomain =
  | "business"
  | "research"
  | "visual"
  | "mathematics"
  | "video"
  | "music"
  | "engineering"
  | "creation";

/**
 * Broad, deterministic first-pass domain detection. This is deliberately
 * multi-label: a goal can require research + engineering + creation rather
 * than being forced into one narrow task category. Specialist execution still
 * validates its own inputs and permissions.
 */
const OBJECTIVE_DOMAIN_SIGNALS: Record<CognitiveObjectiveDomain, RegExp> = {
  business: /\b(?:self[- ]employment|freelanc(?:e|ing|er)|earn(?:ing)? income|make money|business opportunity|side hustle|client work|microtask|gig work|sell services|monetiz(?:e|ation)|customers?|marketplace)\b/i,
  research: /\b(?:research|study|investigate|evidence|compare|statistics|gdp|population|pubmed|arxiv|latest|history|explain|learn|what is|who is|sources?|literature review)\b/i,
  visual: /\b(?:image|images|photo|photos|photograph|photographs|picture|pictures|illustration|artwork|visual|diagram|logo|thumbnail|wallpaper|draw|painting)\b/i,
  mathematics: /\b(?:calculate|compute|equation|integral|derivative|algebra|geometry|statistics|resonance|vibration|spectrum|dft|fft|convert|\d+(?:\.\d+)?\s*hz)\b/i,
  video: /\b(?:video|film|storyboard|scene breakdown|shot list|animation|motion graphics|clip|movie)\b/i,
  music: /\b(?:music|compose|composition|chord progression|melody|harmony|bpm|soundtrack|audio|song|instrument)\b/i,
  engineering: /\b(?:code|coding|program|software|app|android|website|api|backend|database|debug|bug|fix|repair|error|crash|broken|issue|compile|refactor|deploy|repository|function|typescript|kotlin|python|sql)\b/i,
  creation: /\b(?:build|create|develop|launch|prototype|write|draft|design|compose|generate|produce|make)\b/i,
};

export function classifyCognitiveObjectiveDomains(objective: string): CognitiveObjectiveDomain[] {
  const clean = objective.trim();
  if (!clean) return [];
  return (Object.keys(OBJECTIVE_DOMAIN_SIGNALS) as CognitiveObjectiveDomain[])
    .filter((domain) => OBJECTIVE_DOMAIN_SIGNALS[domain].test(clean));
}

export function decomposeGoalIntoCognitivePlan(params: {
  ownerId: string;
  objective: string;
  goalId?: string;
  explicitSteps?: CognitivePlanStep[];
  now?: number;
}): CognitivePlan {
  const nowIso = new Date(params.now ?? Date.now()).toISOString();
  const goalId = params.goalId?.trim() || `cog-eco-${crypto.randomUUID()}`;
  const objective = params.objective.trim().slice(0, 1000);
  if (!objective) throw new Error("Goal objective is required.");

  const steps: CognitivePlanStep[] = [];
  if (params.explicitSteps && params.explicitSteps.length > 0) {
    steps.push(...params.explicitSteps);
  } else {
    // Always retrieve relevant owner memory first for grounding context.
    steps.push({
      id: "memory",
      engineId: "memory.retrieve",
      input: { query: objective, maxItems: 5 },
    });

    const lower = objective.toLowerCase();
    const domains = new Set(classifyCognitiveObjectiveDomains(objective));

    // Every objective receives a structured reasoning pass, not only objectives
    // that happen to match a specialist keyword. Domain-specific engines below
    // add evidence or creation work when their capabilities are relevant.
    steps.push({
      id: "reasoning",
      engineId: "reasoning.structured_analysis",
      input: { operation: "decompose", goal: objective },
      dependsOn: ["memory"],
    });

    // Self-employment goals are first-class cognitive workflows: ground the
    // opportunity, decompose the work, and obtain an engineering feasibility
    // review before any optional product build. These steps are analysis-only;
    // publishing, spending, contracts, and external submissions remain gated.
    const selfEmploymentGoal = domains.has("business");
    if (selfEmploymentGoal) {
      steps.push({
        id: "research",
        engineId: "research.multi_source",
        input: { query: objective, maxItems: 12 },
      });

      steps.push({
        id: "specialists",
        engineId: "engineering.specialists",
        input: { goal: objective },
      });
      if (/\b(?:build|create|develop|launch|prototype|website|app|tool|platform)\b/.test(lower)) {
        steps.push({
          id: "project_scaffold",
          engineId: /\b(?:android|mobile)\b/.test(lower) ? "creation.android_build" : "creation.project_scaffold",
          input: {
            name: objective.slice(0, 72),
            goal: objective,
            template: /\b(?:android|mobile)\b/.test(lower)
              ? "android_compose"
              : /\b(?:website|web app|web platform)\b/.test(lower)
                ? "web_ts"
                : "cloudflare_worker_api",
          },
        });
      }
    }

    if (!selfEmploymentGoal && domains.has("research")) {
      steps.push({
        id: "research",
        engineId: "research.multi_source",
        input: { query: objective, maxItems: 8 },
      });
    }

    if (domains.has("visual")) {
      steps.push({
        id: "images",
        engineId: "images.public_search",
        input: { query: objective, limit: 6 },
      });
    }

    const hzMatch = objective.match(/(\d+(?:\.\d+)?)\s*hz\b/i);
    if (hzMatch) {
      steps.push({
        id: "science_frequency",
        engineId: "science.math_vibration",
        input: {
          operation: "frequency",
          frequency_hz: Number.parseFloat(hzMatch[1]!),
        },
      });
    } else if (domains.has("mathematics")) {
      const exprMatch = objective.match(/(?:calculate|compute)\s+([0-9+\-*/^().\s]+)$/i);
      if (exprMatch?.[1]) {
        steps.push({
          id: "science_calc",
          engineId: "science.math_vibration",
          input: {
            operation: "evaluate",
            expression: exprMatch[1].trim(),
          },
        });
      }
    }

    if (domains.has("video")) {
      steps.push({
        id: "media_video",
        engineId: "media.studio_plan",
        input: {
          mode: "video",
          title: objective.slice(0, 80),
          concept: objective,
          sceneCount: 4,
        },
      });
    } else if (domains.has("music")) {
      steps.push({
        id: "media_music",
        engineId: "media.studio_plan",
        input: {
          mode: "music",
          root: "C",
          scale: /\bmajor\b/.test(lower) ? "major" : "minor",
          bpm: 110,
          bars: 4,
        },
      });
    }

    // Engineering is a first-class domain, not a side effect of self-employment.
    // Route ordinary software goals to the specialist panel and scaffold only
    // when the owner explicitly asks to build/create/develop a software artifact.
    if (!selfEmploymentGoal && domains.has("engineering")) {
      steps.push({
        id: "specialists",
        engineId: "engineering.specialists",
        input: { goal: objective },
        dependsOn: ["reasoning"],
      });
      if (domains.has("creation") && /\b(?:build|create|develop|prototype|launch)\b/.test(lower)) {
        steps.push({
          id: "project_scaffold",
          engineId: /\b(?:android|mobile)\b/.test(lower) ? "creation.android_build" : "creation.project_scaffold",
          input: {
            name: objective.slice(0, 72),
            goal: objective,
            template: /\b(?:android|mobile)\b/.test(lower)
              ? "android_compose"
              : /\b(?:website|web app|web platform)\b/.test(lower)
                ? "web_ts"
                : "cloudflare_worker_api",
          },
          dependsOn: ["specialists"],
        });
      }
    }
  }

  // Make the reasoning pass an explicit prerequisite for every specialist action.
  // This ensures downstream engines receive both retrieved memory and the reasoning
  // checkpoint through dependencyOutputs instead of relying on incidental array order.
  if (steps.some((step) => step.id === "reasoning")) {
    for (const step of steps) {
      if (step.id === "memory" || step.id === "reasoning") continue;
      const dependencies = new Set(step.dependsOn ?? []);
      dependencies.add("reasoning");
      if (step.id === "specialists" && steps.some((candidate) => candidate.id === "research")) {
        dependencies.add("research");
      }
      if (step.id === "project_scaffold" && steps.some((candidate) => candidate.id === "specialists")) {
        dependencies.add("specialists");
      }
      step.dependsOn = [...dependencies];
    }
  }

  return {
    schemaVersion: COGNITIVE_PLAN_SCHEMA_VERSION,
    goal: {
      id: goalId,
      ownerId: params.ownerId,
      objective,
      constraints: [
        "free_first",
        "no_google_drive_dependency",
        "honest_evidence_labeling",
        "owner_approval_for_mutations",
      ],
      createdAt: nowIso,
    },
    steps,
    createdAt: nowIso,
  };
}

export async function executeEcosystemGoal(
  env: Env,
  ownerId: string,
  params: {
    objective: string;
    explicitSteps?: CognitivePlanStep[];
    approvedStepIds?: ReadonlySet<string>;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    maxSteps?: number;
    now?: () => number;
  }
): Promise<{
  plan: CognitivePlan;
  report: CognitiveExecutionReport;
  checkpointsPersisted: number;
}> {
  const plan = decomposeGoalIntoCognitivePlan({
    ownerId,
    objective: params.objective,
    explicitSteps: params.explicitSteps,
    now: params.now ? params.now() : Date.now(),
  });
  const engines = createEcosystemCognitiveEngines(env, {
    fetchImpl: params.fetchImpl,
  });
  const secrets = [
    env.GEMINI_API_KEY,
    env.GITHUB_TOKEN,
    env.ACI_GH_TOKEN,
    env.TOKEN_ENCRYPTION_KEY,
    env.GOOGLE_OAUTH_CLIENT_SECRET,
    env.ACI_BOOTSTRAP_SECRET,
  ].filter((v): v is string => typeof v === "string" && v.trim().length > 0);

  let checkpointsPersisted = 0;
  const report = await executeCognitivePlan(plan, engines, {
    approvedStepIds: params.approvedStepIds,
    signal: params.signal,
    maxSteps: params.maxSteps ?? 12,
    now: params.now,
    onCheckpoint: async (checkpoint) => {
      const last = checkpoint.evidence[checkpoint.evidence.length - 1];
      try {
        await appendAuditEvent(env.DB, {
          ownerId,
          eventType: "cognitive_ecosystem_checkpoint",
          actor: "engine",
          entityType: "cognitive_goal",
          entityId: checkpoint.goalId,
          severity:
            checkpoint.status === "failed"
              ? "error"
              : checkpoint.status === "blocked" || checkpoint.status === "cancelled"
                ? "warning"
                : "info",
          summary: `Cognitive ecosystem checkpoint: ${checkpoint.status} (${checkpoint.completedStepIds.length}/${plan.steps.length} steps).`,
          metadata: {
            goal_id: checkpoint.goalId,
            status: checkpoint.status,
            completed_step_ids: checkpoint.completedStepIds,
            total_steps: plan.steps.length,
            last_step_id: last?.stepId ?? null,
            last_engine_id: last?.engineId ?? null,
            last_step_status: last?.status ?? null,
            error_summary: last?.error ? sanitizeSecretText(last.error, secrets).slice(0, 220) : null,
          },
        });
        checkpointsPersisted += 1;
      } catch {
        // Non-fatal audit logging failure
      }
    },
  });

  return { plan, report, checkpointsPersisted };
}
