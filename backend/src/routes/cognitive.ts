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
  const rate = await ctx.env.DB.prepare(
    `INSERT INTO aci_cognitive_rate_limits (owner_id, window_started_at, request_count)
     VALUES (?, ?, 1)
     ON CONFLICT(owner_id) DO UPDATE SET
       request_count = CASE WHEN ? - window_started_at >= 60000 THEN 1 ELSE request_count + 1 END,
       window_started_at = CASE WHEN ? - window_started_at >= 60000 ? ELSE window_started_at END
     RETURNING request_count`
  ).bind(auth.owner.ownerId, now, now, now).first<{ request_count: number }>();

  // Wait, let's fix the syntax for window_started_at update properly:
  // window_started_at = CASE WHEN ? - window_started_at >= 60000 THEN ? ELSE window_started_at END
