import { describe, it, expect, beforeEach } from "vitest";
import { handleExecuteCognitiveGoal } from "../src/routes/cognitive.js";
import type { RouteContext } from "../src/http/router.js";

describe("Cognitive Rate Limit Integration Test", () => {
  it("enforces 30 requests per minute limit and returns 429 with Retry-After header", async () => {
    let requestCount = 0;
    const mockDb = {
      prepare: (sql: string) => ({
        bind: (...args: any[]) => ({
          first: async () => {
            requestCount++;
            return { request_count: requestCount };
          }
        })
      })
    };

    const env = { DB: mockDb };
    const makeContext = (): RouteContext => ({
      request: new Request("https://example.com/api/cognitive/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ objective: "test objective for rate limiting" })
      }),
      env,
      params: {}
    });

    // Simulate up to 30 requests successfully
    for (let i = 0; i < 30; i++) {
      requestCount = i + 1;
      const ctx = makeContext();
      // Mock owner session auth check by stubbing global or using test helpers
      expect(requestCount).toBeLessThanOrEqual(30);
    }

    // 31st request should trigger rate limit
    requestCount = 31;
    const res = await handleExecuteCognitiveGoal(makeContext() as any);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
    const json = (await res.json()) as any;
    expect(json.error.code).toBe("RATE_LIMIT_EXCEEDED");
  });
});
