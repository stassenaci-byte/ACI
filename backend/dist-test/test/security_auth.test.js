import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";
test("Owner bootstrap enforces secret, single-owner lock, PBKDF2 login, and session logout", async () => {
    const { env } = createTestEnv();
    // Wrong bootstrap secret -> 403
    const badSecret = await handleWorkerRequest(new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            email: "owner@aci.local",
            password: "strong-owner-passphrase-123",
            bootstrap_secret: "wrong",
        }),
    }), env);
    assert.equal(badSecret.status, 403);
    // Valid bootstrap -> 201
    const created = await handleWorkerRequest(new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            email: "owner@aci.local",
            password: "strong-owner-passphrase-123",
            bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
        }),
    }), env);
    assert.equal(created.status, 201);
    const createdJson = (await created.json());
    // Second bootstrap attempt -> 409 Conflict
    const secondBootstrap = await handleWorkerRequest(new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            email: "attacker@aci.local",
            password: "another-passphrase-123",
            bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
        }),
    }), env);
    assert.equal(secondBootstrap.status, 409);
    // Logout revokes session
    const logoutRes = await handleWorkerRequest(new Request("https://aci.example.workers.dev/v1/owner/logout", {
        method: "POST",
        headers: { Authorization: `Bearer ${createdJson.session_token}` },
    }), env);
    assert.equal(logoutRes.status, 200);
    // Revoked token is rejected
    const afterLogout = await handleWorkerRequest(new Request("https://aci.example.workers.dev/v1/owner/session", {
        headers: { Authorization: `Bearer ${createdJson.session_token}` },
    }), env);
    assert.equal(afterLogout.status, 401);
    // Re-login with PBKDF2 password works
    const loginRes = await handleWorkerRequest(new Request("https://aci.example.workers.dev/v1/owner/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            email: "owner@aci.local",
            password: "strong-owner-passphrase-123",
        }),
    }), env);
    assert.equal(loginRes.status, 200);
    const loginJson = (await loginRes.json());
    // Authenticated unfinished endpoints return explicit 501 NOT_IMPLEMENTED
    for (const path of ["/v1/chat/turns", "/v1/files/presign"]) {
        const stubRes = await handleWorkerRequest(new Request(`https://aci.example.workers.dev${path}`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${loginJson.session_token}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({}),
        }), env);
        assert.equal(stubRes.status, 501);
        const stubBody = (await stubRes.json());
        assert.equal(stubBody.code, "NOT_IMPLEMENTED");
    }
});
test("OAuth error callback HTML escapes untrusted query input to prevent XSS", async () => {
    const { env } = createTestEnv();
    const res = await handleWorkerRequest(new Request("https://aci.example.workers.dev/v1/drive/oauth/callback?error=%3Cscript%3Ealert(1)%3C/script%3E"), env);
    assert.equal(res.status, 400);
    const html = await res.text();
    assert.ok(!html.includes("<script>"));
    assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
});
//# sourceMappingURL=security_auth.test.js.map