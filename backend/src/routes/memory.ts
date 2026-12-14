import { getMemorySummaryForOwner } from "../db/knowledge.js";
import { jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { requireOwnerSession } from "../security/auth.js";

export async function handleMemorySummary(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const summary = await getMemorySummaryForOwner(ctx.env.DB, auth.owner.ownerId);
  return jsonOk(summary);
}
