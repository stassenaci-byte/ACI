import test from "node:test";
import assert from "node:assert/strict";
import { parseYouTubeVideoId, resolveYouTubeSource } from "../src/ai/youtube-source.js";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

test("YouTube source resolver accepts watch, shorts, live and short URLs without API keys", () => {
  assert.equal(parseYouTubeVideoId("https://www.youtube.com/watch?v=abcdefghijk"), "abcdefghijk");
  assert.equal(parseYouTubeVideoId("https://youtu.be/abcdefghijk?t=30"), "abcdefghijk");
  assert.equal(parseYouTubeVideoId("https://youtube.com/shorts/abcdefghijk"), "abcdefghijk");
  assert.equal(parseYouTubeVideoId("https://youtube.com/live/abcdefghijk"), "abcdefghijk");
  assert.throws(() => parseYouTubeVideoId("https://example.com/watch?v=abcdefghijk"));
  assert.throws(() => parseYouTubeVideoId("https://youtube.com/watch?v=bad"));
});

test("YouTube source metadata and public captions are resolved without an API key", async () => {
  const calls: string[] = [];
  const fakeFetch: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("/oembed?")) return new Response(JSON.stringify({
      title: "Market structure explained",
      author_name: "Trading Education",
      author_url: "https://www.youtube.com/@trading",
      thumbnail_url: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg",
      provider_name: "YouTube",
    }), { status: 200, headers: { "content-type": "application/json" } });
    return new Response("WEBVTT\\n\\n00:00:01.000 --> 00:00:04.000\\nA sample caption.\\n", { status: 200 });
  };
  const result = await resolveYouTubeSource("https://youtu.be/abcdefghijk", fakeFetch);
  assert.equal(result.title, "Market structure explained");
  assert.equal(result.transcript_status, "available");
  assert.ok(result.transcript?.includes("A sample caption."));
  assert.ok(result.embed_url.includes("youtube-nocookie.com"));
  assert.equal(result.requires_rights_confirmation, true);
  assert.equal(calls.length, 2);
});


test("authenticated YouTube source route returns captions through the injected fetch adapter", async () => {
  const { env } = createTestEnv();
  const bootstrap = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "youtube-import@aci.local",
        password: "strong-owner-passphrase-123",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(bootstrap.status, 201);
  const { session_token: token } = await bootstrap.json() as { session_token: string };
  const fakeFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/oembed?")) return new Response(JSON.stringify({
      title: "ACI research source",
      author_name: "ACI channel",
      author_url: "https://www.youtube.com/@aci",
      thumbnail_url: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg",
      provider_name: "YouTube",
    }), { status: 200, headers: { "content-type": "application/json" } });
    return new Response("WEBVTT\\n\\n00:00:01.000 --> 00:00:03.000\\nCaption evidence.\\n", { status: 200 });
  };
  const response = await handleWorkerRequest(
    new Request("https://aci.example.workers.dev/v1/media/youtube/source", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://youtu.be/abcdefghijk", language: "en" }),
    }),
    env,
    fakeFetch
  );
  assert.equal(response.status, 200);
  const body = await response.json() as { title: string; transcript_status: string; transcript: string | null };
  assert.equal(body.title, "ACI research source");
  assert.equal(body.transcript_status, "available");
  assert.ok(body.transcript?.includes("Caption evidence."));
});
