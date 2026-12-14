import { jsonNotImplemented } from "../http/response.js";
import { requireOwnerSession } from "../security/auth.js";
export async function handleChatTurn(ctx) {
    const auth = await requireOwnerSession(ctx.request, ctx.env);
    if (!auth.ok)
        return auth.response;
    return jsonNotImplemented("chat.turns", "Cognitive inference runtime is not yet connected. ACI never returns simulated AI responses.");
}
//# sourceMappingURL=chat.js.map