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

  for (const steps of ["not-an-array", Array.from({ length: 51 }, (_, index) => ({ id: `step-${index}` }))]) {
    const response = await handleWorkerRequest(
      new Request("https://aci.example.workers.dev/v1/cognitive/execute", {
        method: "POST",
        headers,
        body: JSON.stringify({ objective: "Run a bounded task", steps }),
      }),
      env
    );
    assert.equal(response.status, 400);
    assert.equal((await response.json() as { code: string }).code, "INVALID_STEPS");
  }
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
    assert.equal((await response.json() as { code: string }).code, "INVALID_APPROVED_STEPS");
  }
});

test("cognitive execute rate limit returns 429 after 30 requests", async () => {
  const { env, token } = await ownerSession();
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  for (let index = 0; index < 30; index += 1) {
    const response = await handleWorkerRequest(
      new Request("https://aci.example.workers.dev/v1/cognitive/execute", {
        method: "POST", headers, body: JSON.stringify({ objective: "x" }),
      }), env
    );
    assert.equal(response.status, 400, `request ${index + 1} should reach objective validation`);
    assert.equal((await response.json() as { code: string }).code, "INVALID_OBJECTIVE");
  }
  const limited = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/cognitive/execute", {
      method: "POST", headers, body: JSON.stringify({ objective: "x" }),
    }), env
  );
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
  const limitedBody = await limited.json() as { error: string; code: string; message: string };
  assert.equal(limitedBody.error, "RATE_LIMIT_EXCEEDED");
  assert.equal(limitedBody.code, "RATE_LIMIT_EXCEEDED");
  assert.match(limitedBody.message, /try again shortly/i);
});


test("shared cognitive rate limit remains atomic under concurrent requests", async () => {
  const { env, token } = await ownerSession();
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const responses = await Promise.all(
    Array.from({ length: 40 }, () =>
      handleWorkerRequest(
        new Request("https://aci.example.workers.dev/v1/cognitive/execute", {
          method: "POST",
          headers,
          body: JSON.stringify({ objective: "x" }),
        }),
        env
      )
    )
  );

  const statuses = await Promise.all(responses.map(async (response) => ({
    status: response.status,
    body: await response.json() as { code?: string },
  })));
  assert.equal(statuses.filter((item) => item.status === 400 && item.body.code === "INVALID_OBJECTIVE").length, 30);
  assert.equal(statuses.filter((item) => item.status === 429 && item.body.code === "RATE_LIMIT_EXCEEDED").length, 10);
  assert.equal(statuses.filter((item) => item.status !== 400 && item.status !== 429).length, 0);
});


test("cognitive objective length is checked after Unicode NFC normalization", async () => {
  const { env, token } = await ownerSession();
  const response = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/cognitive/execute", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ objective: "A\u030A" }),
    }),
    env
  );
  assert.equal(response.status, 400);
  assert.equal((await response.json() as { code: string }).code, "INVALID_OBJECTIVE");
});
