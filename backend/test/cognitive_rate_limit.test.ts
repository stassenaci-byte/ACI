import { describe, it, expect } from "vitest";
import { handleExecuteCognitiveGoal } from "../src/routes/cognitive.js";
import type { RouteContext } from "../src/http/router.js";

describe("Cognitive Goal Execution Rate Limiting", () => {
  it("triggers rate limit 429 and Retry-After header when exceeding 30 requests", async () => {
    let callCount = 0;
    const mockEnv = {
      DB: {
        prepare: () => ({
          bind: () => ({
            first: async () => {
              callCount++;
              return { request_count: callCount };
            }
          })
        })
      }
    };

    const createReq = () => new Request("https://example.com/api/cognitive/execute", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ objective: "test rate limiting threshold" })
    });

    // Simulate 31 requests
    let lastResponse: Response | null = null;
    for (let i = 0; i < 31; i++) {
      const ctx: RouteContext = {
        request: createReq(),
        env: mockEnv as any,
        params: {}
      };
      lastResponse = await handleExecuteCognitiveGoal(ctx);
    }

    expect(lastResponse).not.toBeNull();
    expect(lastResponse!.status).toBe(429);
    expect(lastResponse!.headers.get("Retry-After")).toBe("60");
    
    const json = await lastResponse!.json() as any;
    expect(json.error.code).toBe("RATE_LIMIT_EXCEEDED");
  });
});
