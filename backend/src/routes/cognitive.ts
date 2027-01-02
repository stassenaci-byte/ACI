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
  let rate: { request_count: number; window_started_at: number } | null = null;

  try {
    rate = await ctx.env.DB.prepare(
      `INSERT INTO aci_cognitive_rate_limits (owner_id, window_started_at, request_count)
       VALUES (?, ?, 1)
       ON CONFLICT(owner_id) DO UPDATE SET
         request_count = CASE WHEN window_started_at <= ? THEN 1 ELSE request_count + 1 END,
         window_started_at = CASE WHEN window_started_at <= ? THEN excluded.window_started_at ELSE window_started_at END
       RETURNING request_count, window_started_at`
    ).bind(auth.owner.ownerId, now, windowStart, windowStart).first<{ request_count: number; window_started_at: number }>();
  } catch (dbErr) {
    console.error("Cognitive rate limit DB error:", dbErr);
  }
  
  const currentCount = rate?.request_count ?? 1;
  const windowStarted = rate?.window_started_at ?? now;
  const resetTimeSeconds = Math.max(1, Math.ceil((windowStarted + 60_000 - now) / 1000));
  const remaining = Math.max(0, 30 - currentCount);

  if (currentCount > 30) {
    return jsonError(
      429,
      "RATE_LIMIT_EXCEEDED",
      "Too many cognitive requests. Please try again shortly.",
      {
        "Retry-After": String(resetTimeSeconds),
        "X-RateLimit-Limit": "30",
        "X-RateLimit-Remaining": "0",
        "X-RateLimit-Reset": String(resetTimeSeconds),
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
  if (rawSteps && (!Array.isArray(rawSteps) || rawSteps.length > 20)) {
    return jsonError(400, "INVALID_STEPS", "steps must be an array of at most 20 items.");
  }

  const steps = (rawSteps ?? []).map((s) => ({
    id: String(s?.id ?? ""),
    description: String(s?.description ?? ""),
    engine: String(s?.engine ?? ""),
    payload: typeof s?.payload === "object" && s?.payload !== null ? s.payload : {},
  }));

  const approvedStepIds = Array.isArray(parsed.data.approved_step_ids)
    ? parsed.data.approved_step_ids.map(String)
    : undefined;

  const result = await executeEcosystemGoal(ctx.env, {
    ownerId: auth.owner.ownerId,
    objective,
    steps,
    approvedStepIds,
  });

  if (!result.ok) {
    return jsonError(400, "COGNITIVE_EXECUTION_FAILED", result.error, undefined);
  }

  return jsonOk(result.data, {
    headers: {
      "X-RateLimit-Limit": "30",
      "X-RateLimit-Remaining": String(remaining),
      "X-RateLimit-Reset": String(resetTimeSeconds),
    },
  });
}
