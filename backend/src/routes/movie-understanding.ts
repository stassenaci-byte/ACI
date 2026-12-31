import { understandMovie, type MovieUnderstandingInput } from "../ai/movie-understanding.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";

/**
 * Accepts timestamped frame/audio observations from a trusted local or remote
 * analyser and returns the unified movie report. Raw video bytes are never
 * persisted by this endpoint.
 */
export async function handleUnderstandMovie(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const parsed = await readJsonBody<MovieUnderstandingInput>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);
  try {
    return jsonOk(understandMovie(parsed.data));
  } catch (error) {
    return jsonError(400, "MOVIE_UNDERSTANDING_ERROR", error instanceof Error ? error.message : "Unable to analyse movie observations.");
  }
}
