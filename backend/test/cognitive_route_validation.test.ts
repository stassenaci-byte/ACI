import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function ownerSession() {
  const { env } = createTestEnv();
  const response = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "cognitive-validation@aci.local",
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(response.status, 201);
  const body = (await response.json()) as { session_token: string };
  return { env, token: body.session_token };
}

test("cognitive execute rejects non-array and oversized steps before engine execution", async () => {
  const { env, token } = await ownerSession();
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

  const malformed = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/cognitive/execute", {
      method: "POST",
      headers,
      body: JSON.stringify({ objective: "Run a bounded task", steps: "not-an-array" }),
    }),
    env
  );
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json() as { error: { code: string } }).error.code, "INVALID_STEPS");

  const oversized = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/cognitive/execute", {
      method: "POST",
      headers,
      body: JSON.stringify({
        objective: "Run a bounded task",
        steps: Array.from({ length: 51 }, (_, index) => ({ id: `step-${index}` })),
      }),
    }),
    env
  );
  assert.equal(oversized.status, 400);
  assert.equal((await oversized.json() as { error: { code: string } }).error.code, "INVALID_STEPS");
});

test("cognitive execute rejects malformed and oversized approval ID lists", async () => {
  const { env, token } = await ownerSession();
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

  for (const approved_step_ids of ["not-an-array", Array.from({ length: 51 }, (_, index) => `step-${index}`)]) {
    const response = await handleWorkerRequest(
      new Request("https://aci.example.workers.dev/v1/cognitive/execute", {
        method: "POST",
        headers,
        body: JSON.stringify({ objective: "Run a bounded task", approved_step_ids }),
      }),
      env
    );
    assert.equal(response.status, 400);
    assert.equal((await response.json() as { error: { code: string } }).error.code, "INVALID_APPROVED_STEPS");
  }
});
