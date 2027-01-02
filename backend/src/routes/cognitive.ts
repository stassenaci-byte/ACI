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
    if (typeof s.id !== "string" || s.id.trim().length === 0) {
      return jsonError(400, "INVALID_STEP_ID", "Each step must have a non-empty string id.");
    }
    if (typeof s.tool !== "string" || s.tool.trim().length === 0) {
      return jsonError(400, "INVALID_STEP_TOOL", "Each step must have a non-empty string tool.");
    }
    if (s.parameters !== undefined && (typeof s.parameters !== "object" || s.parameters === null || Array.isArray(s.parameters))) {
      return jsonError(400, "INVALID_STEP_PARAMETERS", "Step parameters must be a valid object if provided.");
    }
    validatedSteps.push({
      id: String(s.id),
      tool: String(s.tool),
      parameters: (s.parameters as Record<string, unknown>) ?? {},
    });
  }

  let approvedStepIds: string[] | undefined;
  if (parsed.data.approved_step_ids !== undefined) {
    if (!Array.isArray(parsed.data.approved_step_ids)) {
      return jsonError(400, "INVALID_APPROVED_STEP_IDS", "approved_step_ids must be an array of strings.");
    }
    approvedStepIds = [];
    for (const id of parsed.data.approved_step_ids) {
      if (typeof id !== "string") {
        return jsonError(400, "INVALID_APPROVED_STEP_ID", "Each approved step ID must be a string.");
      }
      approvedStepIds.push(id);
    }
  }

  const result = await executeEcosystemGoal(ctx.env, auth.owner.ownerId, {
    objective,
    steps: validatedSteps,
    approved_step_ids: approvedStepIds,
  });

  return jsonOk(result);
}
