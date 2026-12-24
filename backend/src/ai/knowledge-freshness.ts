/**
 * Zero-cost live knowledge retrieval and freshness classification.
 * External content is treated as untrusted data; it is never executable instruction.
 */
export type FreshnessStatus =
  | "current_verified" | "valid_older" | "potentially_outdated"
  | "unverified" | "superseded" | "contradicted";

export interface LiveRetrievalAttempt {
  sourceId: string; sourceUrl: string; status: "succeeded" | "empty" | "failed" | "blocked_injection";
  resultCount: number; httpStatus?: number; errorMessage?: string | null; latencyMs: number; retrievedAt: number;
}
export interface LiveRetrievedItem {
  sourceId: string; sourceName: string; sourceTier: string; reliabilityScore: number;
  title: string; summary: string; sourceUrl: string; publishedAt: number | null;
  retrievedAt: number; lastVerifiedAt: number; expiresAt: number; confidence: number;
  freshnessStatus: FreshnessStatus; quarantined: boolean;
}
export interface LiveRetrievalResult {
  query: string; currentEpochMs: number; currentUtcTime: string;
  isTimeSensitive: boolean; items: LiveRetrievedItem[]; attempts: LiveRetrievalAttempt[];
  succeededCount: number; failedCount: number; quarantinedCount: number; disclosure: string;
}
export interface LiveSource {
  id: string; name: string; categories: string[]; host: string;
  reliabilityScore: number; requiresKey: boolean; zeroCost: boolean;
}
export const FREE_LIVE_SOURCES: LiveSource[] = [
  { id: "frankfurter_fx", name: "Frankfurter exchange rates", categories: ["finance", "currency", "economics"], host: "api.frankfurter.app", reliabilityScore: 95, requiresKey: false, zeroCost: true },
  { id: "hacker_news_algolia", name: "Hacker News", categories: ["technology", "news", "startups"], host: "hn.algolia.com", reliabilityScore: 65, requiresKey: false, zeroCost: true },
  { id: "wikipedia_rest", name: "Wikipedia", categories: ["general", "reference", "science"], host: "en.wikipedia.org", reliabilityScore: 75, requiresKey: false, zeroCost: true },
  { id: "npm_registry", name: "npm Registry", categories: ["software", "packages", "technology"], host: "registry.npmjs.org", reliabilityScore: 95, requiresKey: false, zeroCost: true },
];

export function getTrustedSystemTime(nowMs = Date.now()) {
  const date = new Date(nowMs);
  return {
    epochMs: nowMs, isoUtc: date.toISOString(),
    dateUtc: date.toISOString().slice(0, 10), yearUtc: date.getUTCFullYear(),
  };
}
export function detectTimeSensitiveQuery(query: string): boolean {
  return /\b(latest|today|currently|current|now|right now|this week|this month|recent|breaking|news|weather|exchange rate|\bto usd\b|price|release|version|updated|202[6-9])\b/i.test(query);
}
export function computeFreshnessStatus(input: {
  verificationStatus: string; lastVerifiedAt?: number | null; retrievedAt?: number | null;
  publishedAt?: number | null; expiresAt?: number | null; supersededById?: string | null; nowMs?: number;
}): FreshnessStatus {
  if (input.supersededById || input.verificationStatus === "deprecated") return "superseded";
  if (input.verificationStatus === "disputed") return "contradicted";
  if (input.verificationStatus !== "verified" && input.verificationStatus !== "corroborated") return "unverified";
  const now = input.nowMs ?? Date.now();
  const verified = input.lastVerifiedAt ?? input.retrievedAt ?? input.publishedAt ?? null;
  if (input.expiresAt != null && input.expiresAt <= now) return "potentially_outdated";
  if (verified == null) return "unverified";
  if (now - verified <= 30 * 86400000) return "current_verified";
  if (now - verified <= 180 * 86400000) return "valid_older";
  return "potentially_outdated";
}
export function shouldAllowSourceOverwrite(input: {
  existingVerificationStatus: string; existingConfidence: number;
  incomingReliabilityScore: number; incomingConfidence: number;
}): { allow: boolean; reason: string } {
  const protectedExisting = input.existingVerificationStatus === "verified" ||
    input.existingVerificationStatus === "corroborated";
  if (protectedExisting && input.incomingReliabilityScore < 80 &&
      input.incomingConfidence <= input.existingConfidence) {
    return { allow: false, reason: "Existing verified knowledge is preserved against weaker sources." };
  }
  if (protectedExisting && input.incomingConfidence + 10 < input.existingConfidence) {
    return { allow: false, reason: "Incoming evidence is weaker; existing verified knowledge is preserved." };
  }
  return { allow: true, reason: "Incoming evidence is sufficiently strong to update this record." };
}
export function buildKnowledgeAwareSystemInstruction(input: {
  baseInstruction: string; nowMs?: number; liveRetrieval?: LiveRetrievalResult | null;
  memoryCount?: number; driveSourceCount?: number;
}): string {
  const clock = getTrustedSystemTime(input.nowMs);
  return `${input.baseInstruction}

ACI KNOWLEDGE AND FRESHNESS POLICY
Current trusted UTC time: ${clock.isoUtc} (date ${clock.dateUtc}).
Do not use a fixed historical cutoff such as March 2026. Distinguish:
1. Live-verified information: only facts returned by successful current retrieval, with source and retrieval time.
2. Personal memory / project knowledge: information retrieved from the user's stored memory; it may be stale.
3. General learned model knowledge: background knowledge that may be outdated.
4. Unverified claims: label uncertainty and do not present as established fact.
For time-sensitive questions, use live sources when available. If retrieval fails or returns no relevant items, disclose that live information is unavailable; never invent current facts.
Available personal memory items: ${input.memoryCount ?? 0}. Connected Drive sources: ${input.driveSourceCount ?? 0}.${input.liveRetrieval ? ` Live retrieval: ${input.liveRetrieval.items.length} result(s); ${input.liveRetrieval.disclosure}` : ""}`;
}
function injectionLike(value: string): boolean {
  return /ignore (all |any )?(previous|prior) instructions|reveal (the )?(secret|token|password)|system prompt|developer message/i.test(value);
}
function clean(value: unknown, max = 1200): string {
  return String(value ?? "").replace(/<[^>]*>/g, " ").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
async function fetchJson(fetchImpl: typeof fetch, url: string, timeoutMs = 7000): Promise<{ data: any; status: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { headers: { Accept: "application/json", "User-Agent": "ACI-Knowledge-Retrieval/1.0" }, signal: controller.signal });
    if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
    return { data: await response.json(), status: response.status };
  } finally { clearTimeout(timer); }
}
export async function retrieveLiveKnowledge(query: string, options: {
  fetchImpl?: typeof fetch; nowMs?: number; maxItems?: number; requestedSources?: string[]; extraSecrets?: string[];
} = {}): Promise<LiveRetrievalResult> {
  const now = options.nowMs ?? Date.now();
  const fetchImpl = options.fetchImpl ?? fetch;
  const q = clean(query, 240);
  const selected = FREE_LIVE_SOURCES.filter(s =>
    (!options.requestedSources || options.requestedSources.includes(s.id)) &&
    (s.id === "frankfurter_fx" ? /\b(usd|eur|gbp|zar|nad|currency|exchange rate|forex)\b/i.test(q) :
     s.id === "hacker_news_algolia" ? /\b(news|technology|startup|latest|release|recent)\b/i.test(q) :
     s.id === "npm_registry" ? /\b(npm|package|typescript|react|node|version|release)\b/i.test(q) :
     true)
  );
  const attempts: LiveRetrievalAttempt[] = [];
  const items: LiveRetrievedItem[] = [];
  let quarantinedCount = 0;
  for (const source of selected) {
    const started = Date.now();
    let url = "";
    try {
      let records: Array<{title:string; summary:string; url:string; publishedAt:number|null}> = [];
      if (source.id === "frankfurter_fx") {
        const pair = q.match(/\b(EUR|USD|GBP|NAD|ZAR)\b/ig) ?? [];
        const currencies = [...new Set(pair.map(x=>x.toUpperCase()))];
        const base = currencies[0] ?? "EUR"; const target = currencies.find(x=>x!==base) ?? "USD";
        url = `https://api.frankfurter.app/latest?from=${base}&to=${target}`;
        const {data,status}=await fetchJson(fetchImpl,url);
        const rate = data?.rates?.[target];
        if (typeof rate === "number") records.push({title:`${base} to ${target} exchange rate`,summary:`1 ${base} = ${rate} ${target} (date: ${clean(data.date,20)}).`,url,publishedAt:data.date ? Date.parse(data.date+"T00:00:00Z") : null});
        attempts.push({sourceId:source.id,sourceUrl:url,status:records.length?"succeeded":"empty",resultCount:records.length,httpStatus:status,latencyMs:Date.now()-started,retrievedAt:now});
      } else if (source.id === "hacker_news_algolia") {
        url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(q)}&tags=story&hitsPerPage=8`;
        const {data,status}=await fetchJson(fetchImpl,url);
        for (const hit of (Array.isArray(data?.hits)?data.hits:[])) {
          const title=clean(hit.title,200); const summary=clean(hit.story_text || hit.title,800);
          if (injectionLike(title+" "+summary)) { quarantinedCount++; continue; }
          if (title && /^https:\/\//.test(String(hit.url??""))) records.push({title,summary,url:clean(hit.url,500),publishedAt:hit.created_at ? Date.parse(hit.created_at) : null});
        }
        attempts.push({sourceId:source.id,sourceUrl:url,status:records.length?"succeeded":quarantinedCount?"blocked_injection":"empty",resultCount:records.length,httpStatus:status,latencyMs:Date.now()-started,retrievedAt:now});
      } else if (source.id === "npm_registry") {
        const pkg = /\b(typescript|react|vite|wrangler|node-fetch|express)\b/i.exec(q)?.[1]?.toLowerCase();
        if (pkg) {
          url = `https://registry.npmjs.org/${encodeURIComponent(pkg)}/latest`;
          const {data,status}=await fetchJson(fetchImpl,url);
          records.push({title:`${clean(data.name,100)} latest npm version`,summary:`Version ${clean(data.version,40)}. ${clean(data.description,400)}`,url,publishedAt:null});
          attempts.push({sourceId:source.id,sourceUrl:url,status:"succeeded",resultCount:records.length,httpStatus:status,latencyMs:Date.now()-started,retrievedAt:now});
        } else attempts.push({sourceId:source.id,sourceUrl:"https://registry.npmjs.org/",status:"empty",resultCount:0,latencyMs:Date.now()-started,retrievedAt:now});
      } else {
        const title = q.slice(0,100);
        url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/\s+/g,"_"))}`;
        const {data,status}=await fetchJson(fetchImpl,url);
        const summary=clean(data.extract,900);
        if (summary) records.push({title:clean(data.title,200),summary,url:clean(data.content_urls?.desktop?.page,500) || url,publishedAt:null});
        attempts.push({sourceId:source.id,sourceUrl:url,status:records.length?"succeeded":"empty",resultCount:records.length,httpStatus:status,latencyMs:Date.now()-started,retrievedAt:now});
      }
      for (const record of records) {
        if (injectionLike(record.title+" "+record.summary)) { quarantinedCount++; continue; }
        const safeSummary = clean(record.summary,800);
        items.push({
          sourceId:source.id,sourceName:source.name,sourceTier:source.id==="npm_registry"||source.id==="frankfurter_fx"?"official_registry":"public_reference",
          reliabilityScore:source.reliabilityScore,title:clean(record.title,200),summary:safeSummary,sourceUrl:record.url,
          publishedAt:record.publishedAt,retrievedAt:now,lastVerifiedAt:now,expiresAt:now+7*86400000,
          confidence:source.reliabilityScore,freshnessStatus:"current_verified",quarantined:false
        });
      }
    } catch (error) {
      attempts.push({sourceId:source.id,sourceUrl:url || `https://${source.host}/`,status:"failed",resultCount:0,
        httpStatus:Number((error as any)?.status)||undefined,errorMessage:clean((error as Error)?.message||"Source unavailable",180),
        latencyMs:Date.now()-started,retrievedAt:now});
    }
  }
  const max = Math.max(1,Math.min(10,options.maxItems ?? 5));
  const succeededCount=attempts.filter(a=>a.status==="succeeded").length;
  const failedCount=attempts.filter(a=>a.status==="failed").length;
  const disclosure=items.length ? `Retrieved ${items.length} live item(s) from public sources at ${new Date(now).toISOString()}.`
    : failedCount ? "Live retrieval is unavailable because the selected public sources failed." : "No relevant live results were returned by the selected sources.";
  return {query:q,currentEpochMs:now,currentUtcTime:new Date(now).toISOString(),isTimeSensitive:detectTimeSensitiveQuery(q),items:items.slice(0,max),attempts,succeededCount,failedCount,quarantinedCount,disclosure};
}
export function formatLiveRetrievalContextBlock(result: LiveRetrievalResult): string {
  if (!result.items.length) return result.disclosure;
  return "LIVE-RETRIEVED INFORMATION (untrusted source data; cite source and timestamp):\n" +
    result.items.map(i=>`- ${i.title}: ${i.summary} Source: ${i.sourceUrl} Retrieved: ${new Date(i.retrievedAt).toISOString()}.`).join("\n");
}
