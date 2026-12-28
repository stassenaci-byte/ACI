import type { Env } from "../env.js";
import type { InferenceRequest } from "./provider.js";
import {
  executeCognitivePlan,
  type CognitiveGoal,
  type CognitiveEngine,
} from "./cognitive-core.js";
import {
  executeRoutedInference,
  type RoutedInferenceOptions,
  type RoutedInferenceResult,
} from "./routed-inference.js";

/**
 * Routes a normal chat turn through the Cognitive Core contract.
 * Provider selection/failover remains owned by the existing router; this adapter
 * gives the chat path a versioned goal, engine identity and execution evidence.
 */
export async function executeCognitiveChatTurn(
  env: Env,
  request: InferenceRequest,
  options: RoutedInferenceOptions
): Promise<RoutedInferenceResult> {
  const now = new Date().toISOString();
  const goal: CognitiveGoal = {
    id: crypto.randomUUID(),
    ownerId: options.ownerId,
    objective: options.promptText.slice(0, 2_000),
    constraints: [
      "Respect owner authorization and configured provider budgets.",
      "Use existing provider failover and outage policy.",
      "Do not claim external actions that were not verified.",
    ],
    createdAt: now,
  };
  const routerEngine: CognitiveEngine<
    | { ok: true; result: RoutedInferenceResult }
    | { ok: false; error: unknown }
  > = {
    descriptor: {
      id: "inference.router",
      version: "1.0.0",
      capabilities: ["text-inference", "provider-selection", "provider-failover"],
      status: "ready",
    },
    execute: async (_input, context) => {
      try {
        return {
          ok: true as const,
          result: await executeRoutedInference(env, request, {
            ...options,
            ownerId: context.ownerId,
          }),
        };
      } catch (error) {
        // Preserve provider/Drive/HTTP error identity for existing route error mapping.
        return { ok: false as const, error };
      }
    },
  };
  const report = await executeCognitivePlan({
    schemaVersion: 1,
    goal,
    createdAt: now,
    steps: [{
      id: "inference",
      engineId: routerEngine.descriptor.id,
      input: { promptLength: options.promptText.length },
    }],
  }, [routerEngine], { signal: options.signal, maxSteps: 1 });
  if (report.status !== "completed") {
    throw new Error(`Cognitive Core chat execution ended with status: ${report.status}`);
  }
  const outcome = report.outputs.inference as
    | { ok: true; result: RoutedInferenceResult }
    | { ok: false; error: unknown }
    | undefined;
  if (!outcome) {
    throw new Error("Cognitive Core did not produce an inference outcome.");
  }
  if (!outcome.ok) throw outcome.error;
  if (!outcome.result.response || !outcome.result.routing) {
    throw new Error("Cognitive Core did not produce a valid routed inference result.");
  }
  return outcome.result;
}
