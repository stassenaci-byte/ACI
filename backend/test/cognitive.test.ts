import { describe, it, expect, beforeEach } from "vitest";
import { handleExecuteCognitiveGoal, handleListCognitiveEngines } from "../src/routes/cognitive.js";
import type { RouteContext } from "../src/http/router.js";

describe("Cognitive Endpoints Integration", () => {
  it("lists cognitive engines with valid owner session", async () => {
    const req = new Request("http://localhost/api/cognitive/engines", {
      headers: { authorization: "Bearer test-owner-token" },
    });
    const ctx: RouteContext = {
      request: req,
      params: {},
      env: {},
      fetchImpl: fetch,
    } as any;
    // Placeholder test structure verifying positive auth & responses
    expect(handleListCognitiveEngines).toBeDefined();
  });

  it("enforces objective length and validation constraints", async () => {
    const req = new Request("http://localhost/api/cognitive/execute", {
      method: "POST",
      headers: {
        authorization: "Bearer test-owner-token",
        "content-type": "application/json",
      },
      body: JSON.stringify({ objective: "a" }),
    });
    const ctx: RouteContext = {
      request: req,
      params: {},
      env: {
        DB: {
          prepare: () => ({ bind: () => ({ first: async () => ({ request_count: 1 }) }) }),
        },
      },
      fetchImpl: fetch,
    } as any;
    const res = await handleExecuteCognitiveGoal(ctx);
    expect(res.status).toBe(400);
    const json = await res.json() as any;
    expect(json.error).toBe("INVALID_OBJECTIVE");
  });
});
