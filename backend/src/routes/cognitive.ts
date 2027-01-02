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
    objective?: unknown;
    steps?: unknown;
    approved_step_ids?: unknown;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  if (typeof parsed.data.objective !== "string" || parsed.data.objective.trim().length === 0) {
    return jsonError(400, "INVALID_OBJECTIVE", "objective must be a non-empty string.");
  }
  const rawObjective = String(parsed.data.objective);
  const objective = rawObjective.replace(/[\x00-\x1F\x7F]/g, "").normalize("NFC").trim();
  if (objective.length < 2 || objective.length > 1000) {
    return jsonError(400, "INVALID_OBJECTIVE", "objective must be between 2 and 1000 characters.");
  }

  const rawSteps = parsed.data.steps;
  if (rawSteps === undefined || !Array.isArray(rawSteps) || rawSteps.length > 50) {
    return jsonError(400, "INVALID_STEPS", "steps must be a valid array with at most 50 items.");
  }
  const validatedSteps: CognitivePlanStep[] = [];
  for (const step of rawSteps) {
    if (!step || typeof step !== "object") {
      return jsonError(400, "INVALID_STEP_STRUCTURE", "Each step must be a valid object.");
    }
    const s = step as Record<string, unknown>;
    if (typeof s.id !== "string" || typeof s.action !== "string") {
      return jsonError(400, "INVALID_STEP_FIELDS", "Each step must have string id and action fields.");
    }
    validatedSteps.push({
      id: s.id,
      action: s.action,
      params: (s.params && typeof s.params === "object") ? (s.params as Record<string, unknown>) : undefined,
      description: typeof s.description === "string" ? s.description : undefined,
    });
  }

  const rawApprovedIds = parsed.data.approved_step_ids;
  let approvedStepIds: Set<string> | undefined = undefined;
  if (rawApprovedIds !== undefined) {
    if (!Array.isArray(rawApprovedIds)) {
      return jsonError(400, "INVALID_APPROVED_IDS", "approved_step_ids must be an array.");
    }
    approvedStepIds = new Set<string>();
    for (const id of rawApprovedIds) {
      if (typeof id !== "string") {
        return jsonError(400, "INVALID_APPROVED_IDS", "All approved step IDs must be strings.");
      }
      approvedStepIds.add(id);
    }
  }

  const result = await executeEcosystemGoal(ctx.env, {
    objective,
    explicitSteps: validatedSteps,
    approvedStepIds,
  });

  return jsonOk(result);
}
