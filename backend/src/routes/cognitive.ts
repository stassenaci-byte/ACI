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
  
  const currentCount = rate?.request_count ?? 1;
  const remaining = Math.max(0, 30 - currentCount);
  const resetTime = String(Math.ceil((now + 60_000) / 1000));

  if (currentCount > 30) {
    return jsonError(
      429,
      "RATE_LIMIT_EXCEEDED",
      "Too many cognitive requests. Please try again shortly.",
      {
        "Retry-After": "60",
        "X-RateLimit-Limit": "30",
        "X-RateLimit-Remaining": "0",
        "X-RateLimit-Reset": resetTime
      }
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
        return jsonError(400, "INVALID_STEP_FIELDS", "Each step must have string id and action fields.");
      }
    }
  }

  const approvedStepIds = parsed.data.approved_step_ids;
  if (approvedStepIds !== undefined && (!Array.isArray(approvedStepIds) || !approvedStepIds.every(id => typeof id === "string"))) {
    return jsonError(400, "INVALID_APPROVED_STEP_IDS", "approved_step_ids must be an array of strings.");
  }

  const result = await executeEcosystemGoal({
    env: ctx.env,
    ownerId: auth.owner.ownerId,
    objective,
    steps: rawSteps,
    approvedStepIds,
  });

  const res = jsonOk(result);
  res.headers.set("X-RateLimit-Limit", "30");
  res.headers.set("X-RateLimit-Remaining", String(remaining));
  res.headers.set("X-RateLimit-Reset", resetTime);
  return res;
}
