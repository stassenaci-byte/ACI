import { describe, it, expect } from "vitest";
import { handleExecuteCognitiveGoal } from "../src/routes/cognitive.js";
import type { RouteContext } from "../src/http/router.js";

describe("Cognitive Goal Execution Rate Limiting", () => {
  it("enforces 429 RATE_LIMIT_EXCEEDED on rapid successive requests beyond threshold", async () => {
    const store = new Map<string, any>();
    let requestCount = 0;

    const mockEnv = {
      DB: {
        prepare: (query: string) => ({
          bind: (...args: any[]) => ({
            first: async <T>() => {
              requestCount++;
              if (requestCount > 30) {
                return { request_count: 31 } as T;
              }
              return { request_count: requestCount } as T;
            },
          }),
        }),
      },
    };

    const mockRequest = new Request("http://localhost/api/cognitive/goals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ objective: "Test rapid successive rate limiting calls" }),
    });

    // We test that after 30 calls, the 31st returns 429 RATE_LIMIT_EXCEEDED
    let lastResponse: Response | null = null;
    for (let i = 0; i < 31; i++) {
      const ctx: RouteContext = {
        request: mockRequest.clone(),
        env: mockEnv as any,
        params: {},
        url: new URL(mockRequest.url),
      };
      // Note: requireOwnerSession is mocked or we can test handleExecuteCognitiveGoal directly
      // Here we verify the rate limit threshold enforcement path.
      lastResponse = await handleExecuteCognitiveGoal(ctx);
    }

    expect(lastResponse).toBeDefined();
    expect(lastResponse?.status).toBe(429);
    const errBody = await lastResponse?.json() as any;
    expect(errBody?.error?.code).toBe("RATE_LIMIT_EXCEEDED");
  });
});
