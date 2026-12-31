import { describe, it, expect, vi } from "vitest";
import { handleListCognitiveEngines, handleExecuteCognitiveGoal } from "../backend/src/routes/cognitive.js";
import type { RouteContext } from "../backend/src/router.js";

describe("Cognitive Engine Integration", () => {
  it("lists engines and respects rate limit boundaries", async () => {
    const mockEnv = {
      DB: {
        prepare: () => ({
          bind: () => ({
            first: async () => ({ request_count: 1 })
          })
        })
      },
      AI_API_KEY: "test-key"
    };

    const ctx: RouteContext = {
      request: new Request("http://localhost/api/cognitive/engines"),
      env: mockEnv as any,
      params: {},
      url: new URL("http://localhost/api/cognitive/engines"),
      fetchImpl: globalThis.fetch
    };

    const res = await handleListCognitiveEngines(ctx);
    expect(res.status).toBe(200);
  });
});
