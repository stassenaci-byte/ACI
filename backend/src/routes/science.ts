import {
  runScienceMathOperation,
  type ScienceOperation,
} from "../ai/science-math-engine.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";

const VALID_OPS = new Set<ScienceOperation>([
  "evaluate",
  "integrate",
  "frequency",
  "resonance",
  "spectrum",
  "statistics",
  "convert",
  "solve_linear",
  "find_root",
  "minimize",
]);

export async function handleScienceAnalyze(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<Record<string, unknown>>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const op = String(parsed.data.operation ?? "").trim().toLowerCase() as ScienceOperation;
  if (!VALID_OPS.has(op)) {
    return jsonError(
      400,
      "INVALID_OPERATION",
      "operation must be one of: evaluate, integrate, frequency, resonance, spectrum, statistics, convert, solve_linear, find_root, minimize."
    );
  }

  try {
    const result = runScienceMathOperation(op, parsed.data);
    return jsonOk(result);
  } catch (err) {
    return jsonError(
      400,
      "SCIENCE_COMPUTATION_ERROR",
      err instanceof Error ? err.message : "Computation failed."
    );
  }
}
