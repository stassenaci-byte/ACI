import assert from "node:assert/strict";
import { handleWorkerRequest } from "../../src/index.js";
import { createTestEnv } from "../helpers/sqliteD1.js";

export const FAKE_OPENAI_KEY = "[REDACTED_SECRET]";
export const FAKE_GEMINI_KEY = "AIzaTestGeminiKeyForRouting987654";

export async function bootstrapOwner(
  env: ReturnType<typeof createTestEnv>["env"],
  email = "owner@aci.local"
): Promise<{ token: string; ownerId: string }> {
  const res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { session_token: string; owner: { id: string } };
  return { token: body.session_token, ownerId: body.owner.id };
}
