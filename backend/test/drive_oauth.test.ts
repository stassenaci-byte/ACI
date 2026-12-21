import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { getDriveSlot, getDriveTokenMetadataForSlot } from "../src/db/drive.js";
import { decryptSecret } from "../src/security/crypto.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function bootstrapOwner(env: ReturnType<typeof createTestEnv>["env"]) {
  const res = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "owner@aci.local",
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const data = (await res.json()) as { owner: { id: string }; session_token: string };
  return data;
}

test("Five Google Drive slots authorize independently with PKCE, encrypted tokens, and zero token exposure", async () => {
  const { env } = createTestEnv();
  const { owner, session_token } = await bootstrapOwner(env);

  // Authorize Slot 1 and Slot 5 with two separate Google accounts belonging to the same ACI owner
  const slotEmails: Record<number, string> = {
    1: "account1@gmail.com",
    5: "account5@workspace.org",
  };

  for (const slotIndex of [1, 5]) {
    const startRes = await handleWorkerRequest(
      new Request(`https://aci.example.workers.dev/v1/drive/slots/${slotIndex}/oauth/start`, {
        method: "POST",
        headers: { Authorization: `Bearer ${session_token}` },
      }),
      env
    );
    assert.equal(startRes.status, 200);
    const startJson = (await startRes.json()) as {
      authorization_url: string;
      slot_index: number;
    };
    assert.equal(startJson.slot_index, slotIndex);

    const authUrl = new URL(startJson.authorization_url);
    assert.equal(authUrl.origin, "https://accounts.google.com");
    assert.equal(authUrl.searchParams.get("code_challenge_method"), "S256");
    assert.equal(authUrl.searchParams.get("access_type"), "offline");
    assert.equal(
      authUrl.searchParams.get("scope"),
      "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/userinfo.email openid"
    );
    const state = authUrl.searchParams.get("state")!;
    assert.ok(state.length >= 32);

    const fakeRefreshToken = `1//refresh-slot-${slotIndex}-secret`;
    const fakeAccessToken = `ya29.access-slot-${slotIndex}-secret`;

    const mockFetch: typeof fetch = async (input, init) => {
      const target = typeof input === "string" ? input : input.toString();
      if (target === "https://oauth2.googleapis.com/token") {
        assert.equal(init?.method, "POST");
        const bodyText = String(init?.body ?? "");
        assert.ok(bodyText.includes("code_verifier="));
        assert.ok(bodyText.includes(`client_secret=${env.GOOGLE_OAUTH_CLIENT_SECRET}`));
        return new Response(
          JSON.stringify({
            access_token: fakeAccessToken,
            refresh_token: fakeRefreshToken,
            expires_in: 3600,
            scope: "https://www.googleapis.com/auth/drive.readonly",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (target === "https://www.googleapis.com/oauth2/v2/userinfo") {
        return new Response(
          JSON.stringify({ id: `sub-${slotIndex}`, email: slotEmails[slotIndex] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${target}`);
    };

    const callbackRes = await handleWorkerRequest(
      new Request(
        `https://aci.example.workers.dev/v1/drive/oauth/callback?code=authcode_${slotIndex}&state=${encodeURIComponent(state)}`
      ),
      env,
      mockFetch
    );
    assert.equal(callbackRes.status, 200);
    const callbackHtml = await callbackRes.text();
    assert.ok(callbackHtml.includes(slotEmails[slotIndex]!));
    // NEVER expose refresh or access tokens to browser
    assert.ok(!callbackHtml.includes(fakeRefreshToken));
    assert.ok(!callbackHtml.includes(fakeAccessToken));

    // Replaying the same OAuth state must fail!
    const replayRes = await handleWorkerRequest(
      new Request(
        `https://aci.example.workers.dev/v1/drive/oauth/callback?code=authcode_${slotIndex}&state=${encodeURIComponent(state)}`
      ),
      env,
      mockFetch
    );
    assert.equal(replayRes.status, 400);

    // Verify encrypted token storage in D1
    const slotRow = await getDriveSlot(env.DB, owner.id, slotIndex);
    assert.equal(slotRow?.status, "linked");
    assert.equal(slotRow?.linked_email, slotEmails[slotIndex]);

    const tokenMeta = await getDriveTokenMetadataForSlot(env.DB, owner.id, slotRow!.id);
    assert.ok(tokenMeta);
    assert.notEqual(tokenMeta.encrypted_refresh_token, fakeRefreshToken);
    assert.equal(
      await decryptSecret(
        { ciphertext: tokenMeta.encrypted_refresh_token, iv: tokenMeta.refresh_token_iv },
        env.TOKEN_ENCRYPTION_KEY!
      ),
      fakeRefreshToken
    );
  }

  // Verify GET /v1/drive/slots lists all 5 slots and NEVER exposes tokens
  const listRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots", {
      headers: { Authorization: `Bearer ${session_token}` },
    }),
    env
  );
  assert.equal(listRes.status, 200);
  const listText = await listRes.text();
  assert.ok(!listText.includes("refresh-slot-"));
  assert.ok(!listText.includes("ya29.access-slot-"));

  const listJson = JSON.parse(listText) as {
    slots: Array<{ slot_index: number; linked: boolean; linked_email: string | null }>;
  };
  assert.equal(listJson.slots.length, 5);
  assert.equal(listJson.slots[0]?.linked, true);
  assert.equal(listJson.slots[0]?.linked_email, "account1@gmail.com");
  assert.equal(listJson.slots[1]?.linked, false);
  assert.equal(listJson.slots[4]?.linked, true);
  assert.equal(listJson.slots[4]?.linked_email, "account5@workspace.org");

  // Server-side refresh for Slot 1 works and returns no tokens
  const refreshedAccess = "ya29.new-refreshed-access-token";
  const refreshRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/1/refresh", {
      method: "POST",
      headers: { Authorization: `Bearer ${session_token}` },
    }),
    env,
    async (input) => {
      const target = typeof input === "string" ? input : input.toString();
      assert.equal(target, "https://oauth2.googleapis.com/token");
      return new Response(
        JSON.stringify({ access_token: refreshedAccess, expires_in: 3600 }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  );
  assert.equal(refreshRes.status, 200);
  const refreshText = await refreshRes.text();
  assert.ok(!refreshText.includes(refreshedAccess));
  assert.ok(!refreshText.includes("refresh-slot-1"));
});

test("Invalid slotIndex outside 1..5 is rejected", async () => {
  const { env } = createTestEnv();
  const { session_token } = await bootstrapOwner(env);

  for (const badSlot of ["0", "6", "abc"]) {
    const res = await handleWorkerRequest(
      new Request(`https://aci.example.workers.dev/v1/drive/slots/${badSlot}/oauth/start`, {
        method: "POST",
        headers: { Authorization: `Bearer ${session_token}` },
      }),
      env
    );
    assert.equal(res.status, 400);
  }
});


test("Denied Drive OAuth callback consumes state and clears the pending UI state", async () => {
  const { env } = createTestEnv();
  const { owner, session_token } = await bootstrapOwner(env);
  const startRes = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/drive/slots/2/oauth/start", {
      method: "POST",
      headers: { Authorization: `Bearer ${session_token}` },
    }),
    env
  );
  assert.equal(startRes.status, 200);
  const startJson = (await startRes.json()) as { authorization_url: string };
  const state = new URL(startJson.authorization_url).searchParams.get("state")!;

  const denied = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/drive/oauth/callback?error=access_denied&state=${encodeURIComponent(state)}`),
    env
  );
  assert.equal(denied.status, 400);
  const slot = await getDriveSlot(env.DB, owner.id, 2);
  assert.equal(slot?.status, "error");
  assert.match(slot?.status_note ?? "", /cancelled or denied/i);

  const replay = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/drive/oauth/callback?error=access_denied&state=${encodeURIComponent(state)}`),
    env
  );
  assert.equal(replay.status, 400);
  assert.match(await replay.text(), /invalid, expired, or already used/i);
});

test("A Drive slot never reuses a previous account refresh token for a different Google identity", async () => {
  const { env } = createTestEnv();
  const { owner, session_token } = await bootstrapOwner(env);

  const start = async () => {
    const response = await handleWorkerRequest(
      new Request("https://aci.example.workers.dev/v1/drive/slots/1/oauth/start", {
        method: "POST",
        headers: { Authorization: `Bearer ${session_token}` },
      }),
      env
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as { authorization_url: string };
    return new URL(body.authorization_url).searchParams.get("state")!;
  };

  const firstState = await start();
  const firstRefreshToken = "1//original-account-refresh-token";
  const firstCallback = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/drive/oauth/callback?code=first_auth_code&state=${encodeURIComponent(firstState)}`),
    env,
    async (input) => {
      const target = typeof input === "string" ? input : input.toString();
      if (target === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({
          access_token: "ya29.first-account-access",
          refresh_token: firstRefreshToken,
          expires_in: 3600,
          scope: "https://www.googleapis.com/auth/drive.readonly",
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://www.googleapis.com/oauth2/v2/userinfo") {
        return new Response(JSON.stringify({ id: "google-account-A", email: "first@gmail.com" }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected URL: ${target}`);
    }
  );
  assert.equal(firstCallback.status, 200);

  const secondState = await start();
  const secondCallback = await handleWorkerRequest(
    new Request(`https://aci.example.workers.dev/v1/drive/oauth/callback?code=second_auth_code&state=${encodeURIComponent(secondState)}`),
    env,
    async (input) => {
      const target = typeof input === "string" ? input : input.toString();
      if (target === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({
          access_token: "ya29.second-account-access",
          expires_in: 3600,
          scope: "https://www.googleapis.com/auth/drive.readonly",
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (target === "https://www.googleapis.com/oauth2/v2/userinfo") {
        return new Response(JSON.stringify({ id: "google-account-B", email: "second@gmail.com" }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected URL: ${target}`);
    }
  );
  assert.equal(secondCallback.status, 400);
  assert.match(await secondCallback.text(), /did not issue a refresh token/i);

  const slot = await getDriveSlot(env.DB, owner.id, 1);
  assert.equal(slot?.status, "error");
  assert.equal(slot?.google_sub, "google-account-A");
  assert.equal(slot?.linked_email, "first@gmail.com");
  const token = await getDriveTokenMetadataForSlot(env.DB, owner.id, slot!.id);
  assert.ok(token);
  assert.equal(
    await decryptSecret(
      { ciphertext: token.encrypted_refresh_token, iv: token.refresh_token_iv },
      env.TOKEN_ENCRYPTION_KEY!
    ),
    firstRefreshToken
  );
});
