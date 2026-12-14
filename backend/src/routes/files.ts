import { listFilesForOwner } from "../db/files.js";
import { jsonNotImplemented, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { requireOwnerSession } from "../security/auth.js";

export async function handleListFiles(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const items = await listFilesForOwner(ctx.env.DB, auth.owner.ownerId);
  return jsonOk({ items });
}

export async function handlePresignUpload(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  return jsonNotImplemented(
    "files.presign",
    "Direct R2 presigned upload signing (SigV4) is not yet implemented on this Worker foundation."
  );
}
