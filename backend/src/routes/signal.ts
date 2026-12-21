import { analyzeSignal, SignalAnalysisError } from "../analysis/signal.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";

interface SignalAnalysisBody extends Record<string, unknown> {
  sample_rate_hz?: number;
  samples?: number[];
}

export async function handleAnalyzeSignal(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<SignalAnalysisBody>(ctx.request);
  if (!parsed.ok) {
    return jsonError(400, "INVALID_REQUEST", parsed.error);
  }

  try {
    const result = analyzeSignal({
      sampleRateHz: Number(parsed.data.sample_rate_hz),
      samples: Array.isArray(parsed.data.samples) ? parsed.data.samples : [],
    });
    return jsonOk({ analysis: result });
  } catch (error) {
    if (error instanceof SignalAnalysisError) {
      return jsonError(error.httpStatus, error.code, error.message);
    }
    throw error;
  }
}
