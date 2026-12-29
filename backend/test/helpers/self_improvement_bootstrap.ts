import assert from "node:assert/strict";
import { handleWorkerRequest } from "../../src/index.js";
import { createTestEnv } from "./sqliteD1.js";

export async function bootstrapOwner(env: ReturnType<typeof createTestEnv>["env"]): Promise<{
  token: string;
  ownerId: string;
}> {
  const res = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "owner@aci-250.local",
        display_name: "ACI 250 Owner",
        password: "StrongFixturePassword!250",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { session_token: string; owner: { id: string } };
  return { token: body.session_token, ownerId: body.owner.id };
}
