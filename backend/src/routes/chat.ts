import { jsonNotImplemented } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { requireOwnerSession } from "../security/auth.js";

export async function handleChatTurn(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  return jsonNotImplemented(
    "chat.turns",
    "Cognitive inference runtime is not yet connected. ACI never returns simulated AI responses."
  );
}
