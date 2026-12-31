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
import { createTestEnv } from "./helpers/sqliteD1.js";

test("isSafeHttpsUrl blocks extended SSRF vectors and non-443 ports", () => {
  assert.equal(isSafeHttpsUrl("https://upload.wikimedia.org/wikipedia/commons/a/a.jpg"), "https://upload.wikimedia.org/wikipedia/commons/a/a.jpg");
  assert.equal(isSafeHttpsUrl("https://upload.wikimedia.org:443/a.jpg"), "https://upload.wikimedia.org/a.jpg");

  const blocked = [
    "http://upload.wikimedia.org/a.jpg",
    "HtTp://upload.wikimedia.org/a.jpg",
    "FiLe:///etc/passwd",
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
    "https://[0000::1]/a.jpg",
    "https://[0:0:0:0:0:0:0:1]/a.jpg",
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
    if (u.includes("www.loc.gov/photos/")) {
      return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("Not Found", { status: 404 });
  };

  const result = await searchPublicImages(env.DB, {
    query: "Windhoek skyline",
    limit: 6,
    source: "all",
    fetchImpl: mockFetch,
  });

  assert.deepEqual(result.providers_queried, ["openverse", "wikimedia", "loc"]);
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


test("non_wikipedia image search skips Wikimedia and falls back to NASA and Library of Congress", async () => {
  const { env } = createTestEnv();
  const providers: string[] = [];
  const mockFetch: typeof fetch = async (input) => {
    const u = String(input);
    if (u.includes("api.openverse.org")) {
      providers.push("openverse");
      return new Response(JSON.stringify({ results: [{
        id: "wm-mirror-1", title: "Wikimedia mirrored nebula",
        url: "https://upload.wikimedia.org/wikipedia/commons/nebula.jpg",
        thumbnail: "https://upload.wikimedia.org/wikipedia/commons/thumb/nebula.jpg",
        foreign_landing_url: "https://commons.wikimedia.org/wiki/File:Nebula.jpg",
        source: "Wikimedia Commons", license: "cc0", license_version: "1.0"
      }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("images-api.nasa.gov")) {
      providers.push("nasa");
      return new Response(JSON.stringify({ collection: { items: [{
        data: [{ nasa_id: "nebula-1", title: "Nebula from NASA", center: "NASA" }],
        links: [{ rel: "preview", href: "https://images-assets.nasa.gov/image/nebula-1/nebula.jpg" }]
      }] } }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("www.loc.gov/photos/")) {
      providers.push("loc");
      return new Response(JSON.stringify({ results: [{
        id: "https://www.loc.gov/item/nebula-2/", title: "Nebula archive image",
        image_url: ["https://tile.loc.gov/storage-services/nebula-small.jpg", "https://tile.loc.gov/storage-services/nebula-large.jpg"]
      }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("commons.wikimedia.org")) throw new Error("Wikimedia must not be queried");
    return new Response("Not found", { status: 404 });
  };
  const result = await searchPublicImages(env.DB, {
    query: "space nebula", limit: 6, source: "non_wikipedia", fetchImpl: mockFetch,
  });
  assert.deepEqual(result.providers_queried, ["openverse", "nasa", "loc"]);
  assert.equal(result.candidates.length, 2);
  assert.ok(result.candidates.every((item) => item.provider !== "wikimedia"));
  assert.ok(providers.includes("nasa") && providers.includes("loc"));
});


test("chat image retrieval honors a request to exclude Wikipedia and removes exclusion words from the search query", async () => {
  const { env } = createTestEnv();
  const snapshot = await buildDynamicCapabilitySnapshot(env, "owner-1");
  const providers: string[] = [];
  let searchedQuery = "";
  const mockFetch: typeof fetch = async (input) => {
    const u = String(input);
    const parsed = new URL(u);
    if (u.includes("api.openverse.org")) {
      providers.push("openverse");
      searchedQuery = parsed.searchParams.get("q") ?? "";
      return new Response("Rate limited", { status: 429 });
    }
    if (u.includes("images-api.nasa.gov")) {
      providers.push("nasa");
      return new Response(JSON.stringify({ collection: { items: [{
        data: [{ nasa_id: "nebula-chat-1", title: "NASA Nebula" }],
        links: [{ rel: "preview", href: "https://images-assets.nasa.gov/image/nebula-chat-1/nebula.jpg" }]
      }] } }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("www.loc.gov/photos/")) {
      providers.push("loc");
      return new Response(JSON.stringify({ results: [{
        id: "https://www.loc.gov/item/nebula-chat-2/", title: "Archive Nebula",
        image_url: ["https://tile.loc.gov/storage-services/nebula-chat-small.jpg", "https://tile.loc.gov/storage-services/nebula-chat-large.jpg"]
      }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("commons.wikimedia.org")) throw new Error("Wikimedia must not be queried");
    return new Response("Not found", { status: 404 });
  };
  const result = await routeAndExecuteChatTools({
    env, ownerId: "owner-1",
    prompt: "Find me a photo of space nebula, not from Wikipedia",
    snapshot, fetchImpl: mockFetch,
  });
  assert.equal(result.retrievedImages.length, 2);
  assert.deepEqual(providers, ["openverse", "nasa", "loc"]);
  assert.equal(searchedQuery, "space nebula");
  assert.ok(result.retrievedImages.every((image) => image.provider !== "wikimedia"));
});
