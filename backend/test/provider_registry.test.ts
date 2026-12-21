import assert from "node:assert/strict";
import test from "node:test";
import {
  InferenceProviderRegistry,
} from "../src/ai/registry.js";
import {
  ProviderError,
  type InferenceProvider,
  type InferenceRequest,
  type InferenceResponse,
  type InferenceStreamEvent,
} from "../src/ai/provider.js";

class StubProvider implements InferenceProvider {
  constructor(readonly name: string) {}

  async generate(request: InferenceRequest): Promise<InferenceResponse> {
    return {
      provider: this.name,
      model: request.model,
      text: "ok",
      finishReason: "STOP",
      usage: { promptTokens: 1, candidatesTokens: 1, totalTokens: 2 },
      latencyMs: 1,
    };
  }

  async *stream(request: InferenceRequest): AsyncGenerator<InferenceStreamEvent> {
    yield { type: "done", response: await this.generate(request) };
  }
}

test("provider registry resolves a registered model to its adapter and declared capabilities", () => {
  const registry = new InferenceProviderRegistry();
  const provider = new StubProvider("local-test");
  registry.register(provider, ["test-small", "test-fast"], ["text_generation", "streaming"]);

  const resolved = registry.resolve("test-small");
  assert.equal(resolved.provider, provider);
  assert.equal(resolved.providerName, "local-test");
  assert.deepEqual(resolved.capabilities, ["text_generation", "streaming"]);
  assert.deepEqual(registry.listModels(), [
    {
      model_id: "test-fast",
      provider: "local-test",
      capabilities: ["text_generation", "streaming"],
    },
    {
      model_id: "test-small",
      provider: "local-test",
      capabilities: ["text_generation", "streaming"],
    },
  ]);
});

test("provider registry rejects unknown models without attempting a provider call", () => {
  const registry = new InferenceProviderRegistry();
  registry.register(new StubProvider("local-test"), ["test-small"], ["text_generation"]);

  assert.throws(
    () => registry.resolve("not-registered"),
    (error: unknown) =>
      error instanceof ProviderError &&
      error.code === "AI_MODEL_NOT_ALLOWED" &&
      error.httpStatus === 400
  );
});

test("provider registry rejects duplicate model identifiers to prevent ambiguous routing", () => {
  const registry = new InferenceProviderRegistry();
  registry.register(new StubProvider("first"), ["shared-model"], ["text_generation"]);

  assert.throws(
    () => registry.register(new StubProvider("second"), ["shared-model"], ["text_generation"]),
    /already registered/
  );
});

test("provider registry rejects empty model registrations", () => {
  const registry = new InferenceProviderRegistry();

  assert.throws(
    () => registry.register(new StubProvider("empty"), ["", "  "], ["text_generation"]),
    /must not be empty/
  );
});
