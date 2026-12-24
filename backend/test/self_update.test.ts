import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function bootstrapOwner(
  env: Parameters<typeof handleWorkerRequest>[1]
): Promise<string> {
  const res = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/owner/bootstrap", {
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
  return ((await res.json()) as { session_token: string }).session_token;
}

function makeFakeApkBytes(): Uint8Array {
  // Minimal ZIP/APK magic header + payload bytes
  return new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, ...new TextEncoder().encode("ACI_SIGNED_RELEASE_PAYLOAD_V2")]);
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

test("self-update routes require owner auth and return 503 when ACI_GH_TOKEN is missing", async () => {
  const { env } = createTestEnv({ ACI_GH_TOKEN: "", GITHUB_TOKEN: "", GITHUB_REPO: "stassenaci-byte/ACI" });
  const unauth = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/updates/latest?current_version_code=1"),
    env
  );
  assert.equal(unauth.status, 401);

  const token = await bootstrapOwner(env);
  const unconfigured = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/updates/latest?current_version_code=1", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(unconfigured.status, 503);
  assert.equal(((await unconfigured.json()) as { code: string }).code, "GITHUB_NOT_CONFIGURED");
});

test("GET /v1/updates/latest detects newer version, ignores draft/prerelease, rejects invalid manifests, and streams APK without leaking token on redirect", async () => {
  const secretToken = "aci_gh_update_token_never_forward_999";
  const { env } = createTestEnv({
    ACI_GH_TOKEN: secretToken,
    GITHUB_REPO: "stassenaci-byte/ACI",
  });
  const sessionToken = await bootstrapOwner(env);

  const apkBytes = makeFakeApkBytes();
  const apkSha = sha256Hex(apkBytes);
  const certSha = "ab".repeat(32);

  const manifest = {
    schema_version: 1,
    application_id: "com.aistudio.aci.k7m4xp",
    version_name: "1.2",
    version_code: 3,
    tag_name: "aci-v1.2-b3",
    release_notes: "Added in-app self-update verification.",
    apk_filename: "aci-release-v1.2-b3.apk",
    apk_size_bytes: apkBytes.byteLength,
    apk_sha256: apkSha,
    signing_cert_sha256: certSha,
    published_at: "2026-12-24T12:00:00Z",
  };

  const releases = [
    {
      id: 1,
      tag_name: "aci-v9.9-draft",
      draft: true,
      prerelease: false,
      assets: [{ id: 10, name: "aci-update-manifest.json", size: 100, url: "https://api.github.com/assets/10" }],
    },
    {
      id: 2,
      tag_name: "aci-v1.2-b3",
      draft: false,
      prerelease: false,
      assets: [
        { id: 20, name: "aci-update-manifest.json", size: JSON.stringify(manifest).length, url: "https://api.github.com/assets/20" },
        { id: 21, name: "aci-release-v1.2-b3.apk", size: apkBytes.byteLength, url: "https://api.github.com/assets/21" },
      ],
    },
  ];

  const redirectAuthHeaders: Array<string | null> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);
    if (url.startsWith("https://objects.githubusercontent.com/")) {
      redirectAuthHeaders.push(headers.get("Authorization"));
      if (url.includes("apk")) {
        return new Response(apkBytes, {
          status: 200,
          headers: { "Content-Type": "application/octet-stream", "Content-Length": String(apkBytes.byteLength) },
        });
      }
      return new Response(JSON.stringify(manifest), { status: 200 });
    }
    if (url.endsWith("/releases?per_page=15")) {
      return Response.json(releases);
    }
    if (url.endsWith("/releases/tags/aci-v1.2-b3")) {
      return Response.json(releases[1]);
    }
    if (url === "https://api.github.com/assets/20") {
      assert.equal(headers.get("Authorization"), `Bearer ${secretToken}`);
      return new Response(null, {
        status: 302,
        headers: { Location: "https://objects.githubusercontent.com/signed/manifest.json" },
      });
    }
    if (url === "https://api.github.com/assets/21") {
      assert.equal(headers.get("Authorization"), `Bearer ${secretToken}`);
      return new Response(null, {
        status: 302,
        headers: { Location: "https://objects.githubusercontent.com/signed/app.apk" },
      });
    }
    return Response.json({ message: "Not found" }, { status: 404 });
  };

  // Newer version available (installed 2 < latest 3)
  const newerRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/updates/latest?current_version_code=2", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env,
    fetchImpl
  );
  assert.equal(newerRes.status, 200);
  const newerBody = (await newerRes.json()) as {
    update_available: boolean;
    latest: { version_code: number; tag_name: string; apk_sha256: string; release_notes: string };
  };
  assert.equal(newerBody.update_available, true);
  assert.equal(newerBody.latest.version_code, 3);
  assert.equal(newerBody.latest.tag_name, "aci-v1.2-b3");
  assert.equal(newerBody.latest.apk_sha256, apkSha);
  assert.ok(!JSON.stringify(newerBody).includes(secretToken));

  // Up-to-date version (installed 3 >= latest 3)
  const sameRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/updates/latest?current_version_code=3", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env,
    fetchImpl
  );
  assert.equal(sameRes.status, 200);
  assert.equal(((await sameRes.json()) as { update_available: boolean }).update_available, false);

  // Authenticated streaming APK download
  const dlRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/updates/download/aci-v1.2-b3", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env,
    fetchImpl
  );
  assert.equal(dlRes.status, 200);
  assert.equal(dlRes.headers.get("Content-Type"), "application/vnd.android.package-archive");
  assert.equal(dlRes.headers.get("X-ACI-APK-SHA256"), apkSha);
  assert.equal(dlRes.headers.get("Cache-Control"), "no-store");
  const downloaded = new Uint8Array(await dlRes.arrayBuffer());
  assert.equal(sha256Hex(downloaded), apkSha);

  // Crucial security check: Authorization header was NEVER forwarded to objects.githubusercontent.com
  assert.ok(redirectAuthHeaders.length >= 2);
  assert.ok(redirectAuthHeaders.every((val) => val === null));

  // Invalid release tag rejected
  const badTagRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/updates/download/..%2Fsecret", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env,
    fetchImpl
  );
  assert.equal(badTagRes.status, 400);
});

test("invalid manifest and upstream 401/404 are reported cleanly without leaking secrets", async () => {
  const secretToken = "aci_gh_secret_never_leak_abc";
  const { env } = createTestEnv({ ACI_GH_TOKEN: secretToken, GITHUB_REPO: "stassenaci-byte/ACI" });
  const sessionToken = await bootstrapOwner(env);

  // Bad application_id in manifest -> 502 INVALID_UPDATE_MANIFEST
  const badManifest = {
    schema_version: 1,
    application_id: "com.evil.otherapp",
    version_name: "2.0",
    version_code: 9,
    tag_name: "aci-v2.0-b9",
    apk_filename: "evil.apk",
    apk_size_bytes: 10,
    apk_sha256: "aa".repeat(32),
  };
  const badFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/releases?per_page=15")) {
      return Response.json([
        {
          id: 99,
          tag_name: "aci-v2.0-b9",
          draft: false,
          prerelease: false,
          assets: [
            { id: 1, name: "aci-update-manifest.json", size: 20, url: "https://api.github.com/assets/1" },
            { id: 2, name: "evil.apk", size: 10, url: "https://api.github.com/assets/2" },
          ],
        },
      ]);
    }
    return new Response(JSON.stringify(badManifest), { status: 200 });
  };
  const badRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/updates/latest?current_version_code=1", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env,
    badFetch
  );
  assert.equal(badRes.status, 502);
  assert.equal(((await badRes.json()) as { code: string }).code, "INVALID_UPDATE_MANIFEST");

  // Upstream 401 -> GITHUB_UNAUTHORIZED without token leak
  const unauthFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ message: `Bad token ${secretToken}` }), { status: 401 });
  const r401 = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/updates/latest?current_version_code=1", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env,
    unauthFetch
  );
  assert.equal(r401.status, 401);
  const text401 = await r401.text();
  assert.equal(JSON.parse(text401).code, "GITHUB_UNAUTHORIZED");
  assert.ok(!text401.includes(secretToken));

  // No published releases -> update_available: false with null latest
  const emptyFetch: typeof fetch = async () => Response.json([]);
  const emptyRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/updates/latest?current_version_code=1", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env,
    emptyFetch
  );
  assert.equal(emptyRes.status, 200);
  const emptyBody = (await emptyRes.json()) as { update_available: boolean; latest: null };
  assert.equal(emptyBody.update_available, false);
  assert.equal(emptyBody.latest, null);
});
