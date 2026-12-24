import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";
import { getGitHubToken, inspectGitHubConfig } from "../src/env.js";

async function bootstrapOwner(
  env: Parameters<typeof handleWorkerRequest>[1],
  email = "owner@aci.local"
): Promise<{ ownerId: string; sessionToken: string }> {
  const res = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/owner/bootstrap", {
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
  const body = (await res.json()) as { owner: { id: string }; session_token: string };
  return { ownerId: body.owner.id, sessionToken: body.session_token };
}

interface FakeFile {
  content: Uint8Array;
  sha: string;
}

function shaFromBytes(bytes: Uint8Array): string {
  let h = 2166136261;
  for (const b of bytes) {
    h ^= b;
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0").repeat(5);
}

function createFakeGitHubServer(opts?: {
  repo?: string;
  defaultBranch?: string;
  initialBranchExists?: boolean;
  initialBranchName?: string;
  expectedToken?: string;
  overrideHandler?: (url: string, init?: RequestInit) => Response | null;
}) {
  const repo = opts?.repo ?? "stassenaci-byte/ACI";
  const defaultBranch = opts?.defaultBranch ?? "main";
  const branchName = opts?.initialBranchName ?? "aci-knowledge";
  const refs = new Map<string, string>();
  const files = new Map<string, FakeFile>();
  const seenAuthHeaders: string[] = [];
  const seenUrls: string[] = [];
  let commitCounter = 1;
  const baseCommitSha = "0000000000000000000000000000000000000001";
  refs.set(defaultBranch, baseCommitSha);
  if (opts?.initialBranchExists) {
    refs.set(branchName, "0000000000000000000000000000000000000002");
  }

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    seenUrls.push(`${init?.method ?? "GET"} ${url}`);
    const authHeader = new Headers(init?.headers).get("Authorization") ?? "";
    seenAuthHeaders.push(authHeader);

    if (opts?.overrideHandler) {
      const overridden = opts.overrideHandler(url, init);
      if (overridden) return overridden;
    }

    if (opts?.expectedToken && authHeader !== `Bearer ${opts.expectedToken}`) {
      return new Response(JSON.stringify({ message: "Bad credentials" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const prefix = `https://api.github.com/repos/${repo}`;
    const method = (init?.method ?? "GET").toUpperCase();

    if (url === `${prefix}` && method === "GET") {
      return Response.json({ default_branch: defaultBranch, private: true });
    }

    const refMatch = url.match(new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/git/ref/heads/(.+)$`));
    if (refMatch && refMatch[1] && method === "GET") {
      const decodedRef = refMatch[1].split("/").map(decodeURIComponent).join("/");
      const sha = refs.get(decodedRef);
      if (!sha) return Response.json({ message: "Not Found" }, { status: 404 });
      return Response.json({ ref: `refs/heads/${decodedRef}`, object: { sha } });
    }

    if (url === `${prefix}/git/refs` && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { ref: string; sha: string };
      const name = body.ref.replace(/^refs\/heads\//, "");
      if (refs.has(name)) return Response.json({ message: "Reference already exists" }, { status: 422 });
      refs.set(name, body.sha);
      return Response.json({ ref: body.ref, object: { sha: body.sha } }, { status: 201 });
    }

    const treeMatch = url.match(
      new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/git/trees/([^?]+)(\\?recursive=1)?$`)
    );
    if (treeMatch && treeMatch[1] && method === "GET") {
      const target = decodeURIComponent(treeMatch[1]);
      // Real GitHub rejects raw slashes unless SHA or properly resolved; verify caller passed commit SHA
      const knownCommit = Array.from(refs.values()).includes(target);
      if (!knownCommit) {
        return Response.json({ message: "Tree SHA not found" }, { status: 404 });
      }
      const tree = Array.from(files.entries()).map(([path, file]) => ({
        path,
        mode: "100644",
        type: "blob",
        sha: file.sha,
        size: file.content.byteLength,
      }));
      return Response.json({ sha: target, tree, truncated: false });
    }

    const contentsMatch = url.match(
      new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/contents/([^?]+)(?:\\?ref=(.+))?$`)
    );
    if (contentsMatch && contentsMatch[1]) {
      const repoPath = contentsMatch[1].split("/").map(decodeURIComponent).join("/");
      if (method === "GET") {
        const entry = files.get(repoPath);
        if (!entry) return Response.json({ message: "Not Found" }, { status: 404 });
        const b64 = Buffer.from(entry.content).toString("base64");
        return Response.json({
          type: "file",
          path: repoPath,
          sha: entry.sha,
          size: entry.content.byteLength,
          encoding: "base64",
          content: b64,
        });
      }
      if (method === "PUT") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          message: string;
          content: string;
          branch: string;
          sha?: string;
        };
        const existing = files.get(repoPath);
        if (existing && (!body.sha || body.sha.toLowerCase() !== existing.sha.toLowerCase())) {
          return Response.json({ message: "sha mismatch" }, { status: 409 });
        }
        const bytes = new Uint8Array(Buffer.from(body.content, "base64"));
        const newSha = shaFromBytes(bytes);
        files.set(repoPath, { content: bytes, sha: newSha });
        const newCommitSha = `${(++commitCounter).toString(16).padStart(40, "0")}`;
        refs.set(body.branch, newCommitSha);
        return Response.json({
          content: { path: repoPath, sha: newSha, size: bytes.byteLength },
          commit: { sha: newCommitSha },
        });
      }
    }

    return Response.json({ message: `Unhandled fake GitHub call: ${method} ${url}` }, { status: 500 });
  };

  return { fetchImpl, refs, files, seenAuthHeaders, seenUrls };
}

test("env resolves ACI_GH_TOKEN with precedence over legacy GITHUB_TOKEN and reports ACI_GH_TOKEN when missing", () => {
  const { env } = createTestEnv({
    GITHUB_REPO: "stassenaci-byte/ACI",
    ACI_GH_TOKEN: "ghp_primary_secret_placeholder",
    GITHUB_TOKEN: "ghp_legacy_secret_placeholder",
  });
  assert.equal(getGitHubToken(env), "ghp_primary_secret_placeholder");
  assert.equal(inspectGitHubConfig(env).configured, true);

  const missing = createTestEnv({ GITHUB_REPO: "stassenaci-byte/ACI", ACI_GH_TOKEN: "", GITHUB_TOKEN: "" }).env;
  const info = inspectGitHubConfig(missing);
  assert.equal(info.configured, false);
  assert.ok(info.missing.includes("ACI_GH_TOKEN"));
});

test("knowledge API auto-creates branch with slash safely, scopes by owner, and supports list/save/read/update with SHA protection", async () => {
  const secretToken = "aci_test_gh_token_never_leak_999";
  const { env } = createTestEnv({
    GITHUB_REPO: "stassenaci-byte/ACI",
    GITHUB_KNOWLEDGE_BRANCH: "aci/knowledge-test",
    ACI_GH_TOKEN: secretToken,
  });
  const { ownerId, sessionToken } = await bootstrapOwner(env);
  const gh = createFakeGitHubServer({
    initialBranchExists: false,
    initialBranchName: "aci/knowledge-test",
    expectedToken: secretToken,
  });

  // 1. Initial list auto-creates branch and queries tree by resolved commit SHA
  const listEmpty = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/knowledge", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env,
    gh.fetchImpl
  );
  assert.equal(listEmpty.status, 200);
  const listEmptyBody = (await listEmpty.json()) as {
    provider: string;
    repository: string;
    branch: string;
    items: unknown[];
    truncated: boolean;
  };
  assert.equal(listEmptyBody.provider, "github");
  assert.equal(listEmptyBody.repository, "stassenaci-byte/ACI");
  assert.equal(listEmptyBody.branch, "aci/knowledge-test");
  assert.deepEqual(listEmptyBody.items, []);
  assert.ok(gh.refs.has("aci/knowledge-test"));
  assert.ok(gh.seenUrls.some((u) => u.includes("/git/trees/0000000000000000000000000000000000000001?recursive=1")));

  // 2. Create new markdown note with explicit expected_sha: null
  const saveRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/knowledge", {
      method: "PUT",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        path: "notes/hello.md",
        content: "# Hello ACI\n\nVersion 1",
        expected_sha: null,
      }),
    }),
    env,
    gh.fetchImpl
  );
  assert.equal(saveRes.status, 201);
  const saveBody = (await saveRes.json()) as {
    saved: boolean;
    path: string;
    sha: string;
    branch: string;
    repository: string;
  };
  assert.equal(saveBody.saved, true);
  assert.equal(saveBody.path, "notes/hello.md");
  assert.equal(saveBody.branch, "aci/knowledge-test");
  assert.equal(saveBody.repository, "stassenaci-byte/ACI");
  assert.ok(gh.files.has(`aci-data/${ownerId}/notes/hello.md`));
  assert.ok(!JSON.stringify(saveBody).includes(secretToken));

  // Add another owner's file directly in the fake repo to prove owner isolation
  const otherBytes = new TextEncoder().encode("other owner secret");
  gh.files.set("aci-data/other-owner-id/notes/private.md", { content: otherBytes, sha: shaFromBytes(otherBytes) });

  // 3. List only returns current owner's documents
  const listAfter = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/knowledge", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env,
    gh.fetchImpl
  );
  assert.equal(listAfter.status, 200);
  const listAfterBody = (await listAfter.json()) as { items: Array<{ path: string; sha: string }> };
  assert.equal(listAfterBody.items.length, 1);
  assert.equal(listAfterBody.items[0]?.path, "notes/hello.md");

  // 4. Read returns full content + branch + repository
  const readRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/knowledge/read?path=notes/hello.md", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env,
    gh.fetchImpl
  );
  assert.equal(readRes.status, 200);
  const readBody = (await readRes.json()) as { path: string; content: string; sha: string; branch: string; repository: string };
  assert.equal(readBody.content, "# Hello ACI\n\nVersion 1");
  assert.equal(readBody.sha, saveBody.sha);
  assert.equal(readBody.branch, "aci/knowledge-test");
  assert.equal(readBody.repository, "stassenaci-byte/ACI");

  // 5. Updating existing doc without expected_sha is rejected with 409 EXPECTED_SHA_REQUIRED
  const missingShaRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/knowledge", {
      method: "PUT",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ path: "notes/hello.md", content: "overwrite attempt" }),
    }),
    env,
    gh.fetchImpl
  );
  assert.equal(missingShaRes.status, 409);
  assert.equal(((await missingShaRes.json()) as { code: string }).code, "EXPECTED_SHA_REQUIRED");

  // 6. Updating with wrong expected_sha is rejected with 409 STALE_DOCUMENT_VERSION
  const staleRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/knowledge", {
      method: "PUT",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        path: "notes/hello.md",
        content: "stale attempt",
        expected_sha: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
      }),
    }),
    env,
    gh.fetchImpl
  );
  assert.equal(staleRes.status, 409);
  assert.equal(((await staleRes.json()) as { code: string }).code, "STALE_DOCUMENT_VERSION");

  // 7. Updating with uppercase matching SHA succeeds (case-insensitive check)
  const updateRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/knowledge", {
      method: "PUT",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        path: "notes/hello.md",
        content: "# Hello ACI\n\nVersion 2",
        expected_sha: saveBody.sha.toUpperCase(),
      }),
    }),
    env,
    gh.fetchImpl
  );
  assert.equal(updateRes.status, 201);
  const updateBody = (await updateRes.json()) as { saved: boolean; sha: string };
  assert.equal(updateBody.saved, true);
  assert.notEqual(updateBody.sha, saveBody.sha);
});

test("knowledge API enforces auth, permission, rate-limit, missing-doc, path traversal, size limit, and secret blocking", async () => {
  const secretToken = "super_secret_aci_gh_token_value_12345";
  const { env } = createTestEnv({
    GITHUB_REPO: "stassenaci-byte/ACI",
    GITHUB_KNOWLEDGE_BRANCH: "aci-knowledge",
    ACI_GH_TOKEN: secretToken,
  });
  const { sessionToken } = await bootstrapOwner(env);

  // Unauthenticated owner request is rejected
  const unauthRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/knowledge"),
    env
  );
  assert.equal(unauthRes.status, 401);

  // Upstream GitHub 401 returns GITHUB_UNAUTHORIZED without leaking token
  const gh401 = createFakeGitHubServer({
    overrideHandler: () =>
      new Response(JSON.stringify({ message: `Bad credentials for ${secretToken}` }), { status: 401 }),
  });
  const r401 = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/knowledge", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env,
    gh401.fetchImpl
  );
  assert.equal(r401.status, 401);
  const r401Text = await r401.text();
  assert.equal(JSON.parse(r401Text).code, "GITHUB_UNAUTHORIZED");
  assert.ok(!r401Text.includes(secretToken));

  // Upstream GitHub 403 non-rate-limit returns GITHUB_FORBIDDEN
  const gh403 = createFakeGitHubServer({
    overrideHandler: () =>
      new Response(JSON.stringify({ message: "Resource not accessible by personal access token" }), { status: 403 }),
  });
  const r403 = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/knowledge", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env,
    gh403.fetchImpl
  );
  assert.equal(r403.status, 403);
  assert.equal(((await r403.json()) as { code: string }).code, "GITHUB_FORBIDDEN");

  // Upstream GitHub 403 rate limit returns 429 GITHUB_RATE_LIMITED with Retry-After
  const gh429 = createFakeGitHubServer({
    overrideHandler: () =>
      new Response(JSON.stringify({ message: "API rate limit exceeded" }), {
        status: 403,
        headers: { "x-ratelimit-remaining": "0", "retry-after": "12" },
      }),
  });
  const r429 = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/knowledge", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env,
    gh429.fetchImpl
  );
  assert.equal(r429.status, 429);
  assert.equal(((await r429.json()) as { code: string }).code, "GITHUB_RATE_LIMITED");
  assert.equal(r429.headers.get("Retry-After"), "12");

  // Missing document returns 404 GITHUB_NOT_FOUND
  const ghOk = createFakeGitHubServer({ initialBranchExists: true, expectedToken: secretToken });
  const r404 = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/knowledge/read?path=notes/missing.md", {
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env,
    ghOk.fetchImpl
  );
  assert.equal(r404.status, 404);
  assert.equal(((await r404.json()) as { code: string }).code, "GITHUB_NOT_FOUND");

  // Path traversal rejected
  const traversalRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/knowledge", {
      method: "PUT",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ path: "../secrets.md", content: "nope" }),
    }),
    env,
    ghOk.fetchImpl
  );
  assert.equal(traversalRes.status, 400);

  // Oversized payload (> 256 KiB) rejected with 413
  const bigRes = await handleWorkerRequest(
    new Request("https://aci-test.stassenaci.workers.dev/v1/knowledge", {
      method: "PUT",
      headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ path: "notes/big.md", content: "a".repeat(256 * 1024 + 10) }),
    }),
    env,
    ghOk.fetchImpl
  );
  assert.equal(bigRes.status, 413);

  // Secret blocking catches GOCSPX- and literal configured ACI_GH_TOKEN
  for (const content of [
    "client_secret=GOCSPX-abcdefghijklmnop12345",
    `leaked token: ${secretToken}`,
    "ghp_1234567890abcdefghijklmnopqrstuv",
  ]) {
    const blocked = await handleWorkerRequest(
      new Request("https://aci-test.stassenaci.workers.dev/v1/knowledge", {
        method: "PUT",
        headers: { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ path: "notes/leak.md", content }),
      }),
      env,
      ghOk.fetchImpl
    );
    assert.equal(blocked.status, 422);
    assert.equal(((await blocked.json()) as { code: string }).code, "POSSIBLE_SECRET_BLOCKED");
  }
});
