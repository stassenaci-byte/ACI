import { listCapabilities } from "../ai/capabilities.js";
import { jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { requireOwnerSession } from "../security/auth.js";

export async function handleListCapabilities(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const capabilities = listCapabilities();
  return jsonOk({
    capabilities,
    summary: {
      total: capabilities.length,
      implemented: capabilities.filter((item) => item.status === "implemented").length,
      planned: capabilities.filter((item) => item.status === "planned").length,
      blocked: capabilities.filter((item) => item.status === "blocked").length,
      degraded: capabilities.filter((item) => item.status === "degraded").length,
    },
    status_note: "A capability is not considered live merely because it appears in this catalogue. Status reflects the current repository implementation boundary.",
  });
}
