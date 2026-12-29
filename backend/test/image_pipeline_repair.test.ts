import assert from "node:assert/strict";
import test from "node:test";
import { buildDynamicCapabilitySnapshot } from "../src/ai/capability-registry.js";
import { routeAndExecuteChatTools } from "../src/ai/chat-tool-router.js";
import {
  fetchSafeImageAsBase64,
  isRenderableRasterImageUrl,
  isSafeHttpsUrl,
  searchPublicImages,
} from "../src/integrations/image-search.js";
import { handleWorkerRequest } from "../src/index.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

test("isSafeHttpsUrl blocks extended SSRF vectors and non-443 ports", () => {
  assert.equal(isSafeHttpsUrl("https://upload.wikimedia.org/wikipedia/commons/a/a.jpg"), "https://upload.wikimedia.org/wikipedia/commons/a/a.jpg");
  assert.equal(isSafeHttpsUrl("https://upload.wikimedia.org:443/a.jpg"), "https://upload.wikimedia.org/a.jpg");

  const blocked = [
    "http://upload.wikimedia.org/a.jpg",
    "https://user:pass@upload.wikimedia.org/a.jpg",
    "https://upload.wikimedia.org:8080/a.jpg",
    "https://foo.localhost/a.jpg",
    "https://internal.local/a.jpg",
    "https://100.64.0.1/a.jpg",
    "https://100.127.255.254/a.jpg",
    "https://127.0.0.1/a.jpg",
    "https://169.254.169.254/latest/meta-data/",
    "https://[::]/a.jpg",
    "https://[::1]/a.jpg",
    "https://[::ffff:127.0.0.1]/a.jpg",
    "https://2130706433/a.jpg",
    "https://0x7f000001/a.jpg",
  ];
  for (const url of blocked) {
    assert.equal(isSafeHttpsUrl(url), null, `Expected SSRF block for ${url}`);
  }
});

test("isRenderableRasterImageUrl rejects SVG, TIFF, PDF, DJVU, and XCF formats", () => {
  assert.equal(isRenderableRasterImageUrl("https://cdn.example.org/photo.jpg", "image/jpeg"), true);
  assert.equal(isRenderableRasterImageUrl("https://cdn.example.org/photo.webp", "image/webp"), true);
  assert.equal(isRenderableRasterImageUrl("https://cdn.example.org/icon.svg", "image/svg+xml"), false);
  assert.equal(isRenderableRasterImageUrl("https://cdn.example.org/icon.SVG?v=1"), false);
  assert.equal(isRenderableRasterImageUrl("https://cdn.example.org/scan.tiff", "image/tiff"), false);
  assert.equal(isRenderableRasterImageUrl("https://cdn.example.org/doc.pdf", "application/pdf"), false);
  assert.equal(isRenderableRasterImageUrl("https://cdn.example.org/page.djvu"), false);
  assert.equal(isRenderableRasterImageUrl("https://cdn.example.org/art.xcf"), false);
  assert.equal(isRenderableRasterImageUrl("https://cdn.example.org/image", "text/html"), false);
});

test("fetchSafeImageAsBase64 blocks unsafe 302 redirects and permits safe public HTTPS redirects", async () => {
  const fetchedUrls: string[] = [];
  const mockFetch: typeof fetch = async (input) => {
    const u = String(input);
    fetchedUrls.push(u);
    if (u === "https://cdn.example.org/start.png") {
      return new Response("", {
        status: 302,
        headers: { Location: "http://169.254.169.254/latest/meta-data/" },
      });
    }
    throw new Error(`Unsafe redirect target should never be fetched: ${u}`);
  };

  await assert.rejects(
    () => fetchSafeImageAsBase64("https://cdn.example.org/start.png", mockFetch),
    /safety verification/i
  );
  assert.deepEqual(fetchedUrls, ["https://cdn.example.org/start.png"]);

  const fetchedPrivateIpv6: string[] = [];
  const mockFetchIpv6: typeof fetch = async (input) => {
    const u = String(input);
    fetchedPrivateIpv6.push(u);
    return new Response("", {
      status: 302,
      headers: { Location: "https://127.0.0.1/secret.png" },
    });
  };
  await assert.rejects(
    () => fetchSafeImageAsBase64("https://cdn.example.org/start2.png", mockFetchIpv6),
    /safety verification/i
  );
  assert.deepEqual(fetchedPrivateIpv6, ["https://cdn.example.org/start2.png"]);

  const safeHops: string[] = [];
  const mockSafeRedirect: typeof fetch = async (input) => {
    const u = String(input);
    safeHops.push(u);
    if (u === "https://commons.wikimedia.org/redirect.jpg") {
      return new Response("", {
        status: 302,
        headers: { Location: "https://upload.wikimedia.org/final.jpg" },
      });
    }
    return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
      status: 200,
      headers: { "Content-Type": "image/jpeg" },
    });
  };
  const ok = await fetchSafeImageAsBase64("https://commons.wikimedia.org/redirect.jpg", mockSafeRedirect);
  assert.equal(ok.safeUrl, "https://upload.wikimedia.org/final.jpg");
  assert.equal(ok.mimeType, "image/jpeg");
  assert.deepEqual(safeHops, [
    "https://commons.wikimedia.org/redirect.jpg",
    "https://upload.wikimedia.org/final.jpg",
  ]);
});

test("searchPublicImages handles Openverse 429 with Wikimedia fallback, filters SVG/TIFF, and reports partial warnings", async () => {
  const { env } = createTestEnv();
  const mockFetch: typeof fetch = async (input) => {
    const u = String(input);
    if (u.includes("api.openverse.org")) {
      return new Response("Too Many Requests", {
        status: 429,
        headers: { "Retry-After": "30" },
      });
    }
    if (u.includes("commons.wikimedia.org")) {
      assert.ok(u.includes("iiprop=url%7Csize%7Cmime%7Cextmetadata"));
      return new Response(
        JSON.stringify({
          query: {
            pages: {
              "1": {
                pageid: 1,
                title: "File:Vector_diagram.svg",
                imageinfo: [
                  {
                    url: "https://upload.wikimedia.org/wikipedia/commons/v/vector.svg",
                    descriptionurl: "https://commons.wikimedia.org/wiki/File:Vector_diagram.svg",
                    mime: "image/svg+xml",
                    width: 800,
                    height: 600,
                    extmetadata: { LicenseShortName: { value: "CC0" } },
                  },
                ],
              },
              "2": {
                pageid: 2,
                title: "File:Windhoek_skyline.jpg",
                imageinfo: [
                  {
                    url: "https://upload.wikimedia.org/wikipedia/commons/w/windhoek.jpg",
                    thumburl: "https://upload.wikimedia.org/wikipedia/commons/thumb/w/windhoek.jpg",
                    descriptionurl: "https://commons.wikimedia.org/wiki/File:Windhoek_skyline.jpg",
                    mime: "image/jpeg",
                    width: 1200,
                    height: 800,
                    extmetadata: {
                      LicenseShortName: { value: "CC BY 4.0" },
                      Artist: { value: "Jane Photographer" },
                    },
                  },
                ],
              },
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response("Not Found", { status: 404 });
  };

  const result = await searchPublicImages(env.DB, {
    query: "Windhoek skyline",
    limit: 6,
    source: "all",
    fetchImpl: mockFetch,
  });

  assert.deepEqual(result.providers_queried, ["openverse", "wikimedia", "nasa", "loc"]);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0]?.title, "Windhoek_skyline.jpg");
  assert.ok(result.warnings.some((w) => w.includes("429") && w.includes("30s")));
});

test("searchPublicImages surfaces invalid JSON error honestly without crashing", async () => {
  const { env } = createTestEnv();
  const mockFetch: typeof fetch = async () =>
    new Response("<html>not json</html>", {
      status: 200,
      headers: { "Content-Type": "text/html" },
    });

  const result = await searchPublicImages(env.DB, {
    query: "coffee beans",
    source: "openverse",
    fetchImpl: mockFetch,
  });

  assert.equal(result.candidates.length, 0);
  assert.ok(result.warnings.some((w) => /invalid json/i.test(w)));
});

test("chat tool router handles verb-less photo queries, capability+subject queries, partial warnings, and missing subject", async () => {
  const { env } = createTestEnv();
  const snapshot = await buildDynamicCapabilitySnapshot(env, "owner-1");
  const queriesSeen: string[] = [];

  const mockFetch: typeof fetch = async (input) => {
    const u = String(input);
    const parsed = new URL(u);
    if (u.includes("api.openverse.org")) {
      queriesSeen.push(parsed.searchParams.get("q") ?? "");
      return new Response("Rate limited", { status: 429, headers: { "Retry-After": "12" } });
    }
    if (u.includes("commons.wikimedia.org")) {
      return new Response(
        JSON.stringify({
          query: {
            pages: {
              "42": {
                pageid: 42,
                title: "File:Windhoek_Namibia.jpg",
                imageinfo: [
                  {
                    url: "https://upload.wikimedia.org/wikipedia/commons/w/windhoek_na.jpg",
                    thumburl: "https://upload.wikimedia.org/wikipedia/commons/thumb/w/windhoek_na.jpg",
                    descriptionurl: "https://commons.wikimedia.org/wiki/File:Windhoek_Namibia.jpg",
                    mime: "image/jpeg",
                    width: 1024,
                    height: 683,
                    extmetadata: { LicenseShortName: { value: "CC BY-SA 4.0" } },
                  },
                ],
              },
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response("Not found", { status: 404 });
  };

  // Verb-less direct query
  const verbless = await routeAndExecuteChatTools({
    env,
    ownerId: "owner-1",
    prompt: "photos of Windhoek Namibia",
    snapshot,
    fetchImpl: mockFetch,
  });
  assert.equal(verbless.retrievedImages.length, 1);
  assert.ok(queriesSeen[0]?.toLowerCase().includes("windhoek namibia"));
  assert.ok(verbless.warnings.some((w) => w.includes("429")));

  // Question form with concrete subject ("can you show me a sunset photo")
  const withSubject = await routeAndExecuteChatTools({
    env,
    ownerId: "owner-1",
    prompt: "can you show me a sunset photo",
    snapshot,
    fetchImpl: mockFetch,
  });
  assert.equal(withSubject.retrievedImages.length, 1);
  assert.ok(queriesSeen[1]?.toLowerCase().includes("sunset"));

  // Search request with missing subject reports honestly instead of silent skip
  const missingSubject = await routeAndExecuteChatTools({
    env,
    ownerId: "owner-1",
    prompt: "show me images",
    snapshot,
    fetchImpl: mockFetch,
  });
  assert.equal(missingSubject.retrievedImages.length, 0);
  assert.ok(
    missingSubject.toolInvocations.some(
      (t) => t.tool === "images.search" && t.error_code === "IMAGE_QUERY_MISSING"
    )
  );
});


test("all image searches query both providers even when Openverse already fills the requested limit", async () => {
  const { env } = createTestEnv();
  const called = new Set<string>();
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("api.openverse.org")) {
      called.add("openverse");
      return new Response(JSON.stringify({
        results: [{
          id: "openverse-1",
          title: "Namibia desert landscape",
          url: "https://images.example.org/namibia.jpg",
          thumbnail: "https://images.example.org/namibia-thumb.jpg",
          foreign_landing_url: "https://openverse.example.org/image/1",
          license: "cc0",
          width: 1200,
          height: 800,
          tags: [{ name: "Namibia" }, { name: "desert" }],
        }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.includes("commons.wikimedia.org")) {
      called.add("wikimedia");
      return new Response(JSON.stringify({ query: { pages: {
        "2": {
          pageid: 2,
          title: "File:Namibia_desert.jpg",
          imageinfo: [{
            url: "https://upload.wikimedia.org/wikipedia/commons/n/namibia-desert.jpg",
            thumburl: "https://upload.wikimedia.org/wikipedia/commons/thumb/n/namibia-desert.jpg",
            descriptionurl: "https://commons.wikimedia.org/wiki/File:Namibia_desert.jpg",
            mime: "image/jpeg",
            width: 1200,
            height: 800,
            extmetadata: { LicenseShortName: { value: "CC0" } },
          }],
        },
      } } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("unexpected URL", { status: 404 });
  };

  const result = await searchPublicImages(env.DB, {
    query: "Namibia desert landscape",
    limit: 2,
    source: "all",
    fetchImpl: mockFetch,
  });

  assert.deepEqual(result.providers_queried, ["openverse", "wikimedia", "nasa", "loc"]);
  assert.deepEqual([...called].sort(), ["openverse", "wikimedia"]);
  assert.equal(result.candidates.length, 2);
  assert.deepEqual(new Set(result.candidates.map((candidate) => candidate.provider)), new Set(["openverse", "wikimedia"]));
});


test("all image searches include NASA alongside Openverse and Wikimedia", async () => {
  const { env } = createTestEnv();
  const called = new Set<string>();
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("api.openverse.org")) {
      called.add("openverse");
      return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.includes("commons.wikimedia.org")) {
      called.add("wikimedia");
      return new Response(JSON.stringify({ query: { pages: {} } }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.includes("images-api.nasa.gov/search")) {
      called.add("nasa");
      return new Response(JSON.stringify({ collection: { items: [{
        data: [{ nasa_id: "PIA00001", title: "Earth from space", description: "A view of planet Earth from orbit." }],
        links: [{ rel: "preview", href: "https://images-assets.nasa.gov/image/PIA00001/PIA00001~thumb.jpg" }]
      }] } }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("unexpected URL", { status: 404 });
  };
  const result = await searchPublicImages(env.DB, { query: "Earth from space", limit: 6, source: "all", fetchImpl: mockFetch });
  assert.deepEqual([...called].sort(), ["nasa", "openverse", "wikimedia"]);
  assert.ok(result.providers_queried.includes("nasa"));
  assert.ok(result.candidates.some((candidate) => candidate.provider === "nasa" && candidate.source_name === "NASA Image and Video Library"));
});


test("all image searches include Library of Congress as a fourth independent provider", async () => {
  const { env } = createTestEnv();
  const called = new Set<string>();
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("api.openverse.org")) {
      called.add("openverse");
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    }
    if (url.includes("commons.wikimedia.org")) {
      called.add("wikimedia");
      return new Response(JSON.stringify({ query: { pages: {} } }), { status: 200 });
    }
    if (url.includes("images-api.nasa.gov/search")) {
      called.add("nasa");
      return new Response(JSON.stringify({ collection: { items: [] } }), { status: 200 });
    }
    if (url.includes("www.loc.gov/photos/")) {
      called.add("loc");
      return new Response(JSON.stringify({ results: [{
        id: "http://www.loc.gov/item/2017871234/",
        title: "Namibia landscape archival photograph",
        image_url: [
          "//cdn.loc.gov/service/pnp/example_thumb.jpg",
          "//cdn.loc.gov/service/pnp/example_large.jpg#h=1024&w=1600"
        ],
        rights_information: ["No known restrictions on publication"],
        contributor_names: ["Library of Congress"],
        description: ["Namibia landscape photograph"]
      }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("unexpected URL " + url, { status: 404 });
  };
  const result = await searchPublicImages(env.DB, {
    query: "Namibia landscape",
    limit: 8,
    source: "all",
    fetchImpl: mockFetch
  });
  assert.deepEqual([...called].sort(), ["loc", "nasa", "openverse", "wikimedia"]);
  assert.ok(result.providers_queried.includes("loc"));
  const candidate = result.candidates.find((item) => item.provider === "loc");
  assert.ok(candidate);
  assert.equal(candidate?.source_page_url, "https://www.loc.gov/item/2017871234/");
  assert.equal(candidate?.thumbnail_url, "https://cdn.loc.gov/service/pnp/example_thumb.jpg");
  assert.equal(candidate?.original_url, "https://cdn.loc.gov/service/pnp/example_large.jpg#h=1024&w=1600");
  assert.equal(candidate?.width, 1600);
  assert.equal(candidate?.height, 1024);
  assert.equal(candidate?.creator, "Library of Congress");
  assert.equal(candidate?.commercial_friendly, false, "No known restrictions on publication is not itself a commercial license grant.");
});

test("Library of Congress rights are not assumed commercial when rights are unclear", async () => {
  const { env } = createTestEnv();
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("www.loc.gov/photos/")) {
      return new Response(JSON.stringify({ results: [{
        id: "https://www.loc.gov/item/123/",
        title: "Unclear rights image",
        image_url: ["https://cdn.loc.gov/image.jpg"],
        rights: "Rights status not evaluated"
      }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ results: [] }), { status: 200 });
  };
  const result = await searchPublicImages(env.DB, {
    query: "archival image",
    source: "loc",
    license: "commercial",
    fetchImpl: mockFetch
  });
  assert.equal(result.candidates.length, 0);
});


test("image provider callback emits results as each independent provider completes", async () => {
  const { env } = createTestEnv();
  const completed: string[] = [];
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    const delay = url.includes("api.openverse.org") ? 45 :
      url.includes("commons.wikimedia.org") ? 15 :
      url.includes("images-api.nasa.gov") ? 25 : 5;
    await new Promise((resolve) => setTimeout(resolve, delay));
    if (url.includes("api.openverse.org")) return new Response(JSON.stringify({ results: [] }), { status: 200 });
    if (url.includes("commons.wikimedia.org")) return new Response(JSON.stringify({ query: { pages: {} } }), { status: 200 });
    if (url.includes("images-api.nasa.gov")) return new Response(JSON.stringify({ collection: { items: [] } }), { status: 200 });
    if (url.includes("www.loc.gov/photos/")) return new Response(JSON.stringify({ results: [] }), { status: 200 });
    return new Response("unexpected URL", { status: 404 });
  };
  const result = await searchPublicImages(env.DB, {
    query: "Namibia landscape",
    source: "all",
    bypassCache: true,
    fetchImpl: mockFetch,
    onProviderResult: (event) => completed.push(event.provider),
  });
  assert.equal(completed.length, 4);
  assert.equal(new Set(completed).size, 4);
  assert.notEqual(completed[0], "openverse", "fast provider results should be emitted before slower providers finish");
  assert.equal(result.providers_queried.length, 4);
});


test("image deduplication ignores tracking parameters and fragments", async () => {
  const { env } = createTestEnv();
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("api.openverse.org")) return new Response(JSON.stringify({ results: [{
      id: "ov-track",
      title: "Namibia desert landscape",
      url: "https://cdn.example.org/namibia.jpg?utm_source=openverse#preview",
      thumbnail: "https://cdn.example.org/namibia-thumb.jpg",
      foreign_landing_url: "https://openverse.example.org/item",
      license: "cc0",
      width: 1200,
      height: 800,
      tags: [{ name: "Namibia" }, { name: "desert" }]
    }] }), { status: 200 });
    if (url.includes("commons.wikimedia.org")) return new Response(JSON.stringify({ query: { pages: {
      "3": { pageid: 3, title: "File:Namibia_desert.jpg", imageinfo: [{
        url: "https://cdn.example.org/namibia.jpg",
        thumburl: "https://cdn.example.org/namibia-thumb.jpg",
        descriptionurl: "https://commons.wikimedia.org/wiki/File:Namibia_desert.jpg",
        mime: "image/jpeg", width: 1200, height: 800,
        extmetadata: { LicenseShortName: { value: "CC0" } }
      }] }
    } } }), { status: 200 });
    if (url.includes("images-api.nasa.gov")) return new Response(JSON.stringify({ collection: { items: [] } }), { status: 200 });
    if (url.includes("www.loc.gov/photos/")) return new Response(JSON.stringify({ results: [] }), { status: 200 });
    return new Response("unexpected URL", { status: 404 });
  };
  const result = await searchPublicImages(env.DB, {
    query: "Namibia desert landscape",
    source: "all",
    bypassCache: true,
    fetchImpl: mockFetch
  });
  assert.equal(result.candidates.filter((candidate) => candidate.original_url.includes("namibia.jpg")).length, 1);
});


test("authenticated progressive image search endpoint streams provider and completion events", async () => {
  const { env } = createTestEnv();
  const bootstrap = await handleWorkerRequest(new Request("https://aci.example.workers.dev/v1/owner/bootstrap", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "image-stream@aci.local",
      password: "strong-owner-passphrase-123",
      bootstrap_secret: env.ACI_BOOTSTRAP_SECRET
    })
  }), env);
  assert.equal(bootstrap.status, 201);
  const session = await bootstrap.json() as { session_token: string };
  const response = await handleWorkerRequest(new Request(
    "https://aci.example.workers.dev/v1/images/search/stream?q=Namibia%20landscape&source=loc",
    { headers: { Authorization: "Bearer " + session.session_token } }
  ), env, async (input) => {
    assert.ok(String(input).includes("www.loc.gov/photos/"));
    return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
  const streamText = await response.text();
  assert.match(streamText, /event: provider/);
  assert.match(streamText, /"provider":"loc"/);
  assert.match(streamText, /event: complete/);
});


test("commercial image filter accepts explicit CC BY and rejects vague attribution text", async () => {
  const { env } = createTestEnv();
  const mockFetch: typeof fetch = async (input) => {
    if (String(input).includes("api.openverse.org")) return new Response(JSON.stringify({ results: [
      { id: "ccby", title: "Clear CC BY photo", url: "https://img.example.org/ccby.jpg", thumbnail: "https://img.example.org/ccby-thumb.jpg", foreign_landing_url: "https://openverse.example.org/ccby", license: "cc-by-4.0" },
      { id: "vague", title: "Library attribution photo", url: "https://img.example.org/vague.jpg", thumbnail: "https://img.example.org/vague-thumb.jpg", foreign_landing_url: "https://openverse.example.org/vague", license: "Library of Congress" },
      { id: "nc", title: "Noncommercial photo", url: "https://img.example.org/nc.jpg", thumbnail: "https://img.example.org/nc-thumb.jpg", foreign_landing_url: "https://openverse.example.org/nc", license: "cc-by-nc-4.0" }
    ] }), { status: 200 });
    return new Response("unexpected URL", { status: 404 });
  };
  const result = await searchPublicImages(env.DB, {
    query: "clear CC BY photo",
    source: "openverse",
    license: "commercial",
    bypassCache: true,
    fetchImpl: mockFetch
  });
  assert.deepEqual(result.candidates.map((candidate) => candidate.id), ["ov_ccby"]);
});


test("NASA media is not represented as commercially cleared without item-level license evidence", async () => {
  const { env } = createTestEnv();
  let called = false;
  const result = await searchPublicImages(env.DB, {
    query: "Apollo mission",
    source: "nasa",
    license: "commercial",
    bypassCache: true,
    fetchImpl: async () => {
      called = true;
      return new Response(JSON.stringify({ collection: { items: [] } }), { status: 200 });
    }
  });
  assert.equal(called, false);
  assert.equal(result.candidates.length, 0);
});
