import { describe, it, expect } from "vitest";
import { handleExecuteCognitiveGoal } from "../src/routes/cognitive.js";
import type { RouteContext } from "../src/http/router.js";

describe("Cognitive Rate Limit Atomicity Integration Test", () => {
  it("enforces 30-request rate limit window with 429 responses on overflow", async () => {
    const mockDb = {
      prepare: (sql: string) => ({
        bind: (...args: any[]) => ({
          first: async () => {
            // Simulate request counter incrementing up to 35
            globalThis.__test_req_count = (globalThis.__test_req_count || 0) + 1;
            return { request_count: globalThis.__test_req_count };
          }
        })
      })
    };

    globalThis.__test_req_count = 0;

    const createReq = () => new Request("https://aci.local/api/cognitive/goal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ objective: "Test rate limit window atomicity under concurrent load" })
    });

    const makeCtx = (): RouteContext => ({
      request: createReq(),
      env: {
        DB: mockDb as any,
      } as any,
      params: {},
    });

    // Execute 35 concurrent requests via Promise.all
    const promises: Promise<Response>[] = [];
    for (let i = 0; i < 35; i++) {
      promises.push(handleExecuteCognitiveGoal(makeCtx()));
    }

    const results = await Promise.all(promises);
    const statuses = results.map(r => r.status);

    const successCount = statuses.filter(s => s === 200).length;
    const rateLimitedCount = statuses.filter(s => s === 429).length;

    expect(successCount).toBe(30);
    expect(rateLimitedCount).toBe(5);
  });
});
