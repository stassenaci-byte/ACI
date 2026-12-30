/**
 * Zero-Cost, Keyless Open-Source Intelligence Connectors (28 additional sources).
 *
 * Extends ACI's live retrieval stack from 12 to 40 allowlisted, $0 public APIs
 * covering software security (OSV, NIST NVD), package/dependency graphs (PyPI, Crates,
 * Maven Central, RubyGems, Packagist, Google deps.dev), code repositories (GitHub),
 * engineering Q&A (StackOverflow), open books & papers (Open Library, Semantic Scholar,
 * DOAJ, CERN Zenodo), chemistry/biology/health (PubChem, ClinicalTrials.gov, OpenFDA,
 * GBIF), earth/space hazards (Open-Meteo, USGS Earthquakes, NASA EONET), nutrition
 * (Open Food Facts), countries/maps/policy (REST Countries, OpenStreetMap, Federal Register),
 * web/protocol specs (MDN, IETF RFC), and archival knowledge (Internet Archive).
 *
 * Every outbound request enforces HTTPS, timeout bounds, secret redaction, and
 * prompt-injection quarantine via shared callbacks from knowledge-freshness.ts.
 */
import type {
  DynamicTimeContext,
  LiveRetrievalAttempt,
  LiveRetrievedItem,
  LiveSourceDescriptor,
} from "./knowledge-freshness.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const USER_AGENT = "ACI-OpenSourceIntelligence/1.0 (+https://aci.stassenaci.workers.dev)";

export const EXTRA_FREE_OPEN_SOURCES: ReadonlyArray<LiveSourceDescriptor> = [
  { id: "osv_vulnerabilities", name: "Google OSV Vulnerability Database", categories: ["security", "cve", "vulnerability", "advisory"], zeroCost: true, requiresKey: false, host: "api.osv.dev", reliabilityScore: 95 },
  { id: "pypi_registry", name: "PyPI Package Registry", categories: ["packages", "python", "versions", "developer"], zeroCost: true, requiresKey: false, host: "pypi.org", reliabilityScore: 94 },
  { id: "crates_io", name: "crates.io Rust Registry", categories: ["packages", "rust", "versions", "developer"], zeroCost: true, requiresKey: false, host: "crates.io", reliabilityScore: 93 },
  { id: "maven_central", name: "Maven Central (Java/Kotlin/Android)", categories: ["packages", "kotlin", "java", "android", "gradle"], zeroCost: true, requiresKey: false, host: "search.maven.org", reliabilityScore: 94 },
  { id: "github_repos", name: "GitHub Public Repository Search", categories: ["software", "open_source", "code", "developer"], zeroCost: true, requiresKey: false, host: "api.github.com", reliabilityScore: 86 },
  { id: "stackoverflow_exchange", name: "Stack Overflow Q&A Search", categories: ["programming", "debugging", "developer", "engineering"], zeroCost: true, requiresKey: false, host: "api.stackexchange.com", reliabilityScore: 76 },
  { id: "open_library", name: "Open Library Books Index", categories: ["books", "literature", "reference", "education"], zeroCost: true, requiresKey: false, host: "openlibrary.org", reliabilityScore: 82 },
  { id: "semantic_scholar", name: "Semantic Scholar Academic Graph", categories: ["research", "science", "academic", "papers", "citations"], zeroCost: true, requiresKey: false, host: "api.semanticscholar.org", reliabilityScore: 89 },
  { id: "doaj_journals", name: "DOAJ Open Access Journals", categories: ["research", "science", "open_access", "academic"], zeroCost: true, requiresKey: false, host: "doaj.org", reliabilityScore: 85 },
  { id: "mdn_docs", name: "MDN Web Docs Search", categories: ["web", "javascript", "typescript", "html", "css", "http", "docs"], zeroCost: true, requiresKey: false, host: "developer.mozilla.org", reliabilityScore: 96 },
  { id: "rfc_editor", name: "IETF RFC Standards Index", categories: ["protocols", "networking", "standards", "security", "http"], zeroCost: true, requiresKey: false, host: "www.rfc-editor.org", reliabilityScore: 96 },
  { id: "open_meteo", name: "Open-Meteo Weather & Climate API", categories: ["weather", "climate", "forecast", "science"], zeroCost: true, requiresKey: false, host: "api.open-meteo.com", reliabilityScore: 89 },
  { id: "rest_countries", name: "REST Countries Public Facts", categories: ["geography", "countries", "currencies", "reference"], zeroCost: true, requiresKey: false, host: "restcountries.com", reliabilityScore: 84 },
  { id: "nominatim_osm", name: "OpenStreetMap Nominatim Geocoding", categories: ["maps", "places", "coordinates", "geography"], zeroCost: true, requiresKey: false, host: "nominatim.openstreetmap.org", reliabilityScore: 86 },
  { id: "internet_archive", name: "Internet Archive Open Catalog", categories: ["archive", "history", "books", "media", "preservation"], zeroCost: true, requiresKey: false, host: "archive.org", reliabilityScore: 79 },
  { id: "deps_dev", name: "Google Open Source Insights (deps.dev)", categories: ["packages", "dependencies", "licenses", "security", "developer"], zeroCost: true, requiresKey: false, host: "api.deps.dev", reliabilityScore: 95 },
  { id: "nvd_cves", name: "NIST National Vulnerability Database (NVD)", categories: ["security", "cve", "vulnerability", "cybersecurity"], zeroCost: true, requiresKey: false, host: "services.nvd.nist.gov", reliabilityScore: 97 },
  { id: "rubygems_org", name: "RubyGems Package Registry", categories: ["packages", "ruby", "versions", "developer"], zeroCost: true, requiresKey: false, host: "rubygems.org", reliabilityScore: 91 },
  { id: "packagist_php", name: "Packagist PHP Composer Registry", categories: ["packages", "php", "composer", "versions", "developer"], zeroCost: true, requiresKey: false, host: "packagist.org", reliabilityScore: 90 },
  { id: "pubchem_compounds", name: "NIH PubChem Chemistry Database", categories: ["chemistry", "science", "molecules", "health"], zeroCost: true, requiresKey: false, host: "pubchem.ncbi.nlm.nih.gov", reliabilityScore: 96 },
  { id: "clinicaltrials_gov", name: "NIH ClinicalTrials.gov Registry", categories: ["medicine", "clinical", "trials", "health", "science"], zeroCost: true, requiresKey: false, host: "clinicaltrials.gov", reliabilityScore: 95 },
  { id: "open_fda", name: "US FDA Open Safety & Recall API", categories: ["medicine", "safety", "recalls", "health", "regulatory"], zeroCost: true, requiresKey: false, host: "api.fda.gov", reliabilityScore: 94 },
  { id: "gbif_biodiversity", name: "GBIF Global Biodiversity Taxonomy", categories: ["biology", "species", "ecology", "science"], zeroCost: true, requiresKey: false, host: "api.gbif.org", reliabilityScore: 92 },
  { id: "usgs_earthquakes", name: "USGS Real-Time Seismic Feed", categories: ["earth", "geophysics", "earthquakes", "hazards", "science"], zeroCost: true, requiresKey: false, host: "earthquake.usgs.gov", reliabilityScore: 97 },
  { id: "nasa_eonet", name: "NASA EONET Natural Events Tracker", categories: ["earth", "space", "climate", "hazards", "science"], zeroCost: true, requiresKey: false, host: "eonet.gsfc.nasa.gov", reliabilityScore: 95 },
  { id: "zenodo_records", name: "CERN Zenodo Open Science Repository", categories: ["research", "datasets", "open_science", "software", "academic"], zeroCost: true, requiresKey: false, host: "zenodo.org", reliabilityScore: 91 },
  { id: "open_food_facts", name: "Open Food Facts Nutrition Database", categories: ["nutrition", "food", "health", "chemistry"], zeroCost: true, requiresKey: false, host: "world.openfoodfacts.org", reliabilityScore: 80 },
  { id: "federal_register", name: "US Federal Register Policy & Rules", categories: ["law", "policy", "regulation", "government"], zeroCost: true, requiresKey: false, host: "www.federalregister.gov", reliabilityScore: 94 },
];

export const EXTRA_OPEN_SOURCE_IDS = new Set(EXTRA_FREE_OPEN_SOURCES.map((s) => s.id));

export function selectExtraSourcesForQuery(query: string): string[] {
  const chosen: string[] = [];
  if (/\b(?:cve|vuln|vulnerability|osv|ghsa|advisory|security flaw|exploit)\b/i.test(query)) chosen.push("osv_vulnerabilities");
  if (/\b(?:pypi|pip|python package|django|fastapi|pytorch|numpy|pandas)\b/i.test(query)) chosen.push("pypi_registry");
  if (/\b(?:crate|crates\.io|cargo|rust package|tokio|serde)\b/i.test(query)) chosen.push("crates_io");
  if (/\b(?:maven|gradle|kotlin|compose|retrofit|okhttp|moshi|junit|android library)\b/i.test(query)) chosen.push("maven_central");
  if (/\b(?:open source|github repo|repository|library alternative|framework)\b/i.test(query)) chosen.push("github_repos");
  if (/\b(?:stack overflow|exception|stacktrace|compile error|how to fix)\b/i.test(query)) chosen.push("stackoverflow_exchange");
  if (/\b(?:book|books|author|isbn|textbook|novel|reading list)\b/i.test(query)) chosen.push("open_library");
  if (/\b(?:semantic scholar|citation|citations|peer reviewed|survey paper)\b/i.test(query)) chosen.push("semantic_scholar");
  if (/\b(?:doaj|open access journal|open-access)\b/i.test(query)) chosen.push("doaj_journals");
  if (/\b(?:mdn|css|html5|web api|fetch api|dom|cors|service worker|ecmascript)\b/i.test(query)) chosen.push("mdn_docs");
  if (/\b(?:rfc|ietf|http\/2|http\/3|tls|oauth|dns|websocket|jwt|smtp)\b/i.test(query)) chosen.push("rfc_editor");
  if (/\b(?:weather|forecast|temperature|rain|humidity|wind speed)\b/i.test(query)) chosen.push("open_meteo");
  if (/\b(?:capital of|currency of|flag of|country info|dialing code)\b/i.test(query)) chosen.push("rest_countries");
  if (/\b(?:coordinates|latitude|longitude|geocode|openstreetmap|where is)\b/i.test(query)) chosen.push("nominatim_osm");
  if (/\b(?:internet archive|archive\.org|wayback|public domain book|historical scan)\b/i.test(query)) chosen.push("internet_archive");
  if (/\b(?:deps\.dev|dependency graph|license check|open source insights|advisories)\b/i.test(query)) chosen.push("deps_dev");
  if (/\b(?:cve-\d{4}-\d+|nvd|nist|cvss|national vulnerability)\b/i.test(query)) chosen.push("nvd_cves");
  if (/\b(?:rubygem|rubygems|rails gem|ruby package)\b/i.test(query)) chosen.push("rubygems_org");
  if (/\b(?:packagist|composer|laravel package|php package)\b/i.test(query)) chosen.push("packagist_php");
  if (/\b(?:pubchem|molecule|molecular weight|chemical formula|compound|smiles)\b/i.test(query)) chosen.push("pubchem_compounds");
  if (/\b(?:clinical trial|clinicaltrials|phase [123]|randomized trial|nct\d+)\b/i.test(query)) chosen.push("clinicaltrials_gov");
  if (/\b(?:fda|drug recall|adverse event|medication safety|openfda)\b/i.test(query)) chosen.push("open_fda");
  if (/\b(?:species|taxonomy|biodiversity|gbif|genus|scientific name|wildlife)\b/i.test(query)) chosen.push("gbif_biodiversity");
  if (/\b(?:earthquake|seismic|usgs|magnitude|tremor|fault line)\b/i.test(query)) chosen.push("usgs_earthquakes");
  if (/\b(?:wildfire|volcano|cyclone|hurricane|eonet|nasa event|natural event)\b/i.test(query)) chosen.push("nasa_eonet");
  if (/\b(?:zenodo|open dataset|cern|research dataset)\b/i.test(query)) chosen.push("zenodo_records");
  if (/\b(?:nutrition|ingredient|calories|open food facts|barcode food)\b/i.test(query)) chosen.push("open_food_facts");
  if (/\b(?:federal register|regulation|policy rule|executive order|cfr)\b/i.test(query)) chosen.push("federal_register");
  return chosen;
}

export interface ConnectorDeps {
  fetchImpl: typeof fetch;
  timeoutMs: number;
  clock: DynamicTimeContext;
  extraSecrets: string[];
  extractSafeText: (text: string, maxLen: number, extraSecrets: string[]) => { safe: string; blocked: boolean };
  safeHttpsSourceUrl: (rawUrl: unknown, fallbackUrl: string, allowedHost?: string) => string;
}

async function fetchJsonSafe(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  init?: RequestInit
): Promise<{ status: number; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      ...init,
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
        ...(init?.headers ?? {}),
      },
      signal: controller.signal,
    });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function runExtraOpenSourceConnector(
  sourceId: string,
  query: string,
  deps: ConnectorDeps
): Promise<{ items: LiveRetrievedItem[]; attempt: LiveRetrievalAttempt; quarantined: number }> {
  const start = Date.now();
  const items: LiveRetrievedItem[] = [];
  let quarantined = 0;
  let url = "";
  let status = 0;

  const pushSafeItem = (candidate: {
    sourceName: string;
    sourceTier: LiveRetrievedItem["sourceTier"];
    reliabilityScore: number;
    title: string;
    summary: string;
    sourceUrl: string;
    fallbackUrl: string;
    allowedHost?: string;
    publishedAt?: number | null;
    freshnessStatus?: LiveRetrievedItem["freshnessStatus"];
    confidence?: number;
    ttlDays?: number;
  }) => {
    const t = deps.extractSafeText(candidate.title, 180, deps.extraSecrets);
    const s = deps.extractSafeText(candidate.summary, 360, deps.extraSecrets);
    if (t.blocked || s.blocked) {
      quarantined += 1;
      return;
    }
    if (!t.safe) return;
    items.push({
      sourceId,
      sourceName: candidate.sourceName,
      sourceTier: candidate.sourceTier,
      reliabilityScore: candidate.reliabilityScore,
      title: t.safe,
      summary: s.safe || t.safe,
      sourceUrl: deps.safeHttpsSourceUrl(candidate.sourceUrl, candidate.fallbackUrl, candidate.allowedHost),
      publishedAt: candidate.publishedAt ?? null,
      retrievedAt: deps.clock.epochMs,
      lastVerifiedAt: candidate.freshnessStatus === "current_verified" ? deps.clock.epochMs : 0,
      expiresAt: deps.clock.epochMs + (candidate.ttlDays ?? 14) * DAY_MS,
      confidence: candidate.confidence ?? candidate.reliabilityScore,
      freshnessStatus: candidate.freshnessStatus ?? "unverified",
      quarantined: false,
    });
  };

  if (sourceId === "osv_vulnerabilities") {
    const ghsaOrCve = query.match(/\b((?:CVE|GHSA|PYSEC|RUSTSEC)-[A-Za-z0-9-]+)\b/i)?.[1];
    if (ghsaOrCve) {
      url = `https://api.osv.dev/v1/vulns/${encodeURIComponent(ghsaOrCve.toUpperCase())}`;
      const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
      status = res.status;
      const v = res.data as { id?: string; summary?: string; details?: string; published?: string } | null;
      if (v?.id) {
        pushSafeItem({
          sourceName: "Google OSV Vulnerability Database",
          sourceTier: "official_registry",
          reliabilityScore: 95,
          title: v.id,
          summary: v.summary || v.details || "OSV vulnerability advisory record.",
          sourceUrl: `https://osv.dev/vulnerability/${encodeURIComponent(v.id)}`,
          fallbackUrl: "https://osv.dev/",
          allowedHost: "osv.dev",
          publishedAt: v.published ? Date.parse(v.published) || null : null,
          freshnessStatus: "current_verified",
          ttlDays: 7,
        });
      }
    } else {
      const pkg = query.replace(/[^a-zA-Z0-9._@/-]/g, " ").trim().split(/\s+/).find((w) => w.length >= 2) ?? "lodash";
      url = "https://api.osv.dev/v1/query";
      const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ package: { name: pkg, ecosystem: "npm" } }),
      });
      status = res.status;
      const vulns = ((res.data as { vulns?: Array<{ id?: string; summary?: string; published?: string }> } | null)?.vulns ?? []).slice(0, 3);
      for (const v of vulns) {
        if (!v.id) continue;
        pushSafeItem({
          sourceName: "Google OSV Vulnerability Database",
          sourceTier: "official_registry",
          reliabilityScore: 95,
          title: `${v.id} (${pkg})`,
          summary: v.summary || "Known vulnerability reported in OSV.",
          sourceUrl: `https://osv.dev/vulnerability/${encodeURIComponent(v.id)}`,
          fallbackUrl: "https://osv.dev/",
          allowedHost: "osv.dev",
          publishedAt: v.published ? Date.parse(v.published) || null : null,
          freshnessStatus: "current_verified",
          ttlDays: 7,
        });
      }
    }
  } else if (sourceId === "pypi_registry") {
    const pkg = query.toLowerCase().match(/\b([a-z0-9][a-z0-9._-]{1,40})\b/g)?.find((w) => !["pypi", "pip", "python", "package", "latest", "version"].includes(w)) ?? "requests";
    url = `https://pypi.org/pypi/${encodeURIComponent(pkg)}/json`;
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const info = (res.data as { info?: { name?: string; version?: string; summary?: string; license?: string; home_page?: string } } | null)?.info;
    if (info?.name && info?.version) {
      pushSafeItem({
        sourceName: "PyPI Package Registry",
        sourceTier: "official_registry",
        reliabilityScore: 94,
        title: `${info.name} ${info.version} (PyPI)`,
        summary: `${info.summary ?? "Python package on PyPI."}${info.license ? ` [license: ${info.license}]` : ""}`,
        sourceUrl: `https://pypi.org/project/${encodeURIComponent(info.name)}/`,
        fallbackUrl: "https://pypi.org/",
        allowedHost: "pypi.org",
        freshnessStatus: "current_verified",
        ttlDays: 7,
      });
    }
  } else if (sourceId === "deps_dev") {
    const pkg = query.replace(/[^a-zA-Z0-9@_./-]/g, " ").trim().split(/\s+/).find((w) => w.length >= 2) ?? "lodash";
    const system = /\b(?:pypi|python)\b/i.test(query) ? "PYPI" : /\b(?:cargo|rust)\b/i.test(query) ? "CARGO" : /\b(?:maven|kotlin|java)\b/i.test(query) ? "MAVEN" : "NPM";
    url = `https://api.deps.dev/v3/systems/${system}/packages/${encodeURIComponent(pkg)}`;
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const d = res.data as { packageKey?: { name?: string }; versions?: Array<{ versionKey?: { version?: string }; isDefault?: boolean; publishedAt?: string }> } | null;
    const latest = d?.versions?.find((v) => v.isDefault) ?? d?.versions?.[d.versions.length - 1];
    if (d?.packageKey?.name) {
      pushSafeItem({
        sourceName: "Google Open Source Insights (deps.dev)",
        sourceTier: "official_registry",
        reliabilityScore: 95,
        title: `${system}: ${d.packageKey.name}${latest?.versionKey?.version ? ` v${latest.versionKey.version}` : ""}`,
        summary: `Tracked ${d.versions?.length ?? 0} published version(s) in deps.dev dependency graph.`,
        sourceUrl: `https://deps.dev/${system.toLowerCase()}/${encodeURIComponent(d.packageKey.name)}`,
        fallbackUrl: "https://deps.dev/",
        allowedHost: "deps.dev",
        freshnessStatus: "current_verified",
        ttlDays: 1,
      });
    }
  } else if (sourceId === "nvd_cves") {
    const cveMatch = query.match(/CVE-\d{4}-\d{4,7}/i);
    const u = new URL("https://services.nvd.nist.gov/rest/json/cves/2.0");
    if (cveMatch) u.searchParams.set("cveId", cveMatch[0].toUpperCase());
    else {
      u.searchParams.set("keywordSearch", query.slice(0, 80));
      u.searchParams.set("resultsPerPage", "3");
    }
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const vulns = ((res.data as { vulnerabilities?: Array<{ cve?: { id?: string; descriptions?: Array<{ lang?: string; value?: string }>; metrics?: { cvssMetricV31?: Array<{ cvssData?: { baseScore?: number; baseSeverity?: string } }> } } }> } | null)?.vulnerabilities ?? []).slice(0, 3);
    for (const v of vulns) {
      const cve = v.cve;
      if (!cve?.id) continue;
      const desc = cve.descriptions?.find((d) => d.lang === "en")?.value ?? "NIST NVD vulnerability record.";
      const cvss = cve.metrics?.cvssMetricV31?.[0]?.cvssData;
      pushSafeItem({
        sourceName: "NIST National Vulnerability Database (NVD)",
        sourceTier: "official_registry",
        reliabilityScore: 97,
        title: `${cve.id}${cvss?.baseScore ? ` (CVSS ${cvss.baseScore} ${cvss.baseSeverity ?? ""})` : ""}`,
        summary: desc,
        sourceUrl: `https://nvd.nist.gov/vuln/detail/${encodeURIComponent(cve.id)}`,
        fallbackUrl: "https://nvd.nist.gov/",
        allowedHost: "nvd.nist.gov",
        freshnessStatus: "current_verified",
        ttlDays: 1,
      });
    }
  } else if (sourceId === "rubygems_org") {
    const u = new URL("https://rubygems.org/api/v1/search.json");
    u.searchParams.set("query", query.slice(0, 80));
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const gems = Array.isArray(res.data) ? (res.data as Array<{ name?: string; version?: string; info?: string; project_uri?: string }>) : [];
    for (const g of gems.slice(0, 3)) {
      if (!g.name) continue;
      pushSafeItem({
        sourceName: "RubyGems Package Registry",
        sourceTier: "official_registry",
        reliabilityScore: 91,
        title: `${g.name} v${g.version ?? "latest"}`,
        summary: g.info ?? "RubyGem package metadata.",
        sourceUrl: deps.safeHttpsSourceUrl(g.project_uri, `https://rubygems.org/gems/${encodeURIComponent(g.name)}`, "rubygems.org"),
        fallbackUrl: "https://rubygems.org/",
        allowedHost: "rubygems.org",
      });
    }
  } else if (sourceId === "packagist_php") {
    const u = new URL("https://packagist.org/search.json");
    u.searchParams.set("q", query.slice(0, 80));
    u.searchParams.set("per_page", "3");
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const pkgs = ((res.data as { results?: Array<{ name?: string; description?: string; url?: string; downloads?: number }> } | null)?.results ?? []).slice(0, 3);
    for (const p of pkgs) {
      if (!p.name) continue;
      pushSafeItem({
        sourceName: "Packagist PHP Composer Registry",
        sourceTier: "official_registry",
        reliabilityScore: 90,
        title: p.name,
        summary: `${p.description ?? "PHP Composer package."} (downloads: ${p.downloads?.toLocaleString("en-US") ?? "n/a"})`,
        sourceUrl: deps.safeHttpsSourceUrl(p.url, "https://packagist.org/", "packagist.org"),
        fallbackUrl: "https://packagist.org/",
        allowedHost: "packagist.org",
      });
    }
  } else if (sourceId === "pubchem_compounds") {
    const term = query.replace(/\b(?:pubchem|molecule|molecular|weight|chemical|formula|compound|smiles|what|is)\b/gi, " ").trim().split(/\s+/).find((w) => w.length >= 2) ?? "caffeine";
    url = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(term)}/property/MolecularFormula,MolecularWeight,IUPACName/JSON`;
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const props = ((res.data as { PropertyTable?: { Properties?: Array<{ CID?: number; MolecularFormula?: string; MolecularWeight?: string | number; IUPACName?: string }> } } | null)?.PropertyTable?.Properties ?? []).slice(0, 2);
    for (const p of props) {
      if (!p.CID) continue;
      pushSafeItem({
        sourceName: "NIH PubChem Chemistry Database",
        sourceTier: "official_registry",
        reliabilityScore: 96,
        title: `${term} (CID ${p.CID}, ${p.MolecularFormula ?? "n/a"})`,
        summary: `Molecular weight: ${p.MolecularWeight ?? "n/a"} g/mol. IUPAC: ${p.IUPACName ?? "n/a"}.`,
        sourceUrl: `https://pubchem.ncbi.nlm.nih.gov/compound/${encodeURIComponent(String(p.CID))}`,
        fallbackUrl: "https://pubchem.ncbi.nlm.nih.gov/",
        allowedHost: "pubchem.ncbi.nlm.nih.gov",
        freshnessStatus: "current_verified",
      });
    }
  } else if (sourceId === "clinicaltrials_gov") {
    const u = new URL("https://clinicaltrials.gov/api/v2/studies");
    u.searchParams.set("query.term", query.slice(0, 100));
    u.searchParams.set("pageSize", "3");
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const studies = ((res.data as { studies?: Array<{ protocolSection?: { identificationModule?: { nctId?: string; briefTitle?: string }; statusModule?: { overallStatus?: string } } }> } | null)?.studies ?? []).slice(0, 3);
    for (const s of studies) {
      const id = s.protocolSection?.identificationModule?.nctId;
      const title = s.protocolSection?.identificationModule?.briefTitle;
      if (!id || !title) continue;
      pushSafeItem({
        sourceName: "NIH ClinicalTrials.gov Registry",
        sourceTier: "official_registry",
        reliabilityScore: 95,
        title: `${id}: ${title}`,
        summary: `Overall status: ${s.protocolSection?.statusModule?.overallStatus ?? "UNKNOWN"}.`,
        sourceUrl: `https://clinicaltrials.gov/study/${encodeURIComponent(id)}`,
        fallbackUrl: "https://clinicaltrials.gov/",
        allowedHost: "clinicaltrials.gov",
        freshnessStatus: "current_verified",
      });
    }
  } else if (sourceId === "open_fda") {
    const u = new URL("https://api.fda.gov/drug/label.json");
    u.searchParams.set("search", `openfda.generic_name:"${query.slice(0, 60).replace(/"/g, "")}"`);
    u.searchParams.set("limit", "2");
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const results = ((res.data as { results?: Array<{ openfda?: { brand_name?: string[]; generic_name?: string[] }; indications_and_usage?: string[] }> } | null)?.results ?? []).slice(0, 2);
    for (const r of results) {
      const name = r.openfda?.brand_name?.[0] ?? r.openfda?.generic_name?.[0];
      if (!name) continue;
      pushSafeItem({
        sourceName: "US FDA Open Safety & Recall API",
        sourceTier: "official_registry",
        reliabilityScore: 94,
        title: `FDA Label: ${name}`,
        summary: r.indications_and_usage?.[0] ?? "Official FDA drug labeling record.",
        sourceUrl: "https://open.fda.gov/",
        fallbackUrl: "https://open.fda.gov/",
        allowedHost: "open.fda.gov",
        freshnessStatus: "current_verified",
      });
    }
  } else if (sourceId === "gbif_biodiversity") {
    const u = new URL("https://api.gbif.org/v1/species/match");
    u.searchParams.set("name", query.slice(0, 80));
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const sp = res.data as { usageKey?: number; scientificName?: string; kingdom?: string; family?: string; status?: string } | null;
    if (sp?.usageKey && sp.scientificName) {
      pushSafeItem({
        sourceName: "GBIF Global Biodiversity Taxonomy",
        sourceTier: "official_registry",
        reliabilityScore: 92,
        title: sp.scientificName,
        summary: `Kingdom: ${sp.kingdom ?? "n/a"}, Family: ${sp.family ?? "n/a"}, Status: ${sp.status ?? "n/a"}.`,
        sourceUrl: `https://www.gbif.org/species/${encodeURIComponent(String(sp.usageKey))}`,
        fallbackUrl: "https://www.gbif.org/",
        allowedHost: "www.gbif.org",
      });
    }
  } else if (sourceId === "usgs_earthquakes") {
    url = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson";
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const feats = ((res.data as { features?: Array<{ id?: string; properties?: { title?: string; mag?: number; place?: string; url?: string; time?: number } }> } | null)?.features ?? []).slice(0, 3);
    for (const f of feats) {
      const p = f.properties;
      if (!p?.title) continue;
      pushSafeItem({
        sourceName: "USGS Real-Time Seismic Feed",
        sourceTier: "official_registry",
        reliabilityScore: 97,
        title: p.title,
        summary: `Magnitude ${p.mag ?? "n/a"} near ${p.place ?? "unknown location"}.`,
        sourceUrl: deps.safeHttpsSourceUrl(p.url, "https://earthquake.usgs.gov/", "earthquake.usgs.gov"),
        fallbackUrl: "https://earthquake.usgs.gov/",
        allowedHost: "earthquake.usgs.gov",
        publishedAt: typeof p.time === "number" ? p.time : null,
        freshnessStatus: "current_verified",
        ttlDays: 1,
      });
    }
  } else if (sourceId === "nasa_eonet") {
    url = "https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=3";
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const events = ((res.data as { events?: Array<{ id?: string; title?: string; categories?: Array<{ title?: string }>; link?: string }> } | null)?.events ?? []).slice(0, 3);
    for (const e of events) {
      if (!e.title) continue;
      const cat = e.categories?.map((c) => c.title).filter(Boolean).join(", ") || "Natural event";
      pushSafeItem({
        sourceName: "NASA EONET Natural Events Tracker",
        sourceTier: "official_registry",
        reliabilityScore: 95,
        title: e.title,
        summary: `Category: ${cat} (active NASA Earth Observatory event).`,
        sourceUrl: deps.safeHttpsSourceUrl(e.link, "https://eonet.gsfc.nasa.gov/", "eonet.gsfc.nasa.gov"),
        fallbackUrl: "https://eonet.gsfc.nasa.gov/",
        allowedHost: "eonet.gsfc.nasa.gov",
        freshnessStatus: "current_verified",
        ttlDays: 1,
      });
    }
  } else if (sourceId === "zenodo_records") {
    const u = new URL("https://zenodo.org/api/records");
    u.searchParams.set("q", query.slice(0, 100));
    u.searchParams.set("size", "3");
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const hits = ((res.data as { hits?: { hits?: Array<{ id?: number; metadata?: { title?: string; description?: string; publication_date?: string }; links?: { html?: string } }> } } | null)?.hits?.hits ?? []).slice(0, 3);
    for (const h of hits) {
      if (!h.metadata?.title) continue;
      pushSafeItem({
        sourceName: "CERN Zenodo Open Science Repository",
        sourceTier: "official_registry",
        reliabilityScore: 91,
        title: h.metadata.title,
        summary: (h.metadata.description ?? "Open science record on CERN Zenodo.").replace(/<[^>]+>/g, " "),
        sourceUrl: deps.safeHttpsSourceUrl(h.links?.html, "https://zenodo.org/", "zenodo.org"),
        fallbackUrl: "https://zenodo.org/",
        allowedHost: "zenodo.org",
      });
    }
  } else if (sourceId === "open_food_facts") {
    const u = new URL("https://world.openfoodfacts.org/cgi/search.pl");
    u.searchParams.set("search_terms", query.slice(0, 80));
    u.searchParams.set("search_simple", "1");
    u.searchParams.set("action", "process");
    u.searchParams.set("json", "1");
    u.searchParams.set("page_size", "2");
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const products = ((res.data as { products?: Array<{ code?: string; product_name?: string; brands?: string; nutriscore_grade?: string; nutriments?: { "energy-kcal_100g"?: number } }> } | null)?.products ?? []).slice(0, 2);
    for (const p of products) {
      if (!p.product_name) continue;
      pushSafeItem({
        sourceName: "Open Food Facts Nutrition Database",
        sourceTier: "encyclopedia",
        reliabilityScore: 80,
        title: `${p.product_name}${p.brands ? ` (${p.brands})` : ""}`,
        summary: `Nutri-Score: ${(p.nutriscore_grade ?? "n/a").toUpperCase()}, Energy: ${p.nutriments?.["energy-kcal_100g"] ?? "n/a"} kcal/100g.`,
        sourceUrl: p.code ? `https://world.openfoodfacts.org/product/${encodeURIComponent(p.code)}` : "https://world.openfoodfacts.org/",
        fallbackUrl: "https://world.openfoodfacts.org/",
        allowedHost: "world.openfoodfacts.org",
      });
    }
  } else if (sourceId === "federal_register") {
    const u = new URL("https://www.federalregister.gov/api/v1/documents.json");
    u.searchParams.set("conditions[term]", query.slice(0, 100));
    u.searchParams.set("per_page", "3");
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const docs = ((res.data as { results?: Array<{ document_number?: string; title?: string; abstract?: string; html_url?: string; publication_date?: string }> } | null)?.results ?? []).slice(0, 3);
    for (const d of docs) {
      if (!d.title) continue;
      pushSafeItem({
        sourceName: "US Federal Register Policy & Rules",
        sourceTier: "official_registry",
        reliabilityScore: 94,
        title: `${d.document_number ? `${d.document_number}: ` : ""}${d.title}`,
        summary: d.abstract ?? `Published ${d.publication_date ?? "recently"} in the US Federal Register.`,
        sourceUrl: deps.safeHttpsSourceUrl(d.html_url, "https://www.federalregister.gov/", "www.federalregister.gov"),
        fallbackUrl: "https://www.federalregister.gov/",
        allowedHost: "www.federalregister.gov",
        freshnessStatus: "current_verified",
      });
    }
  } else if (sourceId === "crates_io") {
    const u = new URL("https://crates.io/api/v1/crates");
    u.searchParams.set("q", query.slice(0, 80));
    u.searchParams.set("per_page", "3");
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const crates = ((res.data as { crates?: Array<{ name?: string; max_version?: string; description?: string; updated_at?: string }> } | null)?.crates ?? []).slice(0, 3);
    for (const c of crates) {
      if (!c.name) continue;
      pushSafeItem({
        sourceName: "crates.io Rust Registry",
        sourceTier: "official_registry",
        reliabilityScore: 93,
        title: `${c.name} ${c.max_version ?? ""} (crates.io)`.trim(),
        summary: c.description || "Rust crate on crates.io.",
        sourceUrl: `https://crates.io/crates/${encodeURIComponent(c.name)}`,
        fallbackUrl: "https://crates.io/",
        allowedHost: "crates.io",
        publishedAt: c.updated_at ? Date.parse(c.updated_at) || null : null,
        freshnessStatus: "current_verified",
        ttlDays: 7,
      });
    }
  } else if (sourceId === "maven_central") {
    const u = new URL("https://search.maven.org/solrsearch/select");
    u.searchParams.set("q", query.slice(0, 80));
    u.searchParams.set("rows", "3");
    u.searchParams.set("wt", "json");
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const docs = ((res.data as { response?: { docs?: Array<{ g?: string; a?: string; latestVersion?: string; timestamp?: number }> } } | null)?.response?.docs ?? []).slice(0, 3);
    for (const d of docs) {
      if (!d.g || !d.a) continue;
      pushSafeItem({
        sourceName: "Maven Central (Java/Kotlin/Android)",
        sourceTier: "official_registry",
        reliabilityScore: 94,
        title: `${d.g}:${d.a}:${d.latestVersion ?? "unknown"}`,
        summary: `Official Maven Central artifact ${d.g}:${d.a} latest version ${d.latestVersion ?? "unknown"}.`,
        sourceUrl: `https://central.sonatype.com/artifact/${encodeURIComponent(d.g)}/${encodeURIComponent(d.a)}`,
        fallbackUrl: "https://central.sonatype.com/",
        allowedHost: "central.sonatype.com",
        publishedAt: typeof d.timestamp === "number" ? d.timestamp : null,
        freshnessStatus: "current_verified",
        ttlDays: 7,
      });
    }
  } else if (sourceId === "github_repos") {
    const u = new URL("https://api.github.com/search/repositories");
    u.searchParams.set("q", query.slice(0, 120));
    u.searchParams.set("sort", "stars");
    u.searchParams.set("per_page", "3");
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const repos = ((res.data as { items?: Array<{ full_name?: string; description?: string; html_url?: string; stargazers_count?: number; license?: { spdx_id?: string }; updated_at?: string }> } | null)?.items ?? []).slice(0, 3);
    for (const r of repos) {
      if (!r.full_name) continue;
      pushSafeItem({
        sourceName: "GitHub Public Repository Search",
        sourceTier: "official_registry",
        reliabilityScore: 86,
        title: `${r.full_name} (${r.stargazers_count ?? 0} stars)`,
        summary: `${r.description ?? "Open-source repository."}${r.license?.spdx_id ? ` [license: ${r.license.spdx_id}]` : ""}`,
        sourceUrl: r.html_url ?? `https://github.com/${r.full_name}`,
        fallbackUrl: "https://github.com/",
        allowedHost: "github.com",
        publishedAt: r.updated_at ? Date.parse(r.updated_at) || null : null,
        freshnessStatus: "current_verified",
        ttlDays: 7,
      });
    }
  } else if (sourceId === "stackoverflow_exchange") {
    const u = new URL("https://api.stackexchange.com/2.3/search/advanced");
    u.searchParams.set("order", "desc");
    u.searchParams.set("sort", "relevance");
    u.searchParams.set("q", query.slice(0, 120));
    u.searchParams.set("site", "stackoverflow");
    u.searchParams.set("pagesize", "3");
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const qs = ((res.data as { items?: Array<{ title?: string; link?: string; score?: number; is_answered?: boolean; creation_date?: number }> } | null)?.items ?? []).slice(0, 3);
    for (const q of qs) {
      if (!q.title) continue;
      pushSafeItem({
        sourceName: "Stack Overflow Q&A Search",
        sourceTier: "public_news",
        reliabilityScore: 76,
        title: q.title,
        summary: `Community Q&A (score ${q.score ?? 0}, ${q.is_answered ? "answered" : "open"}). Verify answers against official docs.`,
        sourceUrl: q.link ?? "https://stackoverflow.com/",
        fallbackUrl: "https://stackoverflow.com/",
        allowedHost: "stackoverflow.com",
        publishedAt: typeof q.creation_date === "number" ? q.creation_date * 1000 : null,
        freshnessStatus: "unverified",
        confidence: 70,
      });
    }
  } else if (sourceId === "open_library") {
    const u = new URL("https://openlibrary.org/search.json");
    u.searchParams.set("q", query.slice(0, 120));
    u.searchParams.set("limit", "3");
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const docs = ((res.data as { docs?: Array<{ title?: string; author_name?: string[]; first_publish_year?: number; key?: string }> } | null)?.docs ?? []).slice(0, 3);
    for (const d of docs) {
      if (!d.title) continue;
      pushSafeItem({
        sourceName: "Open Library Books Index",
        sourceTier: "encyclopedia",
        reliabilityScore: 82,
        title: d.title,
        summary: `Book by ${(d.author_name ?? ["Unknown author"]).slice(0, 3).join(", ")}${d.first_publish_year ? ` (${d.first_publish_year})` : ""}.`,
        sourceUrl: d.key ? `https://openlibrary.org${d.key}` : "https://openlibrary.org/",
        fallbackUrl: "https://openlibrary.org/",
        allowedHost: "openlibrary.org",
        publishedAt: d.first_publish_year ? Date.UTC(d.first_publish_year, 0, 1) : null,
      });
    }
  } else if (sourceId === "semantic_scholar") {
    const u = new URL("https://api.semanticscholar.org/graph/v1/paper/search");
    u.searchParams.set("query", query.slice(0, 120));
    u.searchParams.set("limit", "3");
    u.searchParams.set("fields", "title,year,citationCount,url,abstract");
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const papers = ((res.data as { data?: Array<{ title?: string; year?: number; citationCount?: number; url?: string; abstract?: string }> } | null)?.data ?? []).slice(0, 3);
    for (const p of papers) {
      if (!p.title) continue;
      pushSafeItem({
        sourceName: "Semantic Scholar Academic Graph",
        sourceTier: "official_registry",
        reliabilityScore: 89,
        title: `${p.title}${p.year ? ` (${p.year})` : ""}`,
        summary: `Citations: ${p.citationCount ?? 0}. ${p.abstract ?? "Academic metadata record."}`,
        sourceUrl: p.url ?? "https://www.semanticscholar.org/",
        fallbackUrl: "https://www.semanticscholar.org/",
        allowedHost: "www.semanticscholar.org",
        publishedAt: p.year ? Date.UTC(p.year, 0, 1) : null,
      });
    }
  } else if (sourceId === "doaj_journals") {
    url = `https://doaj.org/api/search/articles/${encodeURIComponent(query.slice(0, 120))}?pageSize=3`;
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const rows = ((res.data as { results?: Array<{ id?: string; bibjson?: { title?: string; year?: string; abstract?: string; link?: Array<{ url?: string }> } }> } | null)?.results ?? []).slice(0, 3);
    for (const r of rows) {
      const b = r.bibjson;
      if (!b?.title) continue;
      const year = b.year ? Number.parseInt(b.year, 10) : NaN;
      pushSafeItem({
        sourceName: "DOAJ Open Access Journals",
        sourceTier: "official_registry",
        reliabilityScore: 85,
        title: b.title,
        summary: b.abstract || `Open-access journal article${Number.isFinite(year) ? ` (${year})` : ""}.`,
        sourceUrl: b.link?.[0]?.url ?? `https://doaj.org/article/${encodeURIComponent(r.id ?? "")}`,
        fallbackUrl: "https://doaj.org/",
        publishedAt: Number.isFinite(year) ? Date.UTC(year, 0, 1) : null,
      });
    }
  } else if (sourceId === "mdn_docs") {
    const u = new URL("https://developer.mozilla.org/api/v1/search");
    u.searchParams.set("q", query.slice(0, 100));
    u.searchParams.set("locale", "en-US");
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const docs = ((res.data as { documents?: Array<{ title?: string; summary?: string; mdn_url?: string }> } | null)?.documents ?? []).slice(0, 3);
    for (const d of docs) {
      if (!d.title) continue;
      pushSafeItem({
        sourceName: "MDN Web Docs Search",
        sourceTier: "official_docs",
        reliabilityScore: 96,
        title: d.title,
        summary: d.summary || "Official MDN Web Docs reference.",
        sourceUrl: d.mdn_url ? `https://developer.mozilla.org${d.mdn_url}` : "https://developer.mozilla.org/",
        fallbackUrl: "https://developer.mozilla.org/",
        allowedHost: "developer.mozilla.org",
        freshnessStatus: "current_verified",
      });
    }
  } else if (sourceId === "rfc_editor") {
    const rfcMatch = query.match(/\brfc\s*(\d{3,5})\b/i);
    if (rfcMatch) {
      const num = rfcMatch[1]!;
      url = `https://www.rfc-editor.org/rfc/rfc${num}.json`;
      const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
      status = res.status;
      const rfc = res.data as { doc_id?: string; title?: string; abstract?: string; pub_date?: string } | null;
      if (rfc?.title) {
        pushSafeItem({
          sourceName: "IETF RFC Standards Index",
          sourceTier: "official_docs",
          reliabilityScore: 96,
          title: `${rfc.doc_id ?? `RFC ${num}`}: ${rfc.title}`,
          summary: rfc.abstract || `Official IETF standard (${rfc.pub_date ?? "published"}).`,
          sourceUrl: `https://www.rfc-editor.org/rfc/rfc${num}`,
          fallbackUrl: "https://www.rfc-editor.org/",
          allowedHost: "www.rfc-editor.org",
          freshnessStatus: "current_verified",
          ttlDays: 90,
        });
      }
    } else {
      url = "https://www.rfc-editor.org/rfc-index.json";
      const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
      status = res.status;
      const list = Array.isArray(res.data) ? (res.data as Array<{ doc_id?: string; title?: string }>) : [];
      const token = query.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).find((w) => w.length >= 3 && w !== "ietf" && w !== "rfc") ?? "http";
      for (const r of list.filter((e) => (e.title ?? "").toLowerCase().includes(token)).slice(0, 3)) {
        const idNum = (r.doc_id ?? "").replace(/\D+/g, "");
        if (!r.title || !idNum) continue;
        pushSafeItem({
          sourceName: "IETF RFC Standards Index",
          sourceTier: "official_docs",
          reliabilityScore: 96,
          title: `${r.doc_id}: ${r.title}`,
          summary: `Official IETF specification matching "${token}".`,
          sourceUrl: `https://www.rfc-editor.org/rfc/rfc${idNum}`,
          fallbackUrl: "https://www.rfc-editor.org/",
          allowedHost: "www.rfc-editor.org",
          freshnessStatus: "current_verified",
          ttlDays: 90,
        });
      }
    }
  } else if (sourceId === "open_meteo") {
    const coordMatch = query.match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
    const lat = coordMatch ? Number.parseFloat(coordMatch[1]!) : -22.5609; // Windhoek default
    const lon = coordMatch ? Number.parseFloat(coordMatch[2]!) : 17.0658;
    const u = new URL("https://api.open-meteo.com/v1/forecast");
    u.searchParams.set("latitude", String(lat));
    u.searchParams.set("longitude", String(lon));
    u.searchParams.set("current", "temperature_2m,relative_humidity_2m,wind_speed_10m");
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const cur = (res.data as { current?: { temperature_2m?: number; relative_humidity_2m?: number; wind_speed_10m?: number; time?: string } } | null)?.current;
    if (cur && typeof cur.temperature_2m === "number") {
      pushSafeItem({
        sourceName: "Open-Meteo Weather & Climate API",
        sourceTier: "official_registry",
        reliabilityScore: 89,
        title: `Weather at ${lat.toFixed(2)}, ${lon.toFixed(2)}`,
        summary: `Temp ${cur.temperature_2m} C, humidity ${cur.relative_humidity_2m ?? "n/a"}%, wind ${cur.wind_speed_10m ?? "n/a"} km/h (observed ${cur.time ?? "now"}).`,
        sourceUrl: "https://open-meteo.com/",
        fallbackUrl: "https://open-meteo.com/",
        allowedHost: "open-meteo.com",
        freshnessStatus: "current_verified",
        ttlDays: 1,
      });
    }
  } else if (sourceId === "rest_countries") {
    const token = query.replace(/\b(?:capital|currency|flag|country|info|dialing|code|of|the|what|is)\b/gi, " ").trim().split(/\s+/).find((w) => w.length >= 3) ?? "namibia";
    url = `https://restcountries.com/v3.1/name/${encodeURIComponent(token)}?fields=name,capital,region,population,currencies,cca3`;
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const arr = Array.isArray(res.data) ? (res.data as Array<{ name?: { common?: string }; capital?: string[]; region?: string; population?: number; cca3?: string; currencies?: Record<string, { name?: string }> }>) : [];
    for (const c of arr.slice(0, 2)) {
      if (!c.name?.common) continue;
      const curList = Object.entries(c.currencies ?? {}).map(([k, v]) => `${k} (${v.name ?? k})`).join(", ");
      pushSafeItem({
        sourceName: "REST Countries Public Facts",
        sourceTier: "encyclopedia",
        reliabilityScore: 84,
        title: `${c.name.common} (${c.cca3 ?? "ISO"})`,
        summary: `Capital: ${(c.capital ?? ["n/a"]).join(", ")}, Region: ${c.region ?? "n/a"}, Population: ${c.population?.toLocaleString("en-US") ?? "n/a"}${curList ? `, Currency: ${curList}` : ""}.`,
        sourceUrl: "https://restcountries.com/",
        fallbackUrl: "https://restcountries.com/",
        allowedHost: "restcountries.com",
      });
    }
  } else if (sourceId === "nominatim_osm") {
    const u = new URL("https://nominatim.openstreetmap.org/search");
    u.searchParams.set("q", query.slice(0, 120));
    u.searchParams.set("format", "jsonv2");
    u.searchParams.set("limit", "3");
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const places = Array.isArray(res.data) ? (res.data as Array<{ display_name?: string; lat?: string; lon?: string; osm_id?: number; osm_type?: string }>) : [];
    for (const p of places.slice(0, 3)) {
      if (!p.display_name || !p.lat || !p.lon) continue;
      pushSafeItem({
        sourceName: "OpenStreetMap Nominatim Geocoding",
        sourceTier: "official_registry",
        reliabilityScore: 86,
        title: p.display_name.slice(0, 120),
        summary: `Coordinates: lat=${p.lat}, lon=${p.lon} (OpenStreetMap).`,
        sourceUrl: p.osm_type && p.osm_id ? `https://www.openstreetmap.org/${encodeURIComponent(p.osm_type)}/${encodeURIComponent(String(p.osm_id))}` : "https://www.openstreetmap.org/",
        fallbackUrl: "https://www.openstreetmap.org/",
        allowedHost: "www.openstreetmap.org",
        freshnessStatus: "current_verified",
      });
    }
  } else if (sourceId === "internet_archive") {
    const u = new URL("https://archive.org/advancedsearch.php");
    u.searchParams.set("q", query.slice(0, 100));
    u.searchParams.set("fl[]", "identifier");
    u.searchParams.append("fl[]", "title");
    u.searchParams.append("fl[]", "description");
    u.searchParams.append("fl[]", "year");
    u.searchParams.set("rows", "3");
    u.searchParams.set("output", "json");
    url = u.toString();
    const res = await fetchJsonSafe(url, deps.fetchImpl, deps.timeoutMs);
    status = res.status;
    const docs = ((res.data as { response?: { docs?: Array<{ identifier?: string; title?: string; description?: string | string[]; year?: number | string }> } } | null)?.response?.docs ?? []).slice(0, 3);
    for (const d of docs) {
      if (!d.identifier || !d.title) continue;
      const desc = Array.isArray(d.description) ? d.description[0] ?? "" : d.description ?? "";
      pushSafeItem({
        sourceName: "Internet Archive Open Catalog",
        sourceTier: "encyclopedia",
        reliabilityScore: 79,
        title: d.title,
        summary: desc || `Archived record (${d.year ?? "year unknown"}).`,
        sourceUrl: `https://archive.org/details/${encodeURIComponent(d.identifier)}`,
        fallbackUrl: "https://archive.org/",
        allowedHost: "archive.org",
      });
    }
  }

  return {
    items,
    quarantined,
    attempt: {
      sourceId,
      sourceUrl: url || null,
      status: items.length > 0 ? "succeeded" : status >= 200 && status < 300 ? "empty" : "failed",
      resultCount: items.length,
      httpStatus: status || null,
      errorMessage: items.length > 0 ? null : status >= 200 && status < 300 ? `No matching records from ${sourceId}.` : `HTTP ${status || "error"}`,
      latencyMs: Date.now() - start,
      retrievedAt: deps.clock.epochMs,
    },
  };
}
