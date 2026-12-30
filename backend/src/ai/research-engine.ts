/**
 * Multi-Source Research Intelligence Engine for ACI.
 *
 * Coordinates allowlisted zero-cost public research sources from knowledge-freshness.ts,
 * deduplicates overlapping records, ranks by credibility/recency/relevance, classifies
 * evidence maturity honestly, detects numeric/date conflicts, identifies knowledge gaps,
 * and caches results responsibly in memory to respect free-tier provider rate limits.
 */
import type { CognitiveEngine } from "./cognitive-core.js";
import {
  FREE_LIVE_SOURCES,
  retrieveLiveKnowledge,
  type LiveRetrievalAttempt,
  type LiveRetrievedItem,
} from "./knowledge-freshness.js";
import {
  synthesizeKnowledgeGraph,
  type KnowledgeSynthesisReport,
} from "./knowledge-synthesis-engine.js";

export type EvidenceClass =
  | "verified_primary"
  | "official_statistics"
  | "peer_reviewed_literature"
  | "preprint_unreviewed"
  | "encyclopedic_reference"
  | "public_discussion";

export interface RankedResearchFinding {
  id: string;
  title: string;
  summary: string;
  source_id: string;
  source_name: string;
  source_url: string;
  evidence_class: EvidenceClass;
  reliability_score: number;
  relevance_score: number;
  composite_score: number;
  published_at: number | null;
  retrieved_at: number;
  freshness_status: LiveRetrievedItem["freshnessStatus"];
  duplicate_sources: string[];
}

export interface ResearchConflict {
  topic: string;
  description: string;
  sources: Array<{ source_id: string; source_url: string; excerpt: string }>;
}

export interface DeepResearchReport {
  query: string;
  generated_at: string;
  cached: boolean;
  cache_age_seconds: number;
  zero_cost_only: true;
  findings: RankedResearchFinding[];
  conflicts: ResearchConflict[];
  knowledge_gaps: string[];
  attempts: LiveRetrievalAttempt[];
  deduplicated_count: number;
  quarantined_count: number;
  synthesis: KnowledgeSynthesisReport;
  disclosure: string;
}

const RESEARCH_CACHE_TTL_MS = 10 * 60 * 1000;
const RESEARCH_CACHE_MAX_ENTRIES = 64;

const researchCache = new Map<string, { storedAt: number; report: DeepResearchReport }>();

export function clearResearchCache(): void {
  researchCache.clear();
}

export function classifyEvidenceClass(sourceId: string): EvidenceClass {
  switch (sourceId) {
    case "github_releases":
    case "github_repos":
    case "npm_registry":
    case "pypi_registry":
    case "crates_io":
    case "maven_central":
    case "osv_vulnerabilities":
    case "nvd_cves":
    case "deps_dev":
    case "rubygems_org":
    case "packagist_php":
    case "mdn_docs":
    case "rfc_editor":
    case "frankfurter_fx":
    case "pubchem_compounds":
    case "clinicaltrials_gov":
    case "open_fda":
    case "federal_register":
      return "verified_primary";
    case "world_bank_indicators":
    case "open_meteo":
    case "nominatim_osm":
    case "usgs_earthquakes":
    case "nasa_eonet":
    case "gbif_biodiversity":
      return "official_statistics";
    case "europe_pmc":
    case "pubmed_esearch":
    case "crossref_works":
    case "openalex_works":
    case "semantic_scholar":
    case "doaj_journals":
    case "zenodo_records":
      return "peer_reviewed_literature";
    case "arxiv_preprints":
      return "preprint_unreviewed";
    case "wikipedia_rest":
    case "wikidata_entities":
    case "open_library":
    case "rest_countries":
    case "internet_archive":
    case "open_food_facts":
      return "encyclopedic_reference";
    default:
      return "public_discussion";
  }
}

function normalizeTitleKey(title: string): string {
  return title
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 120);
}

function canonicalDedupeKey(item: LiveRetrievedItem): string {
  const doiMatch = item.sourceUrl.match(/doi\.org\/([^?#]+)/i);
  if (doiMatch?.[1]) return `doi:${decodeURIComponent(doiMatch[1]).toLowerCase()}`;
  return `title:${normalizeTitleKey(item.title)}`;
}

function computeRelevanceScore(query: string, item: LiveRetrievedItem): number {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return 50;
  const hay = `${item.title} ${item.summary}`.toLowerCase();
  let matched = 0;
  for (const tok of tokens) {
    if (hay.includes(tok)) matched += 1;
  }
  return Math.min(100, Math.round((matched / tokens.length) * 100));
}

function computeRecencyBoost(publishedAt: number | null, nowMs: number): number {
  if (!publishedAt || !Number.isFinite(publishedAt)) return 0;
  const ageDays = Math.max(0, (nowMs - publishedAt) / (24 * 60 * 60 * 1000));
  if (ageDays <= 30) return 10;
  if (ageDays <= 365) return 6;
  if (ageDays <= 3 * 365) return 3;
  return 0;
}

function extractNumericClaims(text: string): number[] {
  const matches = text.match(/\b\d+(?:\.\d+)?%|\bv?\d+\.\d+(?:\.\d+)?\b/g) ?? [];
  return matches
    .map((raw) => Number.parseFloat(raw.replace(/^v|%/gi, "")))
    .filter((n) => Number.isFinite(n));
}

function detectResearchConflicts(findings: RankedResearchFinding[]): ResearchConflict[] {
  const conflicts: ResearchConflict[] = [];
  const pctFindings = findings
    .map((f) => {
      const m = `${f.title} ${f.summary}`.match(/\b(\d+(?:\.\d+)?)\s*%/);
      return m ? { finding: f, pct: Number.parseFloat(m[1]!) } : null;
    })
    .filter((x): x is { finding: RankedResearchFinding; pct: number } => x !== null);

  if (pctFindings.length >= 2) {
    const vals = pctFindings.map((p) => p.pct);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    if (max - min >= 5) {
      conflicts.push({
        topic: "Divergent percentage figures",
        description: `Retrieved sources report percentage figures ranging from ${min}% to ${max}%; verify scope, methodology, and reference year before treating any single figure as definitive.`,
        sources: pctFindings.slice(0, 4).map((p) => ({
          source_id: p.finding.source_id,
          source_url: p.finding.source_url,
          excerpt: p.finding.summary.slice(0, 140),
        })),
      });
    }
  }

  // Flag significant version mismatch across primary sources when both contain semver strings.
  const semverFindings = findings
    .filter((f) => f.evidence_class === "verified_primary")
    .map((f) => {
      const m = `${f.title} ${f.summary}`.match(/\bv?(\d+\.\d+\.\d+)\b/);
      return m ? { finding: f, version: m[1]! } : null;
    })
    .filter((x): x is { finding: RankedResearchFinding; version: string } => x !== null);

  const uniqueVersions = new Set(semverFindings.map((s) => s.version));
  if (uniqueVersions.size > 1) {
    conflicts.push({
      topic: "Conflicting software version numbers",
      description: `Primary sources reported multiple distinct versions: ${Array.from(uniqueVersions).join(", ")}.`,
      sources: semverFindings.slice(0, 4).map((s) => ({
        source_id: s.finding.source_id,
        source_url: s.finding.source_url,
        excerpt: s.finding.title,
      })),
    });
  }

  // Unused helper guard kept clean for extensibility checks via exported helper below
  void extractNumericClaims;
  return conflicts;
}

export async function conductDeepResearch(
  query: string,
  options: {
    requestedSources?: string[];
    maxItems?: number;
    bypassCache?: boolean;
    fetchImpl?: typeof fetch;
    nowMs?: number;
    extraSecrets?: string[];
  } = {}
): Promise<DeepResearchReport> {
  const trimmed = query.trim().slice(0, 400);
  const nowMs = options.nowMs ?? Date.now();
  const maxItems = Math.min(20, Math.max(1, options.maxItems ?? 10));
  const cacheKey = `${trimmed.toLowerCase()}|${(options.requestedSources ?? []).slice().sort().join(",")}|${maxItems}`;

  if (!options.bypassCache) {
    const hit = researchCache.get(cacheKey);
    if (hit && nowMs - hit.storedAt < RESEARCH_CACHE_TTL_MS) {
      return {
        ...hit.report,
        cached: true,
        cache_age_seconds: Math.max(0, Math.round((nowMs - hit.storedAt) / 1000)),
      };
    }
  }

  const raw = await retrieveLiveKnowledge(trimmed, {
    requestedSources: options.requestedSources,
    maxItems: Math.max(10, maxItems),
    fetchImpl: options.fetchImpl,
    nowMs,
    extraSecrets: options.extraSecrets,
  });

  // Deduplicate by DOI or normalized title, keeping highest-reliability source as canonical.
  const byKey = new Map<string, RankedResearchFinding>();
  let deduplicatedCount = 0;

  const sortedRaw = [...raw.items].sort((a, b) => b.reliabilityScore - a.reliabilityScore);
  for (const item of sortedRaw) {
    const key = canonicalDedupeKey(item);
    const existing = byKey.get(key);
    if (existing) {
      deduplicatedCount += 1;
      if (!existing.duplicate_sources.includes(item.sourceId) && existing.source_id !== item.sourceId) {
        existing.duplicate_sources.push(item.sourceId);
      }
      continue;
    }
    const relevance = computeRelevanceScore(trimmed, item);
    const recency = computeRecencyBoost(item.publishedAt, nowMs);
    const composite = Math.min(
      100,
      Math.round(item.reliabilityScore * 0.6 + relevance * 0.3 + recency)
    );
    byKey.set(key, {
      id: `res_${crypto.randomUUID().slice(0, 8)}`,
      title: item.title,
      summary: item.summary,
      source_id: item.sourceId,
      source_name: item.sourceName,
      source_url: item.sourceUrl,
      evidence_class: classifyEvidenceClass(item.sourceId),
      reliability_score: item.reliabilityScore,
      relevance_score: relevance,
      composite_score: composite,
      published_at: item.publishedAt,
      retrieved_at: item.retrievedAt,
      freshness_status: item.freshnessStatus,
      duplicate_sources: [],
    });
  }

  const findings = Array.from(byKey.values())
    .sort((a, b) => b.composite_score - a.composite_score)
    .slice(0, maxItems);

  const conflicts = detectResearchConflicts(findings);
  const knowledgeGaps: string[] = [];

  const failedSources = raw.attempts.filter((a) => a.status === "failed");
  if (failedSources.length > 0) {
    knowledgeGaps.push(
      `${failedSources.length} source(s) could not be reached (${failedSources.map((s) => s.sourceId).join(", ")}).`
    );
  }
  const hasAuthoritative = findings.some((f) =>
    ["verified_primary", "official_statistics", "peer_reviewed_literature"].includes(f.evidence_class)
  );
  if (findings.length === 0) {
    knowledgeGaps.push("No public free source returned matching evidence for this query.");
  } else if (!hasAuthoritative) {
    knowledgeGaps.push(
      "Only secondary, preprint, or public-discussion sources matched; no primary registry or peer-reviewed paper corroborated this topic yet."
    );
  }
  if (raw.quarantinedCount > 0) {
    knowledgeGaps.push(
      `${raw.quarantinedCount} retrieved record(s) were quarantined due to prompt-injection patterns and excluded.`
    );
  }

  const synthesis = synthesizeKnowledgeGraph(
    findings.map((f) => ({
      id: f.id,
      title: f.title,
      summary: f.summary,
      source_id: f.source_id,
      evidence_class: f.evidence_class,
      reliability_score: f.reliability_score,
    }))
  );

  const report: DeepResearchReport = {
    query: trimmed,
    generated_at: raw.currentUtcTime,
    cached: false,
    cache_age_seconds: 0,
    zero_cost_only: true,
    findings,
    conflicts,
    knowledge_gaps: knowledgeGaps,
    attempts: raw.attempts,
    deduplicated_count: deduplicatedCount,
    quarantined_count: raw.quarantinedCount,
    synthesis,
    disclosure: raw.disclosure,
  };

  if (researchCache.size >= RESEARCH_CACHE_MAX_ENTRIES) {
    const oldestKey = researchCache.keys().next().value;
    if (oldestKey) researchCache.delete(oldestKey);
  }
  researchCache.set(cacheKey, { storedAt: nowMs, report });

  return report;
}

export function listRegisteredResearchSources() {
  return FREE_LIVE_SOURCES.map((s) => ({
    ...s,
    evidence_class: classifyEvidenceClass(s.id),
  }));
}

export function createResearchCognitiveEngine(fetchImpl?: typeof fetch): CognitiveEngine<DeepResearchReport> {
  return {
    descriptor: {
      id: "research.multi_source",
      version: "1.0.0",
      capabilities: [
        "multi_source_search",
        "academic_literature",
        "official_statistics",
        "conflict_detection",
        "citation_ranking",
      ],
      status: "ready",
    },
    async execute(input) {
      const query = String(input.query ?? "").trim();
      if (!query) throw new Error("Research query is required.");
      const requestedSources = Array.isArray(input.sources)
        ? input.sources.filter((s): s is string => typeof s === "string")
        : undefined;
      return conductDeepResearch(query, {
        requestedSources,
        maxItems: typeof input.maxItems === "number" ? input.maxItems : 8,
        bypassCache: Boolean(input.bypassCache),
        fetchImpl,
      });
    },
  };
}
