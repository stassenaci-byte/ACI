import { listCapabilities } from "../ai/capabilities.js";
import { buildImprovementPlan } from "../ai/improvement-engine.js";
import { jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { requireOwnerSession } from "../security/auth.js";

export async function handleGetImprovementPlan(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  return jsonOk(buildImprovementPlan(listCapabilities()));
}
