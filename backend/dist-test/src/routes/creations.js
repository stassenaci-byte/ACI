import { listCreationsForOwner } from "../db/creations.js";
import { jsonOk } from "../http/response.js";
import { requireOwnerSession } from "../security/auth.js";
export async function handleListCreations(ctx) {
    const auth = await requireOwnerSession(ctx.request, ctx.env);
    if (!auth.ok)
        return auth.response;
    const items = await listCreationsForOwner(ctx.env.DB, auth.owner.ownerId);
    return jsonOk({ items });
}
//# sourceMappingURL=creations.js.map