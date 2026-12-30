export type ImageLicenseFilter = "all" | "commercial" | "public_domain";
export type ImageSourceFilter = "all" | "non_wikipedia" | "openverse" | "wikimedia" | "nasa" | "loc";

export interface ImageSearchCandidate {
  id: string;
  title: string;
  thumbnail_url: string;
  original_url: string;
  source_page_url: string;
  source_name: string;
  provider: "openverse" | "wikimedia" | "nasa" | "loc";
  creator: string | null;
  license: string;
  license_url: string | null;
  attribution: string;
  width: number | null;
  height: number | null;
  aspect_ratio?: string | null;
  tags: string[];
  commercial_friendly: boolean;
  relevance_score: number;
}

export interface ImageSearchResult {
  query: string;
  license_filter: ImageLicenseFilter;
  source_filter: ImageSourceFilter;
  page?: number;
  has_more?: boolean;
  cached: boolean;
  cache_age_seconds: number;
  providers_queried: string[];
  warnings: string[];
  candidates: ImageSearchCandidate[];
  fetched_at: number;
}

const IMAGE_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const FETCH_TIMEOUT_MS = 10_000;
const MAX_DOWNLOAD_BYTES = 4 * 1024 * 1024; // 4 MB safety cap

const MAX_REDIRECT_HOPS = 3;

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /\.localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^0\./,
  /^\[?::\]?$/,
  /^\[?::1\]?$/,
  /^\[?::ffff:/i,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /^\[?fd/i,
  /^(?:0x[0-9a-f]+|\d+)$/i,
];

const UNRENDERABLE_MIME_TYPES = new Set([
  "image/svg+xml",
  "image/tiff",
  "image/x-tiff",
  "image/vnd.djvu",
  "image/x-djvu",
  "image/x-xcf",
  "application/pdf",
]);

const UNRENDERABLE_EXTENSION_RE = /\.(svgz?|tiff?|pdf|djvu|xcf)(?:$|[?#])/i;

export function isSafeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== "443") return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || (!host.includes(".") && !host.includes(":"))) return null;
    if (host.startsWith("[") && host.endsWith("]")) {
      const inner = host.slice(1, -1);
      if (inner === "::" || inner === "::1" || inner.startsWith("::ffff:")) return null;
    }
    if (PRIVATE_HOST_PATTERNS.some((re) => re.test(host))) return null;
    if (host === "metadata.google.internal") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isRenderableRasterImageUrl(
  rawUrl: string | null | undefined,
  mimeType?: string | null
): boolean {
  if (!rawUrl) return false;
  if (mimeType) {
    const normalizedMime = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
    if (normalizedMime) {
      if (UNRENDERABLE_MIME_TYPES.has(normalizedMime)) return false;
      if (!normalizedMime.startsWith("image/")) return false;
    }
  }
  try {
    const parsed = new URL(rawUrl);
    if (UNRENDERABLE_EXTENSION_RE.test(parsed.pathname)) return false;
  } catch {
    return false;
  }
  return true;
}

function isCommercialLicense(license: string): boolean {
  const lower = license.trim().toLowerCase();
  if (!lower) return false;
  if (lower.includes("-nc") || lower.includes("noncommercial") || lower.includes("non-commercial")) {
    return false;
  }
  return (
    lower.includes("cc0") ||
    lower.includes("pdm") ||
    lower.includes("public domain") ||
    lower.includes("by") ||
    lower === "public_domain"
  );
}

function isPublicDomainLicense(license: string): boolean {
  const lower = license.trim().toLowerCase();
  return lower.includes("cc0") || lower.includes("pdm") || lower.includes("public domain");
}

function matchesLicenseFilter(license: string, filter: ImageLicenseFilter): boolean {
  if (filter === "all") return true;
  if (filter === "public_domain") return isPublicDomainLicense(license);
  return isCommercialLicense(license);
}

function computeRelevanceScore(
  query: string,
  title: string,
  tags: string[],
  width: number | null,
  height: number | null,
  license: string
): number {
  const qTokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  const titleLower = title.toLowerCase();
  const tagText = tags.join(" ").toLowerCase();
  let score = 10;

  for (const token of qTokens) {
    if (titleLower.includes(token)) score += 20;
    if (tagText.includes(token)) score += 8;
  }

  if (width && height) {
    const area = width * height;
    if (area >= 800 * 600) score += 12;
    else if (area >= 400 * 300) score += 6;
    const ratio = width / Math.max(1, height);
    if (ratio >= 0.5 && ratio <= 2.4) score += 4;
  }

  if (isPublicDomainLicense(license)) score += 10;
  else if (isCommercialLicense(license)) score += 6;

  return score;
}

function isWikimediaHostedUrl(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return host === "wikipedia.org" || host.endsWith(".wikipedia.org") ||
      host === "wikimedia.org" || host.endsWith(".wikimedia.org");
  } catch {
    return false;
  }
}

function isExcludedWikipediaCandidate(candidate: ImageSearchCandidate): boolean {
  return candidate.provider === "wikimedia" ||
    /wikipedia|wikimedia/i.test(candidate.source_name) ||
    [candidate.original_url, candidate.thumbnail_url, candidate.source_page_url].some(isWikimediaHostedUrl);
}

function computeAspectRatioLabel(width: number | null, height: number | null): string | null {
  if (!width || !height || width <= 0 || height <= 0) return null;
  const r = width / height;
  if (Math.abs(r - 1) < 0.08) return "1:1";
  if (Math.abs(r - 16 / 9) < 0.12) return "16:9";
  if (Math.abs(r - 4 / 3) < 0.1) return "4:3";
  if (Math.abs(r - 3 / 2) < 0.1) return "3:2";
  if (Math.abs(r - 9 / 16) < 0.1) return "9:16";
  if (Math.abs(r - 3 / 4) < 0.1) return "3:4";
  return `${r.toFixed(2)}:1`;
}

function describeHttpFailure(resp: Response): string {
  if (resp.status === 429) {
    const retryAfter = resp.headers.get("retry-after")?.trim();
    return retryAfter ? `HTTP 429 rate limited (retry after ${retryAfter}s)` : "HTTP 429 rate limited";
  }
  if (resp.status === 403) {
    return "HTTP 403 access denied";
  }
  if (resp.status >= 500) {
    return `HTTP ${resp.status} upstream server error`;
  }
  return `HTTP ${resp.status}`;
}

async function fetchWithSafeRedirects(
  initialUrl: string,
  fetchImpl: typeof fetch,
  init: Omit<RequestInit, "redirect" | "signal">,
  signal: AbortSignal
): Promise<{ response: Response; finalUrl: string }> {
  let currentUrl = isSafeHttpsUrl(initialUrl);
  if (!currentUrl) {
    throw new Error("Only safe public HTTPS image URLs are allowed.");
  }

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const resp = await fetchImpl(currentUrl, {
      ...init,
      redirect: "manual",
      signal,
    });
    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get("location")?.trim();
      if (!location) {
        throw new Error(`Redirect response (${resp.status}) missing Location header.`);
      }
      if (hop === MAX_REDIRECT_HOPS) {
        throw new Error("Too many redirects while fetching remote resource.");
      }
      let resolved: string;
      try {
        resolved = new URL(location, currentUrl).toString();
      } catch {
        throw new Error("Invalid redirect URL.");
      }
      const safeNext = isSafeHttpsUrl(resolved);
      if (!safeNext) {
        throw new Error("Redirected URL failed safety verification.");
      }
      currentUrl = safeNext;
      continue;
    }
    if (resp.url && !isSafeHttpsUrl(resp.url)) {
      throw new Error("Redirected URL failed safety verification.");
    }
    return {
      response: resp,
      finalUrl: resp.url && isSafeHttpsUrl(resp.url) ? resp.url : currentUrl,
    };
  }

  throw new Error("Too many redirects while fetching remote resource.");
}

async function fetchJsonWithTimeout(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs = FETCH_TIMEOUT_MS
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { response: resp } = await fetchWithSafeRedirects(
      url,
      fetchImpl,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": "ACI-Android/1.2 (+https://github.com/stassenaci-byte/ACI)",
        },
      },
      controller.signal
    );
    if (!resp.ok) {
      throw new Error(describeHttpFailure(resp));
    }
    const rawText = await resp.text();
    if (!rawText.trim()) {
      throw new Error("Empty JSON response");
    }
    try {
      return JSON.parse(rawText);
    } catch {
      throw new Error("Invalid JSON response");
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

interface OpenverseResult {
  id?: string;
  title?: string;
  url?: string;
  thumbnail?: string;
  foreign_landing_url?: string;
  creator?: string | null;
  license?: string;
  license_version?: string | null;
  license_url?: string | null;
  attribution?: string | null;
  width?: number | null;
  height?: number | null;
  source?: string | null;
  provider?: string | null;
  tags?: Array<{ name?: string }>;
}

async function searchOpenverse(
  query: string,
  limit: number,
  licenseFilter: ImageLicenseFilter,
  fetchImpl: typeof fetch
): Promise<ImageSearchCandidate[]> {
  const params = new URLSearchParams({
    q: query,
    page_size: String(Math.min(20, Math.max(6, limit * 2))),
    mature: "false",
  });
  if (licenseFilter === "commercial") {
    params.set("license_type", "commercial");
  } else if (licenseFilter === "public_domain") {
    params.set("license", "cc0,pdm");
  }

  const endpoint = `https://api.openverse.org/v1/images/?${params.toString()}`;
  const json = (await fetchJsonWithTimeout(endpoint, fetchImpl)) as {
    results?: OpenverseResult[];
  };
  const results = Array.isArray(json?.results) ? json.results : [];
  const out: ImageSearchCandidate[] = [];

  for (const item of results) {
    const originalUrl = isSafeHttpsUrl(item.url);
    const rawThumb = isSafeHttpsUrl(item.thumbnail);
    const validOriginal = originalUrl && isRenderableRasterImageUrl(originalUrl) ? originalUrl : null;
    const validThumb = rawThumb && isRenderableRasterImageUrl(rawThumb) ? rawThumb : null;
    const finalOriginal = validOriginal ?? validThumb;
    const finalThumb = validThumb ?? validOriginal;
    const sourcePage = isSafeHttpsUrl(item.foreign_landing_url) ?? finalOriginal;
    if (!finalOriginal || !finalThumb || !sourcePage) continue;

    const licenseBase = (item.license ?? "unknown").toUpperCase();
    const license = item.license_version ? `${licenseBase} ${item.license_version}` : licenseBase;
    if (!matchesLicenseFilter(license, licenseFilter)) continue;

    const title = (item.title?.trim() || query).slice(0, 140);
    const tags = Array.isArray(item.tags)
      ? item.tags
          .map((t) => (typeof t?.name === "string" ? t.name.trim() : ""))
          .filter(Boolean)
          .slice(0, 6)
      : [];
    const width = typeof item.width === "number" && item.width > 0 ? Math.round(item.width) : null;
    const height = typeof item.height === "number" && item.height > 0 ? Math.round(item.height) : null;
    const creator = item.creator?.trim() || null;
    const attribution =
      item.attribution?.trim().slice(0, 260) ||
      `${title}${creator ? ` by ${creator}` : ""} (${license}) via ${item.source || "Openverse"}`;

    out.push({
      id: `ov_${item.id ?? crypto.randomUUID()}`,
      title,
      thumbnail_url: finalThumb,
      original_url: finalOriginal,
      source_page_url: sourcePage,
      source_name: (item.source || item.provider || "Openverse").slice(0, 60),
      provider: "openverse",
      creator,
      license,
      license_url: isSafeHttpsUrl(item.license_url),
      attribution,
      width,
      height,
      tags,
      commercial_friendly: isCommercialLicense(license),
      relevance_score: computeRelevanceScore(query, title, tags, width, height, license),
    });
  }

  return out;
}

interface WikimediaPage {
  pageid?: number;
  title?: string;
  imageinfo?: Array<{
    url?: string;
    thumburl?: string;
    descriptionurl?: string;
    mime?: string;
    width?: number;
    height?: number;
    extmetadata?: {
      LicenseShortName?: { value?: string };
      LicenseUrl?: { value?: string };
      Artist?: { value?: string };
      ImageDescription?: { value?: string };
    };
  }>;
}

function stripHtmlTags(raw: string | undefined): string {
  if (!raw) return "";
  return raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

async function searchWikimediaCommons(
  query: string,
  limit: number,
  licenseFilter: ImageLicenseFilter,
  fetchImpl: typeof fetch
): Promise<ImageSearchCandidate[]> {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    generator: "search",
    gsrnamespace: "6",
    gsrlimit: String(Math.min(20, Math.max(6, limit * 2))),
    gsrsearch: `${query} filetype:bitmap`,
    prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata",
    iiurlwidth: "480",
    origin: "*",
  });

  const endpoint = `https://commons.wikimedia.org/w/api.php?${params.toString()}`;
  const json = (await fetchJsonWithTimeout(endpoint, fetchImpl)) as {
    error?: { code?: string; info?: string };
    query?: { pages?: Record<string, WikimediaPage> };
  };

  if (json?.error) {
    throw new Error(json.error.code || json.error.info || "Wikimedia error");
  }

  const pages = Object.values(json?.query?.pages ?? {});
  const out: ImageSearchCandidate[] = [];

  for (const page of pages) {
    const info = page.imageinfo?.[0];
    if (!info) continue;
    const originalUrl = isSafeHttpsUrl(info.url);
    const rawThumb = isSafeHttpsUrl(info.thumburl);
    const validOriginal =
      originalUrl && isRenderableRasterImageUrl(originalUrl, info.mime) ? originalUrl : null;
    const validThumb = rawThumb && isRenderableRasterImageUrl(rawThumb) ? rawThumb : null;
    const finalOriginal = validOriginal ?? validThumb;
    const finalThumb = validThumb ?? validOriginal;
    const sourcePage = isSafeHttpsUrl(info.descriptionurl) ?? finalOriginal;
    if (!finalOriginal || !finalThumb || !sourcePage) continue;

    const meta = info.extmetadata ?? {};
    const license = stripHtmlTags(meta.LicenseShortName?.value) || "Wikimedia Commons";
    if (!matchesLicenseFilter(license, licenseFilter)) continue;

    const title = (page.title?.replace(/^File:/i, "").trim() || query).slice(0, 140);
    const creator = stripHtmlTags(meta.Artist?.value).slice(0, 100) || null;
    const width = typeof info.width === "number" && info.width > 0 ? Math.round(info.width) : null;
    const height = typeof info.height === "number" && info.height > 0 ? Math.round(info.height) : null;

    out.push({
      id: `wm_${page.pageid ?? crypto.randomUUID()}`,
      title,
      thumbnail_url: finalThumb,
      original_url: finalOriginal,
      source_page_url: sourcePage,
      source_name: "Wikimedia Commons",
      provider: "wikimedia",
      creator,
      license,
      license_url: isSafeHttpsUrl(meta.LicenseUrl?.value),
      attribution: `${title}${creator ? ` by ${creator}` : ""} (${license}) via Wikimedia Commons`,
      width,
      height,
      tags: [],
      commercial_friendly: isCommercialLicense(license),
      relevance_score: computeRelevanceScore(query, title, [], width, height, license),
    });
  }

  return out;
}

async function searchNasaImages(
  query: string,
  limit: number,
  page: number,
  licenseFilter: ImageLicenseFilter,
  fetchImpl: typeof fetch
): Promise<ImageSearchCandidate[]> {
  if (!matchesLicenseFilter("Public Domain", licenseFilter)) return [];
  const params = new URLSearchParams({
    q: query,
    media_type: "image",
    page: String(page),
  });
  const endpoint = `https://images-api.nasa.gov/search?${params.toString()}`;
  const json = (await fetchJsonWithTimeout(endpoint, fetchImpl)) as {
    collection?: {
      items?: Array<{
        data?: Array<{
          nasa_id?: string;
          title?: string;
          photographer?: string;
          center?: string;
          keywords?: string[];
        }>;
        links?: Array<{ href?: string; rel?: string; render?: string }>;
      }>;
    };
  };
  const items = Array.isArray(json?.collection?.items) ? json.collection.items : [];
  const out: ImageSearchCandidate[] = [];
  for (const item of items.slice(0, Math.min(20, Math.max(6, limit * 2)))) {
    const meta = item.data?.[0];
    const previewLink = item.links?.find((l) => l.rel === "preview" || l.render === "image");
    const safeUrl = isSafeHttpsUrl(previewLink?.href);
    if (!meta?.nasa_id || !safeUrl || !isRenderableRasterImageUrl(safeUrl)) continue;
    const title = (meta.title?.trim() || meta.nasa_id).slice(0, 140);
    const creator = meta.photographer?.trim() || meta.center?.trim() || "NASA";
    const tags = Array.isArray(meta.keywords) ? meta.keywords.map(String).slice(0, 6) : [];
    const sourcePage = `https://images.nasa.gov/details/${encodeURIComponent(meta.nasa_id)}`;
    out.push({
      id: `nasa_${meta.nasa_id}`,
      title,
      thumbnail_url: safeUrl,
      original_url: safeUrl,
      source_page_url: sourcePage,
      source_name: "NASA Images",
      provider: "nasa",
      creator,
      license: "Public Domain (NASA)",
      license_url: "https://www.nasa.gov/nasa-brand-center/images-and-media/",
      attribution: `${title} by ${creator} (Public Domain) via NASA Images`,
      width: null,
      height: null,
      aspect_ratio: null,
      tags,
      commercial_friendly: true,
      relevance_score: computeRelevanceScore(query, title, tags, null, null, "Public Domain"),
    });
  }
  return out;
}

async function searchLibraryOfCongress(
  query: string,
  limit: number,
  page: number,
  licenseFilter: ImageLicenseFilter,
  fetchImpl: typeof fetch
): Promise<ImageSearchCandidate[]> {
  if (!matchesLicenseFilter("Public Domain", licenseFilter)) return [];
  const params = new URLSearchParams({
    q: query,
    fo: "json",
    c: String(Math.min(20, Math.max(6, limit * 2))),
    sp: String(page),
  });
  const endpoint = `https://www.loc.gov/photos/?${params.toString()}`;
  const json = (await fetchJsonWithTimeout(endpoint, fetchImpl)) as {
    results?: Array<{
      id?: string;
      title?: string;
      url?: string;
      image_url?: string[];
      contributor?: string[];
      subject?: string[];
    }>;
  };
  const results = Array.isArray(json?.results) ? json.results : [];
  const out: ImageSearchCandidate[] = [];
  for (const item of results) {
    const imgs = Array.isArray(item.image_url) ? item.image_url : [];
    const safeImgs = imgs
      .map((u) => isSafeHttpsUrl(u))
      .filter((u): u is string => Boolean(u) && isRenderableRasterImageUrl(u));
    const thumb = safeImgs[0];
    const orig = safeImgs[safeImgs.length - 1] ?? thumb;
    const sourcePage = isSafeHttpsUrl(item.url ?? item.id) ?? orig;
    if (!thumb || !orig || !sourcePage) continue;
    const title = (item.title?.trim() || query).slice(0, 140);
    const creator = item.contributor?.[0]?.trim() || "Library of Congress";
    const tags = Array.isArray(item.subject) ? item.subject.map(String).slice(0, 6) : [];
    out.push({
      id: `loc_${(item.id ?? crypto.randomUUID()).replace(/[^a-zA-Z0-9_-]/g, "_").slice(-36)}`,
      title,
      thumbnail_url: thumb,
      original_url: orig,
      source_page_url: sourcePage,
      source_name: "Library of Congress",
      provider: "loc",
      creator,
      license: "Public Domain / Open Access (LOC)",
      license_url: "https://www.loc.gov/legal/",
      attribution: `${title} (${creator}) via Library of Congress`,
      width: null,
      height: null,
      aspect_ratio: null,
      tags,
      commercial_friendly: true,
      relevance_score: computeRelevanceScore(query, title, tags, null, null, "Public Domain"),
    });
  }
  return out;
}

function buildCacheKey(
  query: string,
  license: ImageLicenseFilter,
  source: ImageSourceFilter,
  page = 1
): string {
  const normalized = query.trim().toLowerCase().replace(/\s+/g, " ");
  return page <= 1
    ? `${source}:${license}:${normalized}`
    : `${source}:${license}:p${page}:${normalized}`;
}

export async function searchPublicImages(
  db: D1Database | undefined,
  options: {
    query: string;
    limit?: number;
    page?: number;
    license?: ImageLicenseFilter;
    source?: ImageSourceFilter;
    bypassCache?: boolean;
    nowMs?: number;
    fetchImpl?: typeof fetch;
  }
): Promise<ImageSearchResult> {
  const query = options.query.trim().slice(0, 160);
  const limit = Math.min(12, Math.max(1, Math.round(options.limit ?? 8)));
  const page = Math.min(10, Math.max(1, Math.round(options.page ?? 1)));
  const licenseFilter: ImageLicenseFilter = options.license ?? "all";
  const sourceFilter: ImageSourceFilter = options.source ?? "all";
  const nowMs = options.nowMs ?? Date.now();
  const fetchImpl = options.fetchImpl ?? fetch;
  const cacheKey = buildCacheKey(query, licenseFilter, sourceFilter, page);

  if (!options.bypassCache && db && typeof db.prepare === "function") {
    const cachedRow = await db
      .prepare(
        `SELECT results_json, source_id, fetched_at, expires_at
         FROM image_search_cache
         WHERE cache_key = ? AND expires_at > ?
         LIMIT 1`
      )
      .bind(cacheKey, nowMs)
      .first<{ results_json: string; source_id: string; fetched_at: number; expires_at: number }>();

    if (cachedRow) {
      try {
        const parsed = JSON.parse(cachedRow.results_json) as ImageSearchCandidate[];
        if (Array.isArray(parsed)) {
          const safeCached = parsed
            .map((c): ImageSearchCandidate | null => {
              const safeOrig = isSafeHttpsUrl(c?.original_url);
              const safeThumb = isSafeHttpsUrl(c?.thumbnail_url);
              const validOrig = safeOrig && isRenderableRasterImageUrl(safeOrig) ? safeOrig : null;
              const validThumb = safeThumb && isRenderableRasterImageUrl(safeThumb) ? safeThumb : null;
              const finalOrig = validOrig ?? validThumb;
              const finalThumb = validThumb ?? validOrig;
              if (!finalOrig || !finalThumb) return null;
              const safePage = isSafeHttpsUrl(c?.source_page_url) ?? finalOrig;
              return {
                ...c,
                original_url: finalOrig,
                thumbnail_url: finalThumb,
                source_page_url: safePage,
                license_url: isSafeHttpsUrl(c?.license_url),
                aspect_ratio: c.aspect_ratio ?? computeAspectRatioLabel(c.width ?? null, c.height ?? null),
              };
            })
            .filter((c): c is ImageSearchCandidate => c !== null);
          if (safeCached.length > 0 || parsed.length === 0) {
            return {
              query,
              license_filter: licenseFilter,
              source_filter: sourceFilter,
              page,
              has_more: safeCached.length > limit,
              cached: true,
              cache_age_seconds: Math.max(0, Math.round((nowMs - cachedRow.fetched_at) / 1000)),
              providers_queried: cachedRow.source_id.split(",").filter(Boolean),
              warnings: [],
              candidates: safeCached.slice(0, limit),
              fetched_at: cachedRow.fetched_at,
            };
          }
        }
      } catch {
        // Corrupt cache entry ignored; refetch live.
      }
    }
  }

  const warnings: string[] = [];
  const providersQueried: string[] = [];
  let candidates: ImageSearchCandidate[] = [];

  const shouldTryOpenverse = sourceFilter === "all" || sourceFilter === "non_wikipedia" || sourceFilter === "openverse";
  // "non_wikipedia" deliberately excludes Wikimedia Commons as well as Wikipedia-hosted results.
  const shouldTryWikimedia = sourceFilter === "all" || sourceFilter === "wikimedia";
  const isSpaceOrScienceQuery =
    /\b(?:nasa|space|planet|mars|moon|galaxy|nebula|star|asteroid|comet|orbit|rocket|launch|satellite|astronaut|telescope|cosmos|universe|solar|eclipse|earth from space|iss)\b/i.test(
      query
    );
  const shouldTryNasa = sourceFilter === "nasa" || sourceFilter === "non_wikipedia" || (sourceFilter === "all" && isSpaceOrScienceQuery && candidates.length < limit);
  const shouldTryLoc = sourceFilter === "loc" || sourceFilter === "non_wikipedia";

  if (shouldTryOpenverse) {
    providersQueried.push("openverse");
    try {
      const ov = await searchOpenverse(query, limit, licenseFilter, fetchImpl);
      candidates = candidates.concat(ov);
    } catch (err) {
      warnings.push(
        `Openverse search unavailable (${err instanceof Error ? err.message : "network error"}).`
      );
    }
  }

  // Query Wikimedia Commons when explicitly requested or to fill up to the requested limit.
  if (shouldTryWikimedia && (sourceFilter === "wikimedia" || candidates.length < limit)) {
    providersQueried.push("wikimedia");
    try {
      const wm = await searchWikimediaCommons(query, limit, licenseFilter, fetchImpl);
      candidates = candidates.concat(wm);
    } catch (err) {
      warnings.push(
        `Wikimedia Commons fallback unavailable (${err instanceof Error ? err.message : "rate limited"}).`
      );
    }
  }

  if (shouldTryNasa && (sourceFilter === "nasa" || candidates.length < limit)) {
    providersQueried.push("nasa");
    try {
      const ns = await searchNasaImages(query, limit, page, licenseFilter, fetchImpl);
      candidates = candidates.concat(ns);
    } catch (err) {
      warnings.push(
        `NASA Images unavailable (${err instanceof Error ? err.message : "network error"}).`
      );
    }
  }

  if (shouldTryLoc || (sourceFilter === "all" && candidates.length < limit)) {
    providersQueried.push("loc");
    try {
      const loc = await searchLibraryOfCongress(query, limit, page, licenseFilter, fetchImpl);
      candidates = candidates.concat(loc);
    } catch (err) {
      warnings.push(
        `Library of Congress unavailable (${err instanceof Error ? err.message : "network error"}).`
      );
    }
  }

  // Deduplicate by original URL, compute aspect ratio metadata, and sort by relevance.
  const seen = new Set<string>();
  const deduped: ImageSearchCandidate[] = [];
  for (const c of candidates) {
    if (sourceFilter === "non_wikipedia" && isExcludedWikipediaCandidate(c)) continue;
    const key = c.original_url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push({
      ...c,
      aspect_ratio: c.aspect_ratio ?? computeAspectRatioLabel(c.width, c.height),
    });
  }
  deduped.sort((a, b) => b.relevance_score - a.relevance_score);
  const topCandidates = deduped.slice(0, 12);

  if (topCandidates.length > 0 && db && typeof db.prepare === "function") {
    try {
      await db
        .prepare(
          `INSERT INTO image_search_cache (
             cache_key, query_normalized, license_filter, source_id, results_json, total_count, fetched_at, expires_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(cache_key) DO UPDATE SET
             source_id = excluded.source_id,
             results_json = excluded.results_json,
             total_count = excluded.total_count,
             fetched_at = excluded.fetched_at,
             expires_at = excluded.expires_at`
        )
        .bind(
          cacheKey,
          query.trim().toLowerCase().replace(/\s+/g, " "),
          licenseFilter,
          providersQueried.join(","),
          JSON.stringify(topCandidates),
          topCandidates.length,
          nowMs,
          nowMs + IMAGE_CACHE_TTL_MS
        )
        .run();
    } catch {
      // Cache write failure is non-fatal.
    }
  }

  return {
    query,
    license_filter: licenseFilter,
    source_filter: sourceFilter,
    page,
    has_more: topCandidates.length > limit,
    cached: false,
    cache_age_seconds: 0,
    providers_queried: providersQueried,
    warnings,
    candidates: topCandidates.slice(0, limit),
    fetched_at: nowMs,
  };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function fetchSafeImageAsBase64(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ base64: string; mimeType: string; byteSize: number; safeUrl: string }> {
  const safeUrl = isSafeHttpsUrl(rawUrl);
  if (!safeUrl) {
    throw new Error("Only safe public HTTPS image URLs are allowed.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    // Manually validate every redirect hop so safe CDN redirects work while private/loopback hops are blocked.
    const { response: resp, finalUrl } = await fetchWithSafeRedirects(
      safeUrl,
      fetchImpl,
      {
        method: "GET",
        headers: {
          Accept: "image/jpeg,image/png,image/webp,image/gif,image/*",
          "User-Agent": "ACI-Android/1.2 (+https://github.com/stassenaci-byte/ACI)",
        },
      },
      controller.signal
    );
    if (!resp.ok) {
      throw new Error(`Image fetch failed with ${describeHttpFailure(resp)}.`);
    }
    const contentType = (resp.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    if (!contentType.startsWith("image/")) {
      throw new Error(`URL did not return an image (content-type: ${contentType || "unknown"}).`);
    }
    const declaredLength = Number(resp.headers.get("content-length") ?? 0);
    if (declaredLength > MAX_DOWNLOAD_BYTES) {
      throw new Error("Image exceeds the 4 MB vision analysis safety limit.");
    }
    const buf = await resp.arrayBuffer();
    if (buf.byteLength === 0) {
      throw new Error("Image response was empty.");
    }
    if (buf.byteLength > MAX_DOWNLOAD_BYTES) {
      throw new Error("Image exceeds the 4 MB vision analysis safety limit.");
    }
    return {
      base64: arrayBufferToBase64(buf),
      mimeType: contentType,
      byteSize: buf.byteLength,
      safeUrl: finalUrl,
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("Image fetch timed out.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
