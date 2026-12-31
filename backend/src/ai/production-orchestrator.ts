import {
  executeCognitivePlan,
  type CognitiveEngine,
  type CognitiveExecutionOptions,
  type CognitiveExecutionReport,
  type CognitivePlan,
} from "./cognitive-core.js";
import {
  validateProductionProject,
  type ProductionProject,
  type ProductionTask,
} from "./production-contract.js";

export interface ProductionRunOptions extends Omit<CognitiveExecutionOptions, "onCheckpoint"> {
  ownerId: string;
  persistCheckpoint?: (project: ProductionProject, report: CognitiveExecutionReport) => Promise<void> | void;
}

export interface ProductionRunResult {
  project: ProductionProject;
  execution: CognitiveExecutionReport;
  validation: ReturnType<typeof validateProductionProject>;
}

/**
 * Converts a validated studio task graph into the shared Cognitive Core plan.
 * Task execution is delegated to the same bounded, dependency-aware scheduler
 * used by other ACI cognitive workflows.
 */
export function buildProductionCognitivePlan(
  project: ProductionProject,
  ownerId: string,
): CognitivePlan {
  if (!ownerId.trim()) throw new Error("Production task execution requires an authenticated owner id.");
  const validation = validateProductionProject(project);
  if (!validation.valid) {
    throw new Error(`Production project is invalid: ${validation.issues.filter((item) => item.severity === "error").map((item) => item.code).join(", ")}`);
  }
  const runnable = project.tasks.filter((task) =>
    task.status !== "completed" && task.status !== "cancelled",
  );
  const runnableIds = new Set(runnable.map((task) => task.id));
  const steps = runnable.map((task) => ({
    id: task.id,
    engineId: task.engine_id,
    input: {
      project_id: project.id,
      project_title: project.title,
      studio: project.studio,
      task_id: task.id,
      checkpoint: task.checkpoint ?? null,
      attempt: task.attempt,
      idempotency_key: task.idempotency_key,
      task_input: task.input ?? {},
      scenes: project.scenes,
      shots: project.shots,
      assets: project.assets,
      quality_checks: project.quality_checks,
    },
    dependsOn: task.depends_on.filter((dependency) => runnableIds.has(dependency)),
    requiresOwnerApproval: task.requires_owner_approval === true,
  }));
  return {
    schemaVersion: 1,
    goal: {
      id: project.id,
      ownerId,
      objective: `Produce ${project.studio} project: ${project.title}`,
      constraints: [
        "Use only configured and available engines.",
        "Respect per-task idempotency keys and checkpoints.",
        "Do not bypass owner approval or asset-consent requirements.",
        "Do not claim a render exists unless an engine returns verified output evidence.",
      ],
      createdAt: project.created_at,
    },
    steps,
    createdAt: project.updated_at,
  };
}

function applyExecution(
  project: ProductionProject,
  report: CognitiveExecutionReport,
): ProductionProject {
  const evidenceById = new Map(report.evidence.map((entry) => [entry.stepId, entry]));
  const tasks: ProductionTask[] = project.tasks.map((task) => {
    const evidence = evidenceById.get(task.id);
    if (!evidence) return task;
    const status = evidence.status === "completed" ? "completed"
      : evidence.status === "failed" ? "failed"
      : evidence.status === "blocked" ? "blocked"
      : "cancelled";
    return {
      ...task,
      status,
      attempt: evidence.status === "failed" ? Math.min(task.max_attempts, task.attempt + 1) : task.attempt,
      checkpoint: evidence.status === "completed"
        ? JSON.stringify({ completed_at: evidence.completedAt, engine_version: evidence.engineVersion })
        : task.checkpoint,
    };
  });
  const now = new Date().toISOString();
  return { ...project, tasks, updated_at: now };
}

/**
 * Runs the project's pending graph. Each scheduler checkpoint is persisted
 * through the caller's durable store; this module itself makes no storage claim.
 */
export async function runProductionTasks(
  project: ProductionProject,
  engines: readonly CognitiveEngine[],
  options: ProductionRunOptions,
): Promise<ProductionRunResult> {
  const plan = buildProductionCognitivePlan(project, options.ownerId);
  const validation = validateProductionProject(project);
  if (plan.steps.length === 0) {
    return {
      project,
      execution: {
        goalId: project.id,
        status: "completed",
        completedStepIds: [],
        evidence: [],
        outputs: {},
      },
      validation,
    };
  }

  let latestProject = project;
  const { persistCheckpoint, ...executionOptions } = options;
  const execution = await executeCognitivePlan(plan, engines, {
    ...executionOptions,
    onCheckpoint: async (report) => {
      latestProject = applyExecution(project, report);
      await persistCheckpoint?.(latestProject, report);
    },
  });
  latestProject = applyExecution(project, execution);
  await persistCheckpoint?.(latestProject, execution);
  return { project: latestProject, execution, validation };
}
