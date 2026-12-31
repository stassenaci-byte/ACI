/**
 * Provider-independent opportunity discovery adapters & honest platform registry.
 *
 * Strictly zero-cost and ToS-compliant:
 * - Only queries official, key-free public JSON APIs (Remotive, Arbeitnow) with SSRF pinning.
 * - Never bypasses CAPTCHAs, bot protections, authentication, or marketplace ToS.
 * - Honestly documents platforms whose APIs are employer-only (Microworker.app) or absent.
 */
import { isSafeHttpsUrl } from "./image-search.js";

export type RegionScope = "worldwide" | "international" | "country_specific" | "unknown";
export type NamibiaEligibilityStatus =
  | "eligible"
  | "likely_international"
  | "unverified"
  | "ineligible";
export type PlatformAccessMode =
  | "live_public_api"
  | "employer_api_only"
  | "manual_import_only";

export interface PlatformAdapterDefinition {
  platform_key: string;
  display_name: string;
  website_url: string;
  access_mode: PlatformAccessMode;
  api_available: boolean;
  worker_listing_api_supported: boolean;
  default_enabled: boolean;
  zero_cost_compliant: boolean;
  namibia_access_note: string;
  payment_methods: string[];
  min_withdrawal_note: string;
  automation_restrictions: string;
  capabilities: string[];
  limitations: string[];
}

export interface RawDiscoveredOpportunity {
  platform_key: string;
  external_id: string | null;
  title: string;
  description: string;
  category: string;
  reward_usd: number | null;
  reward_raw_text: string | null;
  is_reward_estimated: boolean;
  region_scope: RegionScope;
  countries: string[];
  namibia_eligibility: NamibiaEligibilityStatus;
  positions_available: number | null;
  availability_status: "available" | "reopened" | "filling" | "expiring" | "expired" | "unavailable";
  source_url: string | null;
  proof_type: string;
  expires_at: number | null;
  published_at: number | null;
}

export interface AdapterFetchResult {
  platform_key: string;
  items: RawDiscoveredOpportunity[];
  warning: string | null;
  fetched_at: number;
}

export interface OpportunityPlatformAdapter {
  readonly definition: PlatformAdapterDefinition;
  fetchListings?: (fetchImpl: typeof fetch, limit?: number) => Promise<AdapterFetchResult>;
}

const FETCH_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 5_000_000; // 5 MB cap; Arbeitnow returns up to 300 detailed listings per page
const REMOTIVE_API_URL = "https://remotive.com/api/remote-jobs?limit=40";
const ARBEITNOW_API_URL = "https://www.arbeitnow.com/api/job-board-api";

export const OPPORTUNITY_PLATFORM_DEFINITIONS: ReadonlyArray<PlatformAdapterDefinition> = [
  {
    platform_key: "remotive",
    display_name: "Remotive Public Remote Feed",
    website_url: "https://remotive.com",
    access_mode: "live_public_api",
    api_available: true,
    worker_listing_api_supported: true,
    default_enabled: true,
    zero_cost_compliant: true,
    namibia_access_note:
      "Public remote listings vary by role; ACI flags 'Worldwide'/'Anywhere' roles separately from country-restricted ones.",
    payment_methods: ["Employer-specific (Wise, Payoneer, bank, PayPal)"],
    min_withdrawal_note: "Direct role/contract payment (no platform withdrawal threshold).",
    automation_restrictions:
      "Read-only public API with attribution. Do not scrape HTML pages or auto-apply.",
    capabilities: [
      "Live public JSON discovery",
      "Region & Worldwide tagging",
      "Category & salary text parsing",
      "Duplicate fingerprinting",
    ],
    limitations: [
      "Mostly remote jobs/contracts rather than sub-dollar microtasks.",
      "Salary is frequently omitted; ACI never invents missing pay.",
    ],
  },
  {
    platform_key: "arbeitnow",
    display_name: "Arbeitnow Public Job Board API",
    website_url: "https://www.arbeitnow.com",
    access_mode: "live_public_api",
    api_available: true,
    worker_listing_api_supported: true,
    default_enabled: true,
    zero_cost_compliant: true,
    namibia_access_note:
      "Lists global & European remote roles; verify work-authorization and Namibia payout eligibility on the listing.",
    payment_methods: ["Employer-specific (contract/payroll)"],
    min_withdrawal_note: "Direct employer/contract payment.",
    automation_restrictions: "Read-only public JSON API. Manual application only.",
    capabilities: [
      "Live public JSON discovery",
      "Remote flag filtering",
      "Tag & category extraction",
      "Duplicate fingerprinting",
    ],
    limitations: [
      "Does not provide structured USD reward values.",
      "Includes region-restricted roles; ACI marks them clearly.",
    ],
  },
  {
    platform_key: "microworker",
    display_name: "Microworker.app",
    website_url: "https://microworker.app",
    access_mode: "employer_api_only",
    api_available: true,
    worker_listing_api_supported: false,
    default_enabled: true,
    zero_cost_compliant: true,
    namibia_access_note:
      "Account availability and task geo-targeting depend on Microworker.app rules; verify directly in your browser.",
    payment_methods: ["Check official wallet page (availability varies by country)"],
    min_withdrawal_note: "Check live minimum withdrawal directly inside Microworker.app.",
    automation_restrictions:
      "Official REST API is employer read-only. Never auto-submit proof, bypass CAPTCHAs, or store passwords.",
    capabilities: [
      "Employer API read-only check (me/wallet/tasks/submissions/usage)",
      "Paste/import worker tasks into unified ranking & tracking",
      "Checklist, risk screening & proof template assistant",
    ],
    limitations: [
      "No official public worker-marketplace discovery API.",
      "Must copy/paste task text from browser to rank and track.",
    ],
  },
  {
    platform_key: "sproutgigs",
    display_name: "SproutGigs",
    website_url: "https://sproutgigs.com",
    access_mode: "manual_import_only",
    api_available: false,
    worker_listing_api_supported: false,
    default_enabled: true,
    zero_cost_compliant: true,
    namibia_access_note:
      "Commonly lists 'International' microtasks, though many jobs filter countries. Verify Namibia eligibility per job.",
    payment_methods: ["AirTM", "Litecoin/Crypto (check fees)", "Skrill/Uphold where supported"],
    min_withdrawal_note: "Verify current minimum withdrawal and payout fees on SproutGigs before working.",
    automation_restrictions:
      "No public worker discovery API. Automated scraping, multi-accounting, and auto-submit violate ToS.",
    capabilities: ["Manual paste/import into ACI ranking & checklist pipeline"],
    limitations: ["No official free worker listing API."],
  },
  {
    platform_key: "clickworker",
    display_name: "Clickworker / UHRS",
    website_url: "https://www.clickworker.com",
    access_mode: "manual_import_only",
    api_available: false,
    worker_listing_api_supported: false,
    default_enabled: true,
    zero_cost_compliant: true,
    namibia_access_note:
      "Global registration depends on country assessment availability; confirm Namibia payout rails before investing time.",
    payment_methods: ["Payoneer", "PayPal (region-dependent)"],
    min_withdrawal_note: "Varies by payout method; verify current threshold in Clickworker settings.",
    automation_restrictions:
      "Strict anti-bot policy. No scraping, automated answering, or credential storage.",
    capabilities: ["Manual paste/import into ACI ranking & checklist pipeline"],
    limitations: ["No official free worker listing API."],
  },
  {
    platform_key: "toloka",
    display_name: "Toloka",
    website_url: "https://toloka.ai",
    access_mode: "manual_import_only",
    api_available: false,
    worker_listing_api_supported: false,
    default_enabled: true,
    zero_cost_compliant: true,
    namibia_access_note:
      "Country access and payout options change periodically; verify Namibia eligibility directly on Toloka.",
    payment_methods: ["Payoneer", "Papara/other region-specific rails"],
    min_withdrawal_note: "Verify current withdrawal minimum and fees inside Toloka.",
    automation_restrictions: "Automated task solving and scraping are strictly prohibited.",
    capabilities: ["Manual paste/import into ACI ranking & checklist pipeline"],
    limitations: ["No official free worker discovery API."],
  },
  {
    platform_key: "prolific",
    display_name: "Prolific",
    website_url: "https://www.prolific.com",
    access_mode: "manual_import_only",
    api_available: false,
    worker_listing_api_supported: false,
    default_enabled: false,
    zero_cost_compliant: true,
    namibia_access_note:
      "Prolific restricts participant countries and frequently waitlists unsupported regions — verify Namibia availability first.",
    payment_methods: ["PayPal (region-dependent)"],
    min_withdrawal_note: "Verify current minimum cashout directly on Prolific.",
    automation_restrictions: "Bots, auto-refreshers, and automated survey answers can cause account bans.",
    capabilities: ["Manual paste/import into ACI ranking & checklist pipeline"],
    limitations: ["Restricted country list; no public worker discovery API."],
  },
  {
    platform_key: "manual",
    display_name: "Manual / Other Platform",
    website_url: "https://example.com",
    access_mode: "manual_import_only",
    api_available: false,
    worker_listing_api_supported: false,
    default_enabled: true,
    zero_cost_compliant: true,
    namibia_access_note: "Always verify official platform terms and Namibia payout eligibility manually.",
    payment_methods: ["Verify per platform"],
    min_withdrawal_note: "Verify per platform",
    automation_restrictions: "User review and manual submission required.",
    capabilities: ["Unified ranking, risk screening, checklist & earnings tracking"],
    limitations: ["Requires user to paste listing details."],
  },
];

export function getPlatformDefinition(platformKey: string): PlatformAdapterDefinition | undefined {
  const key = platformKey.trim().toLowerCase();
  return OPPORTUNITY_PLATFORM_DEFINITIONS.find((d) => d.platform_key === key);
}

export function stripHtmlToText(raw: string | null | undefined, maxLen = 1400): string {
  if (!raw) return "";
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function normalizeCategory(raw: string | null | undefined, title = ""): string {
  const combined = `${raw ?? ""} ${title}`.toLowerCase();
  if (/\b(survey|questionnaire|poll|feedback study)\b/.test(combined)) return "survey";
  if (/\b(test(?:ing)?|qa|bug|usability|website test)\b/.test(combined)) return "website_testing";
  if (/\b(image|photo|screenshot|label(?:ing)?|annotation|bounding box|vision)\b/.test(combined)) {
    return "image_classification";
  }
  if (/\b(categoriz|tag(?:ging)?|classif|moderat)\b/.test(combined)) return "categorization";
  if (/\b(data entry|spreadsheet|excel|copy\s*paste|crm)\b/.test(combined)) return "data_entry";
  if (/\b(extract|transcri|ocr|summariz|text)\b/.test(combined)) return "text_extraction";
  if (/\b(research|find|lead|collect|verify|audit)\b/.test(combined)) return "research";
  if (/\b(design|writing|content|marketing|seo|support|developer|engineer|data)\b/.test(combined)) {
    return "remote_work";
  }
  return "general";
}

export function parseRegionAndNamibiaEligibility(
  locationText: string | null | undefined,
  description = ""
): {
  region_scope: RegionScope;
  countries: string[];
  namibia_eligibility: NamibiaEligibilityStatus;
} {
  const loc = (locationText ?? "").trim();
  const combined = `${loc} ${description.slice(0, 400)}`.toLowerCase();

  if (/\b(no\s+namibia|exclud\w*\s+namibia|not\s+available\s+in\s+namibia)\b/i.test(combined)) {
    return {
      region_scope: "country_specific",
      countries: loc ? [loc.slice(0, 80)] : [],
      namibia_eligibility: "ineligible",
    };
  }

  // Only an explicit Namibia match is treated as confirmed eligible.
  // Broad regional labels do not prove an employer accepts or pays workers in Namibia.
  if (/\bnamibia\b/i.test(loc)) {
    return {
      region_scope: "country_specific",
      countries: [loc.slice(0, 80)],
      namibia_eligibility: "eligible",
    };
  }

  if (/\b(southern africa|africa)\b/i.test(loc)) {
    return {
      region_scope: "international",
      countries: [loc.slice(0, 80)],
      namibia_eligibility: "unverified",
    };
  }

  if (/\b(worldwide|anywhere|global|all countries|international)\b/i.test(loc)) {
    return {
      region_scope: /\binternational\b/i.test(loc) ? "international" : "worldwide",
      countries: ["Worldwide"],
      namibia_eligibility: "likely_international",
    };
  }

  const lowerLoc = loc.toLowerCase();
  const restrictedOnly =
    /\b(usa?\s+only|united states only|uk\s+only|canada\s+only|eu\s+only|europe\s+only|germany\s+only|us\s+citizens?\s+only|austria|germany|switzerland|netherlands|berlin|munich|london|new york|san francisco)\b/i.test(
      lowerLoc
    ) && !/\b(worldwide|anywhere|global|international|namibia|africa)\b/i.test(lowerLoc);

  if (restrictedOnly) {
    return {
      region_scope: "country_specific",
      countries: loc ? [loc.slice(0, 80)] : [],
      namibia_eligibility: "ineligible",
    };
  }

  if (/\bremote\b/i.test(lowerLoc)) {
    return {
      region_scope: "international",
      countries: loc ? [loc.slice(0, 80)] : [],
      namibia_eligibility: "unverified",
    };
  }

  return {
    region_scope: loc ? "country_specific" : "unknown",
    countries: loc ? [loc.slice(0, 80)] : [],
    namibia_eligibility: "unverified",
  };
}

/**
 * Extracts explicit USD reward amounts only. Never invents or guesses missing pay.
 * Skips obvious annual salaries for task-level reward_usd (keeps them in reward_raw_text).
 */
export function parseExplicitRewardUsd(rawText: string | null | undefined): {
  reward_usd: number | null;
  reward_raw_text: string | null;
  is_reward_estimated: boolean;
} {
  if (!rawText || !rawText.trim()) {
    return { reward_usd: null, reward_raw_text: null, is_reward_estimated: false };
  }
  const cleaned = rawText.trim().slice(0, 140);
  // Don't treat annual/monthly salaries as a single microtask reward
  if (/\b(per\s+year|\/\s*yr|\/\s*year|annual|salary|per\s+month|\/\s*mo)\b/i.test(cleaned)) {
    return { reward_usd: null, reward_raw_text: cleaned, is_reward_estimated: false };
  }
  const usdMatch = cleaned.match(/(?:usd\s*|\$)\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)/i);
  if (!usdMatch?.[1]) {
    return { reward_usd: null, reward_raw_text: cleaned, is_reward_estimated: false };
  }
  const num = Number.parseFloat(usdMatch[1].replace(/,/g, ""));
  if (!Number.isFinite(num) || num <= 0 || num > 10_000) {
    return { reward_usd: null, reward_raw_text: cleaned, is_reward_estimated: false };
  }
  return {
    reward_usd: Math.round(num * 100) / 100,
    reward_raw_text: cleaned,
    is_reward_estimated: false,
  };
}

export async function computeOpportunityFingerprint(input: {
  platform_key: string;
  external_id?: string | null;
  source_url?: string | null;
  title: string;
}): Promise<string> {
  const key = input.platform_key.trim().toLowerCase();
  const ext = input.external_id?.trim().toLowerCase() ?? "";
  const url = input.source_url?.trim().toLowerCase().replace(/[?#].*$/, "") ?? "";
  const normTitle = input.title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 120);
  const canonical = ext ? `${key}|id:${ext}` : url ? `${key}|url:${url}` : `${key}|t:${normTitle}`;
  const bytes = new TextEncoder().encode(canonical);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .slice(0, 16)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function fetchJsonCapped(
  url: string,
  fetchImpl: typeof fetch
): Promise<unknown> {
  const safeUrl = isSafeHttpsUrl(url);
  if (!safeUrl) throw new Error("Unsafe adapter endpoint URL blocked.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetchImpl(safeUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": "ACI-Opportunity-Monitor/1.0 (+read-only)",
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const contentLength = Number.parseInt(res.headers.get("content-length") ?? "0", 10);
    if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
      throw new Error(`Response exceeded ${MAX_RESPONSE_BYTES} byte safety cap.`);
    }
    if (!res.body) throw new Error("Adapter response body is unavailable.");
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_RESPONSE_BYTES) {
          await reader.cancel("Adapter response exceeded safety cap.");
          throw new Error(`Response exceeded ${MAX_RESPONSE_BYTES} byte safety cap.`);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRemotiveListings(
  fetchImpl: typeof fetch,
  limit = 25
): Promise<AdapterFetchResult> {
  const fetchedAt = Date.now();
  const data = (await fetchJsonCapped(REMOTIVE_API_URL, fetchImpl)) as {
    jobs?: Array<Record<string, unknown>>;
  };
  const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
  const cap = Math.min(40, Math.max(1, limit));
  const items: RawDiscoveredOpportunity[] = [];

  for (const job of jobs.slice(0, cap)) {
    const title = String(job.title ?? "").trim().slice(0, 200);
    if (!title) continue;
    const company = String(job.company_name ?? "").trim();
    const rawLocation = String(job.candidate_required_location ?? "").trim();
    const rawDescription = stripHtmlToText(String(job.description ?? ""), 1000);
    const salaryText = typeof job.salary === "string" && job.salary.trim() ? job.salary.trim() : null;
    const safeUrl = isSafeHttpsUrl(typeof job.url === "string" ? job.url : null);
    const region = parseRegionAndNamibiaEligibility(rawLocation, rawDescription);
    const reward = parseExplicitRewardUsd(salaryText);
    const publishedMs =
      typeof job.publication_date === "string" ? Date.parse(job.publication_date) : Number.NaN;

    items.push({
      platform_key: "remotive",
      external_id: job.id !== undefined && job.id !== null ? String(job.id) : null,
      title: company ? `${title} — ${company}`.slice(0, 200) : title,
      description: rawDescription,
      category: normalizeCategory(String(job.category ?? ""), title),
      reward_usd: reward.reward_usd,
      reward_raw_text: reward.reward_raw_text,
      is_reward_estimated: false,
      region_scope: region.region_scope,
      countries: region.countries,
      namibia_eligibility: region.namibia_eligibility,
      positions_available: null,
      availability_status: "available",
      source_url: safeUrl,
      proof_type: "application_url",
      expires_at: null,
      published_at: Number.isFinite(publishedMs) ? publishedMs : fetchedAt,
    });
  }

  return {
    platform_key: "remotive",
    items,
    warning:
      items.length === 0 ? "Remotive returned no remote listings on this check." : null,
    fetched_at: fetchedAt,
  };
}

async function fetchArbeitnowListings(
  fetchImpl: typeof fetch,
  limit = 25
): Promise<AdapterFetchResult> {
  const fetchedAt = Date.now();
  const data = (await fetchJsonCapped(ARBEITNOW_API_URL, fetchImpl)) as {
    data?: Array<Record<string, unknown>>;
  };
  const rows = Array.isArray(data?.data) ? data.data : [];
  const remoteRows = rows.filter((r) => Boolean(r.remote));
  const selected = remoteRows.length > 0 ? remoteRows : rows;
  const cap = Math.min(40, Math.max(1, limit));
  const items: RawDiscoveredOpportunity[] = [];

  for (const row of selected.slice(0, cap)) {
    const title = String(row.title ?? "").trim().slice(0, 200);
    if (!title) continue;
    const company = String(row.company_name ?? "").trim();
    const rawLocation = `${row.remote ? "Remote" : ""} ${String(row.location ?? "")}`.trim();
    const rawDescription = stripHtmlToText(String(row.description ?? ""), 1000);
    const tags = Array.isArray(row.tags) ? row.tags.map((t) => String(t)).join(" ") : "";
    const safeUrl = isSafeHttpsUrl(typeof row.url === "string" ? row.url : null);
    const region = parseRegionAndNamibiaEligibility(rawLocation, rawDescription);
    const createdAtRaw = typeof row.created_at === "number" ? row.created_at * 1000 : Number.NaN;

    items.push({
      platform_key: "arbeitnow",
      external_id: typeof row.slug === "string" && row.slug.trim() ? row.slug.trim() : null,
      title: company ? `${title} — ${company}`.slice(0, 200) : title,
      description: rawDescription,
      category: normalizeCategory(tags, title),
      reward_usd: null,
      reward_raw_text: null,
      is_reward_estimated: false,
      region_scope: region.region_scope,
      countries: region.countries,
      namibia_eligibility: region.namibia_eligibility,
      positions_available: null,
      availability_status: "available",
      source_url: safeUrl,
      proof_type: "application_url",
      expires_at: null,
      published_at: Number.isFinite(createdAtRaw) ? createdAtRaw : fetchedAt,
    });
  }

  return {
    platform_key: "arbeitnow",
    items,
    warning:
      items.length === 0 ? "Arbeitnow returned no remote listings on this check." : null,
    fetched_at: fetchedAt,
  };
}

export const OPPORTUNITY_PLATFORM_ADAPTERS: ReadonlyArray<OpportunityPlatformAdapter> =
  OPPORTUNITY_PLATFORM_DEFINITIONS.map((definition) => {
    if (definition.platform_key === "remotive") {
      return { definition, fetchListings: fetchRemotiveListings };
    }
    if (definition.platform_key === "arbeitnow") {
      return { definition, fetchListings: fetchArbeitnowListings };
    }
    return { definition };
  });

export function getOpportunityPlatformAdapter(
  platformKey: string
): OpportunityPlatformAdapter | undefined {
  const key = platformKey.trim().toLowerCase();
  return OPPORTUNITY_PLATFORM_ADAPTERS.find((a) => a.definition.platform_key === key);
}
