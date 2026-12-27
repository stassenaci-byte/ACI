import type { RouteContext } from "../http/router.js";
import { jsonError, jsonOk } from "../http/response.js";
import { requireOwnerSession } from "../security/auth.js";

const API_BASE = "https://microworker.app/api/v1";
const READ_ENDPOINTS: Record<string, string> = {
  me: "/me",
  wallet: "/wallet",
  tasks: "/tasks",
  submissions: "/submissions",
  usage: "/usage",
};

export async function handleMicroworkerRead(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const apiKey = ctx.env.MICROWORKER_API_KEY?.trim();
  if (!apiKey) return jsonError(503, "MICROWORKER_NOT_CONFIGURED", "Set the MICROWORKER_API_KEY Worker secret.");

  const resource = ctx.params.resource ?? "";
  const endpoint = READ_ENDPOINTS[resource];
  if (!endpoint) return jsonError(404, "MICROWORKER_ENDPOINT_NOT_ALLOWED", "This read endpoint is not enabled.");

  const target = new URL(API_BASE + endpoint);
  // Only forward harmless pagination/filter parameters; never accept arbitrary paths or headers.
  if (resource === "tasks" || resource === "submissions" || resource === "usage") {
    for (const key of ["limit", "cursor", "status", "from", "to", "day"]) {
      const value = ctx.url.searchParams.get(key);
      if (value) target.searchParams.set(key, value.slice(0, 120));
    }
  }

  let upstream: Response;
  try {
    upstream = await ctx.fetchImpl(target.toString(), {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    });
  } catch {
    return jsonError(502, "MICROWORKER_UNREACHABLE", "Could not reach Microworker API.");
  }

  const raw = await upstream.text();
  let data: unknown;
  try { data = raw ? JSON.parse(raw) : {}; } catch {
    return jsonError(502, "MICROWORKER_INVALID_RESPONSE", "Microworker returned a non-JSON response.");
  }
  if (!upstream.ok) {
    const body = data as { error?: string; message?: string; request_id?: string };
    return jsonError(upstream.status, body.error ?? "MICROWORKER_API_ERROR",
      body.message ?? "Microworker rejected the request.");
  }
  return jsonOk({ provider: "microworker.app", resource, data });
}
