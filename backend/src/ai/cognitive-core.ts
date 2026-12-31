/**
 * ACI Cognitive Core — versioned engine contracts and bounded plan execution.
 *
 * This module coordinates existing and future specialist engines. It deliberately
 * does not grant permissions: each engine remains responsible for enforcing its
 * own authorization and resource policy.
 */
export const COGNITIVE_PLAN_SCHEMA_VERSION = 1 as const;
export const MAX_COGNITIVE_PLAN_STEPS = 20;

export interface CognitiveGoal {
  id: string;
  ownerId: string;
  objective: string;
  constraints: string[];
  createdAt: string;
}

export interface CognitiveEngineDescriptor {
  id: string;
  version: string;
  capabilities: string[];
  status: "ready" | "disabled" | "experimental";
}

export interface CognitivePlanStep {
  id: string;
  engineId: string;
  input: Record<string, unknown>;
  dependsOn?: string[];
  requiresOwnerApproval?: boolean;
  /** Stable caller-provided key for safe retries across scheduler invocations. */
  idempotencyKey?: string;
}

export interface CognitivePlan {
  schemaVersion: typeof COGNITIVE_PLAN_SCHEMA_VERSION;
  goal: CognitiveGoal;
  steps: CognitivePlanStep[];
  createdAt: string;
}

export interface CognitiveEngineContext {
  ownerId: string;
  goal: CognitiveGoal;
  step: CognitivePlanStep;
  dependencyOutputs: Readonly<Record<string, unknown>>;
  signal?: AbortSignal;
  idempotencyKey: string;
}

export interface CognitiveEngine<TOutput = unknown> {
  descriptor: CognitiveEngineDescriptor;
  execute(
    input: Readonly<Record<string, unknown>>,
    context: CognitiveEngineContext
  ): Promise<TOutput>;
}

export interface CognitiveStepEvidence {
  stepId: string;
  engineId: string;
  engineVersion: string;
  status: "completed" | "failed" | "blocked" | "cancelled";
  startedAt: string;
  completedAt: string;
  output?: unknown;
  error?: string;
}

export interface CognitiveExecutionReport {
  goalId: string;
  status: "running" | "completed" | "failed" | "blocked" | "cancelled";
  completedStepIds: string[];
  evidence: CognitiveStepEvidence[];
  outputs: Record<string, unknown>;
}

export interface CognitiveExecutionOptions {
  approvedStepIds?: ReadonlySet<string>;
  signal?: AbortSignal;
  maxSteps?: number;
  /** Maximum independent ready steps to execute concurrently (bounded to 8). */
  maxConcurrency?: number;
  now?: () => number;
  onCheckpoint?: (report: CognitiveExecutionReport) => Promise<void> | void;
}

export class CognitiveCoreError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_PLAN"
      | "ENGINE_UNAVAILABLE"
      | "STEP_FAILED"
      | "STEP_LIMIT_EXCEEDED"
  ) {
    super(message);
    this.name = "CognitiveCoreError";
  }
}

function validatePlan(plan: CognitivePlan): void {
  if (plan.schemaVersion !== COGNITIVE_PLAN_SCHEMA_VERSION ||
      !plan.goal.id.trim() || !plan.goal.ownerId.trim() ||
      !plan.goal.objective.trim() || !Array.isArray(plan.steps) ||
      plan.steps.length === 0 || plan.steps.length > MAX_COGNITIVE_PLAN_STEPS) {
    throw new CognitiveCoreError("Plan schema, goal or step count is invalid.", "INVALID_PLAN");
  }
  const ids = new Set<string>();
  for (const step of plan.steps) {
    if (!step.id.trim() || !step.engineId.trim() || ids.has(step.id) ||
        !step.input || typeof step.input !== "object" || Array.isArray(step.input) ||
        (step.idempotencyKey !== undefined &&
          (typeof step.idempotencyKey !== "string" || !step.idempotencyKey.trim() || step.idempotencyKey.length > 160))) {
      throw new CognitiveCoreError("Plan contains an invalid or duplicate step.", "INVALID_PLAN");
    }
    ids.add(step.id);
  }
  for (const step of plan.steps) {
    for (const dependency of step.dependsOn ?? []) {
      if (dependency === step.id || !ids.has(dependency)) {
        throw new CognitiveCoreError(`Step "${step.id}" has an invalid dependency.`, "INVALID_PLAN");
      }
    }
  }
  // Reject cycles before any engine is invoked.
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const byId = new Map(plan.steps.map((step) => [step.id, step]));
  const visit = (id: string): void => {
    if (visiting.has(id)) throw new CognitiveCoreError("Plan contains a dependency cycle.", "INVALID_PLAN");
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of byId.get(id)?.dependsOn ?? []) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of ids) visit(id);
}

function snapshot(
  goalId: string,
  status: CognitiveExecutionReport["status"],
  evidence: CognitiveStepEvidence[],
  outputs: Record<string, unknown>
): CognitiveExecutionReport {
  return {
    goalId,
    status,
    completedStepIds: evidence.filter((item) => item.status === "completed").map((item) => item.stepId),
    evidence: [...evidence],
    outputs: { ...outputs },
  };
}

/**
 * Executes a dependency-aware plan in bounded parallel waves. Independent steps
 * can run together; dependent steps wait for a completed checkpoint. The scheduler
 * never exceeds maxConcurrency and still enforces approval and engine readiness
 * before any side-effecting engine is invoked.
 */
export async function executeCognitivePlan(
  plan: CognitivePlan,
  engines: readonly CognitiveEngine[],
  options: CognitiveExecutionOptions = {}
): Promise<CognitiveExecutionReport> {
  validatePlan(plan);
  const maxSteps = Math.max(1, Math.min(MAX_COGNITIVE_PLAN_STEPS, options.maxSteps ?? MAX_COGNITIVE_PLAN_STEPS));
  if (plan.steps.length > maxSteps) {
    throw new CognitiveCoreError("Plan exceeds the configured execution step limit.", "STEP_LIMIT_EXCEEDED");
  }
  const maxConcurrency = Math.max(1, Math.min(8, Math.floor(options.maxConcurrency ?? 3)));
  const engineMap = new Map(engines.map((engine) => [engine.descriptor.id, engine]));
  const outputs: Record<string, unknown> = {};
  const evidence: CognitiveStepEvidence[] = [];
  const completed = new Set<string>();
  const pending = [...plan.steps];
  const now = options.now ?? Date.now;

  while (pending.length > 0) {
    if (options.signal?.aborted) {
      const report = snapshot(plan.goal.id, "cancelled", evidence, outputs);
      await options.onCheckpoint?.(report);
      return report;
    }

    const ready = pending.filter((step) =>
      (step.dependsOn ?? []).every((dependency) => completed.has(dependency))
    ).slice(0, maxConcurrency);
    if (ready.length === 0) {
      throw new CognitiveCoreError("Plan cannot make progress; dependencies are unresolved.", "INVALID_PLAN");
    }

    // Preflight the whole wave before starting any work so a blocked sibling cannot
    // leave another sibling's side effect running unexpectedly.
    for (const step of ready) {
      const engine = engineMap.get(step.engineId);
      const stamp = new Date(now()).toISOString();
      const reason = !engine || engine.descriptor.status !== "ready"
        ? "Required engine is unavailable or not ready."
        : step.requiresOwnerApproval && !options.approvedStepIds?.has(step.id)
          ? "Explicit owner approval is required before this step."
          : null;
      if (reason) {
        evidence.push({
          stepId: step.id, engineId: step.engineId, engineVersion: engine?.descriptor.version ?? "unknown",
          status: "blocked", startedAt: stamp, completedAt: stamp, error: reason,
        });
        const report = snapshot(plan.goal.id, "blocked", evidence, outputs);
        await options.onCheckpoint?.(report);
        return report;
      }
    }

    for (const step of ready) pending.splice(pending.indexOf(step), 1);
    const wave = await Promise.all(ready.map(async (step) => {
      const engine = engineMap.get(step.engineId)!;
      const startedAt = new Date(now()).toISOString();
      try {
        const output = await engine.execute(step.input, {
          ownerId: plan.goal.ownerId,
          goal: plan.goal,
          step,
          dependencyOutputs: { ...outputs },
          signal: options.signal,
          idempotencyKey: step.idempotencyKey ?? `${plan.goal.id}:${step.id}`,
        });
        return {
          step, output,
          item: {
            stepId: step.id, engineId: step.engineId, engineVersion: engine.descriptor.version,
            status: options.signal?.aborted ? "cancelled" as const : "completed" as const,
            startedAt, completedAt: new Date(now()).toISOString(),
            ...(options.signal?.aborted ? {} : { output }),
          } satisfies CognitiveStepEvidence,
        };
      } catch (error) {
        return {
          step,
          item: {
            stepId: step.id, engineId: step.engineId, engineVersion: engine.descriptor.version,
            status: "failed" as const, startedAt, completedAt: new Date(now()).toISOString(),
            error: error instanceof Error ? error.message.slice(0, 500) : "Engine execution failed.",
          } satisfies CognitiveStepEvidence,
        };
      }
    }));

    let failed = false;
    for (const result of wave) {
      evidence.push(result.item);
      if (result.item.status === "completed") {
        outputs[result.step.id] = result.output;
        completed.add(result.step.id);
      } else if (result.item.status === "failed") {
        failed = true;
      }
    }

    if (options.signal?.aborted) {
      const report = snapshot(plan.goal.id, "cancelled", evidence, outputs);
      await options.onCheckpoint?.(report);
      return report;
    }
    if (failed) {
      const report = snapshot(plan.goal.id, "failed", evidence, outputs);
      await options.onCheckpoint?.(report);
      throw new CognitiveCoreError("One or more parallel engine steps failed.", "STEP_FAILED");
    }
    await options.onCheckpoint?.(snapshot(plan.goal.id, "running", evidence, outputs));
  }

  const completedReport = snapshot(plan.goal.id, "completed", evidence, outputs);
  await options.onCheckpoint?.(completedReport);
  return completedReport;
}
