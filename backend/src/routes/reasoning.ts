import {
  runReasoningOperation,
  type ReasoningOperation,
} from "../ai/reasoning-engine.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";

const VALID_OPS = new Set<ReasoningOperation>([
  "decompose",
  "fallacies",
  "bayes",
  "decision_matrix",
  "fermi",
  "premortem",
]);

export async function handleReasoningAnalyze(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<Record<string, unknown>>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const op = String(parsed.data.operation ?? "").trim().toLowerCase() as ReasoningOperation;
  if (!VALID_OPS.has(op)) {
    return jsonError(
      400,
      "INVALID_OPERATION",
      "operation must be one of: decompose, fallacies, bayes, decision_matrix, fermi, premortem."
    );
  }

  try {
    const result = runReasoningOperation(op, parsed.data);
    return jsonOk(result);
  } catch (err) {
    return jsonError(
      400,
      "REASONING_ERROR",
      err instanceof Error ? err.message : "Reasoning analysis failed."
    );
  }
}
