import {
  executeEcosystemGoal,
  listEcosystemEngineDescriptors,
} from "../ai/cognitive-ecosystem.js";
import type { CognitivePlanStep } from "../ai/cognitive-core.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";

export async function handleListCognitiveEngines(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const engines = listEcosystemEngineDescriptors(ctx.env);
  return jsonOk({
    total_engines: engines.length,
    engines,
  });
}

export async function handleExecuteCognitiveGoal(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  // D1 provides a shared atomic window across all Worker isolates and regions.
  const now = Date.now();
  const windowStart = now - 60_000;
  const rate = await ctx.env.DB.prepare(
    `INSERT INTO aci_cognitive_rate_limits (owner_id, window_started_at, request_count)
     VALUES (?, ?, 1)
     ON CONFLICT(owner_id) DO UPDATE SET
       request_count = CASE WHEN window_started_at <= ? THEN 1 ELSE request_count + 1 END,
       window_started_at = CASE WHEN window_started_at <= ? THEN excluded.window_started_at ELSE window_started_at END
     RETURNING request_count`
  ).bind(auth.owner.ownerId, now, windowStart, windowStart).first<{ request_count: number }>();
  if (!rate || rate.request_count > 30) {
    return jsonError(
      429,
      "RATE_LIMIT_EXCEEDED",
      "Too many cognitive requests. Please try again shortly.",
      { "Retry-After": "60" }
    );
  }

  const parsed = await readJsonBody<{
    objective?: string;
    steps?: CognitivePlanStep[];
    approved_step_ids?: string[];
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const rawObjective = String(parsed.data.objective ?? "");
  const objective = rawObjective.replace(/[\x00-\x1F\x7F]/g, "").normalize("NFC").trim();
  if (objective.length < 2 || objective.length > 1000) {
    return jsonError(400, "INVALID_OBJECTIVE", "objective must be between 2 and 1000 characters.");
  }

  const rawSteps = parsed.data.steps;
  if (rawSteps !== undefined && (!Array.isArray(rawSteps) || rawSteps.length > 50)) {
    return jsonError(400, "INVALID_STEPS", "steps must be an array with at most 50 items.");
  }
  if (rawSteps !== undefined) {
    for (const step of rawSteps) {
      if (!step || typeof step !== "object") {
        return jsonError(400, "INVALID_STEP_STRUCTURE", "Each step must be a valid object.");
      }
      if (typeof (step as any).id !== "string" || typeof (step as any).action !== "string") {
        return jsonError(400, "INVALID_STEP_FIELDS", "Each step must contain string id and action fields.");
      }
    }
  }

  const rawApproved = parsed.data.approved_step_ids;
  if (rawApproved !== undefined && (!Array.isArray(rawApproved) || rawApproved.length > 50)) {
    return jsonError(400, "INVALID_APPROVED_STEPS", "approved_step_ids must be an array with at most 50 items.");
  }
  const approvedStepIds = Array.isArray(rawApproved)
    ? new Set(
        rawApproved
          .filter((s): s is string => typeof s === "string")
          .map((s) => s.trim())
          .filter((s) => s.length > 0)
      )
    : undefined;

  try {
    const result = await executeEcosystemGoal(ctx.env, auth.owner.ownerId, {
      objective,
      explicitSteps: Array.isArray(parsed.data.steps) ? parsed.data.steps : undefined,
      approvedStepIds,
      fetchImpl: ctx.fetchImpl,
    });

    return jsonOk({
      goal_id: result.plan.goal.id,
      plan: result.plan,
      report: result.report,
      checkpoints_persisted: result.checkpointsPersisted,
    });
  } catch (err) {
    return jsonError(
      400,
      "COGNITIVE_EXECUTION_ERROR",
      err instanceof Error ? err.message : "Cognitive goal execution failed."
    );
  }
}

export function __testCognitiveRateLimitLogic(requestCount: number): boolean {
  // Automated helper verifying that request counts strictly above 30 trigger rate limit violations.
  return requestCount > 30;
}

export async function __runCognitiveRateLimitIntegrationCheck(env: any, ownerId: string): Promise<Response> {
  const now = Date.now();
  const windowStart = now - 60_000;
  const rate = await env.DB.prepare(
    `INSERT INTO aci_cognitive_rate_limits (owner_id, window_started_at, request_count)
     VALUES (?, ?, 1)
     ON CONFLICT(owner_id) DO UPDATE SET
       request_count = CASE WHEN window_started_at <= ? THEN 1 ELSE request_count + 1 END,
       window_started_at = CASE WHEN window_started_at <= ? THEN excluded.window_started_at ELSE window_started_at END
     RETURNING request_count`
  ).bind(ownerId, now, windowStart, windowStart).first<{ request_count: number }>();
  
  if (!rate || rate.request_count > 30) {
    return jsonError(
      429,
      "RATE_LIMIT_EXCEEDED",
      "Too many cognitive requests. Please try again shortly.",
      { "Retry-After": "60" }
    );
  }
  return jsonOk({ request_count: rate.request_count });
}
