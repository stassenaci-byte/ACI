export type ImageLicenseFilter = "all" | "commercial" | "public_domain";
export type ImageSourceFilter = "all" | "openverse" | "wikimedia" | "nasa" | "loc";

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
  tags: string[];
  commercial_friendly: boolean;
  relevance_score: number;
}

export interface ImageSearchResult {
  query: string;
  license_filter: ImageLicenseFilter;
  source_filter: ImageSourceFilter;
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
  if (!lower || /(?:-nc\b|\bnc\b|noncommercial|non-commercial)/i.test(lower)) return false;
  return (
    /\bcc0\b|\bpdm\b|\bpublic domain\b/i.test(lower) ||
    /\bcreative commons\b.*\bby(?:-sa)?\b/i.test(lower) ||
    /^(?:cc[- ]?)?by(?:[- ]sa)?(?:[- ]\d(?:\.\d)?)?$/i.test(lower) ||
    /^(?:cc[- ]?)?by(?:[- ]sa)?\s+\d(?:\.\d+)?$/i.test(lower)
  );
}

function isPublicDomainLicense(license: string): boolean {
  const lower = license.trim().toLowerCase();
  return /\bcc0\b|\bpdm\b|\bpublic domain\b/i.test(lower);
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
  const normalize = (value: string) => value.toLowerCase().normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  const qPhrase = normalize(query);
  const titlePhrase = normalize(title);
  const qTokens = Array.from(new Set(qPhrase.split(" ").filter((token) => token.length >= 2)));
  const titleTokens = new Set(titlePhrase.split(" ").filter(Boolean));
  const tagTokens = new Set(tags.flatMap((tag) => normalize(tag).split(" ")).filter(Boolean));
  const titleMatches = qTokens.filter((token) => titleTokens.has(token)).length;
  const tagMatches = qTokens.filter((token) => tagTokens.has(token)).length;
  const coverage = qTokens.length ? titleMatches / qTokens.length : 0;
  let score = 10;
  if (qPhrase && titlePhrase === qPhrase) score += 45;
  else if (qPhrase && titlePhrase.includes(qPhrase)) score += 30;
  score += Math.round(coverage * 35);
  score += titleMatches * 9;
  score += tagMatches * 4;

  if (width && height && width > 0 && height > 0) {
    const area = width * height;
    if (area >= 1920 * 1080) score += 16;
    else if (area >= 1280 * 720) score += 12;
    else if (area >= 800 * 600) score += 8;
    else if (area >= 400 * 300) score += 4;
    const ratio = width / height;
    if (ratio >= 0.5 && ratio <= 2.4) score += 4;
  }

  if (isPublicDomainLicense(license)) score += 5;
  else if (isCommercialLicense(license)) score += 3;
  return score;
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

async function searchNasaImages(query: string, limit: number, licenseFilter: ImageLicenseFilter, fetchImpl: typeof fetch): Promise<ImageSearchCandidate[]> {
  // NASA media usage rules are not equivalent to a per-item open license; do not claim commercial/public-domain clearance.
  if (licenseFilter !== "all") return [];
  const url = new URL("https://images-api.nasa.gov/search");
  url.searchParams.set("q", query.slice(0, 120));
  url.searchParams.set("media_type", "image");
  url.searchParams.set("page_size", String(Math.min(20, limit * 2)));
  const json = await fetchJsonWithTimeout(url.toString(), fetchImpl, FETCH_TIMEOUT_MS) as { collection?: { items?: Array<{ data?: Array<{ nasa_id?: string; title?: string; description?: string; date_created?: string }>; links?: Array<{ href?: string; rel?: string }> }> } };
  const out: ImageSearchCandidate[] = [];
  for (const item of json.collection?.items ?? []) {
    const meta = item.data?.[0];
    const original = isSafeHttpsUrl(item.links?.find((link) => link.rel === "preview")?.href);
    if (!meta?.nasa_id || !original || !isRenderableRasterImageUrl(original)) continue;
    const title = (meta.title ?? query).slice(0, 140);
    const tags = (meta.description ?? "").split(/[^a-z0-9]+/i).filter((word) => word.length > 3).slice(0, 12);
    out.push({
      id: `nasa_${meta.nasa_id}`, title, thumbnail_url: original, original_url: original,
      source_page_url: `https://images.nasa.gov/details/${encodeURIComponent(meta.nasa_id)}`,
      source_name: "NASA Image and Video Library", provider: "nasa", creator: null,
      license: "NASA media usage terms", license_url: "https://www.nasa.gov/nasa-brand-center/images-and-media/",
      attribution: `${title} — NASA`, width: null, height: null, tags,
      commercial_friendly: false, relevance_score: computeRelevanceScore(query, title, tags, null, null, "NASA"),
    });
  }
  return out;
}

interface LocSearchItem {
  id?: string;
  title?: string;
  date?: string;
  description?: string[];
  image_url?: string[];
  rights?: string | string[];
  rights_information?: string | string[];
  rights_advisory?: string | string[];
  contributor?: string[];
  contributor_names?: string[];
}

async function searchLibraryOfCongress(
  query: string,
  limit: number,
  licenseFilter: ImageLicenseFilter,
  fetchImpl: typeof fetch
): Promise<ImageSearchCandidate[]> {
  const url = new URL("https://www.loc.gov/photos/");
  url.searchParams.set("q", query.slice(0, 120));
  url.searchParams.set("fo", "json");
  url.searchParams.set("at", "results");
  url.searchParams.set("c", String(Math.min(20, Math.max(6, limit * 2))));
  const json = await fetchJsonWithTimeout(url.toString(), fetchImpl) as { results?: LocSearchItem[] };
  const out: ImageSearchCandidate[] = [];
  for (const item of json.results ?? []) {
    const urls = Array.isArray(item.image_url)
      ? item.image_url.map((value) => value.startsWith("//") ? "https:" + value : value)
      : [];
    const valid = urls.filter((value) => {
      const safe = isSafeHttpsUrl(value);
      return Boolean(safe && isRenderableRasterImageUrl(safe));
    });
    if (valid.length === 0) continue;
    const thumbnail = isSafeHttpsUrl(valid[0]);
    const original = isSafeHttpsUrl(valid[valid.length - 1]);
    const rawPage = typeof item.id === "string" && item.id.startsWith("http://www.loc.gov/")
      ? item.id.replace(/^http:\/\//i, "https://")
      : item.id;
    const sourcePage = isSafeHttpsUrl(rawPage);
    if (!thumbnail || !original || !sourcePage) continue;
    const rightsValue = item.rights_information ?? item.rights_advisory ?? item.rights;
    const rights = (Array.isArray(rightsValue) ? rightsValue.join("; ") : rightsValue ?? "")
      .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160)
      || "Rights status not stated; check item record";
    const normalizedRights = rights.toLowerCase();
    const publicDomain = /\bpublic domain\b|\bcc0\b|\bcc-zero\b|public domain mark/i.test(normalizedRights);
    const commercialFriendly = publicDomain || /creative commons.*(?:attribution|\bby\b)|\bcc-by(?:-|\b)/i.test(normalizedRights);
    const license = publicDomain ? "Public domain (verify item record)" : rights;
    if (!matchesLicenseFilter(license, licenseFilter)) continue;
    const title = (item.title?.trim() || query).slice(0, 140);
    const creator = (item.contributor ?? item.contributor_names)?.filter(Boolean).join("; ").slice(0, 100) || null;
    const dimensions = valid[valid.length - 1] ?? "";
    const widthMatch = dimensions.match(/[?#&]w=(\d+)/i);
    const heightMatch = dimensions.match(/[?#&]h=(\d+)/i);
    const width = widthMatch ? Number(widthMatch[1]) : null;
    const height = heightMatch ? Number(heightMatch[1]) : null;
    const tags = (item.description ?? []).flatMap((entry) => entry.split(/[^a-z0-9]+/i))
      .filter((word) => word.length > 3).slice(0, 12);
    out.push({
      id: "loc_" + (new URL(sourcePage)).pathname.split("/").filter(Boolean).pop(),
      title,
      thumbnail_url: thumbnail,
      original_url: original,
      source_page_url: sourcePage,
      source_name: "Library of Congress",
      provider: "loc",
      creator,
      license,
      license_url: "https://www.loc.gov/rr/print/",
      attribution: title + (creator ? " · " + creator : "") + " · Library of Congress; check item rights statement",
      width: Number.isFinite(width) ? width : null,
      height: Number.isFinite(height) ? height : null,
      tags,
      commercial_friendly: commercialFriendly,
      relevance_score: computeRelevanceScore(query, title, tags, null, null, license),
    });
  }
  return out;
}

function normalizeImageDedupKey(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = "";
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^(utm_.+|fbclid|gclid|ref|ref_src|source|tracking)$/i.test(key)) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.searchParams.sort();
    return parsed.toString().replace(/\/$/, "").toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

function buildCacheKey(query: string, license: ImageLicenseFilter, source: ImageSourceFilter): string {
  const normalized = query.trim().toLowerCase().replace(/\s+/g, " ");
  return `multi-provider-v4:${source}:${license}:${normalized}`;
}

export async function searchPublicImages(
  db: D1Database | undefined,
  options: {
    query: string;
    limit?: number;
    license?: ImageLicenseFilter;
    source?: ImageSourceFilter;
    bypassCache?: boolean;
    nowMs?: number;
    fetchImpl?: typeof fetch;
    onProviderResult?: (event: { provider: string; candidates: ImageSearchCandidate[]; error?: string }) => void;
  }
): Promise<ImageSearchResult> {
  const query = options.query.trim().slice(0, 160);
  const limit = Math.min(12, Math.max(1, Math.round(options.limit ?? 8)));
  const licenseFilter: ImageLicenseFilter = options.license ?? "all";
  const sourceFilter: ImageSourceFilter = options.source ?? "all";
  const nowMs = options.nowMs ?? Date.now();
  const fetchImpl = options.fetchImpl ?? fetch;
  const cacheKey = buildCacheKey(query, licenseFilter, sourceFilter);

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
            .map((c) => {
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
              };
            })
            .filter((c): c is ImageSearchCandidate => c !== null);
          if (safeCached.length > 0 || parsed.length === 0) {
            if (options.onProviderResult) {
              for (const provider of cachedRow.source_id.split(",").filter(Boolean)) {
                options.onProviderResult({
                  provider,
                  candidates: safeCached.filter((candidate) => candidate.provider === provider).slice(0, limit),
                });
              }
            }
            return {
              query,
              license_filter: licenseFilter,
              source_filter: sourceFilter,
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

  const shouldTryOpenverse = sourceFilter === "all" || sourceFilter === "openverse";
  const shouldTryWikimedia = sourceFilter === "all" || sourceFilter === "wikimedia";
  const shouldTryNasa = sourceFilter === "all" || sourceFilter === "nasa";
  const shouldTryLoc = sourceFilter === "all" || sourceFilter === "loc";

  // "all" means a genuine multi-provider search, not a sequential fallback that
  // stops once the first provider fills the requested count.
  if (shouldTryOpenverse) providersQueried.push("openverse");
  if (shouldTryWikimedia) providersQueried.push("wikimedia");
  if (shouldTryNasa) providersQueried.push("nasa");
  if (shouldTryLoc) providersQueried.push("loc");

  const reportProvider = (
    provider: string,
    value: ImageSearchCandidate[],
    error: unknown
  ): { value: ImageSearchCandidate[]; error: unknown } => {
    if (options.onProviderResult) {
      try {
        options.onProviderResult({
          provider,
          candidates: value,
          ...(error ? { error: error instanceof Error ? error.message : "Provider request failed" } : {}),
        });
      } catch {
        // Streaming observers must not break the underlying retrieval operation.
      }
    }
    return { value, error };
  };
  const [openverseResult, wikimediaResult, nasaResult, locResult] = await Promise.all([
    shouldTryOpenverse
      ? searchOpenverse(query, limit, licenseFilter, fetchImpl).then(
          (value) => reportProvider("openverse", value, null),
          (error: unknown) => reportProvider("openverse", [], error)
        )
      : Promise.resolve({ value: [] as ImageSearchCandidate[], error: null as unknown }),
    shouldTryWikimedia
      ? searchWikimediaCommons(query, limit, licenseFilter, fetchImpl).then(
          (value) => reportProvider("wikimedia", value, null),
          (error: unknown) => reportProvider("wikimedia", [], error)
        )
      : Promise.resolve({ value: [] as ImageSearchCandidate[], error: null as unknown }),
    shouldTryNasa
      ? searchNasaImages(query, limit, licenseFilter, fetchImpl).then(
          (value) => reportProvider("nasa", value, null),
          (error: unknown) => reportProvider("nasa", [], error)
        )
      : Promise.resolve({ value: [] as ImageSearchCandidate[], error: null as unknown }),
    shouldTryLoc
      ? searchLibraryOfCongress(query, limit, licenseFilter, fetchImpl).then(
          (value) => reportProvider("loc", value, null),
          (error: unknown) => reportProvider("loc", [], error)
        )
      : Promise.resolve({ value: [] as ImageSearchCandidate[], error: null as unknown }),
  ]);

  candidates = candidates.concat(openverseResult.value, wikimediaResult.value, nasaResult.value, locResult.value);
  if (openverseResult.error) {
    const err = openverseResult.error;
    warnings.push(
      `Openverse search unavailable (${err instanceof Error ? err.message : "network error"}).`
    );
  }
  if (wikimediaResult.error) {
    const err = wikimediaResult.error;
    warnings.push(
      `Wikimedia Commons search unavailable (${err instanceof Error ? err.message : "network error"}).`
    );
  }

  if (nasaResult.error) {
    const err = nasaResult.error;
    warnings.push(`NASA image search unavailable (${err instanceof Error ? err.message : "network error"}).`);
  }

  if (locResult.error) {
    const err = locResult.error;
    warnings.push(`Library of Congress image search unavailable (${err instanceof Error ? err.message : "network error"}).`);
  }

  // Deduplicate by original URL and sort by relevance.
  const seen = new Set<string>();
  const deduped: ImageSearchCandidate[] = [];
  for (const c of candidates) {
    const key = normalizeImageDedupKey(c.original_url);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(c);
  }
  deduped.sort((a, b) => b.relevance_score - a.relevance_score);
  // Interleave provider-ranked results so one source cannot crowd every visible slot.
  const providerQueues = new Map<string, ImageSearchCandidate[]>();
  for (const candidate of deduped) {
    const queue = providerQueues.get(candidate.provider) ?? [];
    queue.push(candidate);
    providerQueues.set(candidate.provider, queue);
  }
  const providerOrder = ["openverse", "wikimedia", "nasa", "loc"].filter((provider) => providerQueues.has(provider));
  const balanced: ImageSearchCandidate[] = [];
  let remaining = true;
  while (remaining) {
    remaining = false;
    for (const provider of providerOrder) {
      const candidate = providerQueues.get(provider)?.shift();
      if (candidate) {
        balanced.push(candidate);
        remaining = true;
      }
    }
  }
  const topCandidates = balanced.slice(0, 12);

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
