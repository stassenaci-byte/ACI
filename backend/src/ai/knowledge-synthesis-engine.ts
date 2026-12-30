/**
 * Cross-Source Knowledge Graph & Synthesis Engine for ACI.
 *
 * Pure, deterministic, zero-cost graph reasoning over research findings or documents:
 * - Extracts structured entities (technical IDs like RFC/CVE/GHSA/DOI, semvers, acronyms,
 *   multi-word proper nouns, and key domain concepts).
 * - Builds an undirected weighted co-occurrence & corroboration graph across independent sources.
 * - Supports BFS shortest-path multi-hop reasoning between any two concepts.
 * - Computes evidence-weighted consensus score, source independence ratio, and normalized
 *   Shannon entropy over evidence classes (honest uncertainty quantification).
 * - Identifies corroboration clusters (concepts confirmed by 2+ independent sources).
 */
import type { CognitiveEngine } from "./cognitive-core.js";

export interface SynthesisDocument {
  id: string;
  title: string;
  summary: string;
  source_id: string;
  evidence_class?: string;
  reliability_score?: number;
}

export interface KnowledgeNode {
  id: string;
  label: string;
  kind: "identifier" | "acronym" | "concept" | "version";
  document_count: number;
  independent_sources: string[];
  corroborated: boolean;
}

export interface KnowledgeEdge {
  from: string;
  to: string;
  weight: number;
  sources: string[];
  relation: "co_occurs" | "corroborated_link";
}

export interface ConceptPathResult {
  from: string;
  to: string;
  found: boolean;
  hops: number;
  path: string[];
  connecting_sources: string[];
}

export interface KnowledgeSynthesisReport {
  document_count: number;
  unique_source_count: number;
  source_independence_ratio: number;
  evidence_consensus_score: number;
  uncertainty_entropy: number;
  corroborated_entity_count: number;
  top_entities: KnowledgeNode[];
  edges: KnowledgeEdge[];
  paths: ConceptPathResult[];
  synthesis_summary: string;
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
  "have", "has", "had", "not", "but", "into", "over", "under", "about", "after",
  "before", "between", "their", "there", "these", "those", "which", "when", "where",
  "will", "would", "could", "should", "been", "being", "also", "more", "most", "some",
  "such", "only", "very", "just", "than", "then", "them", "they", "what", "who",
  "how", "why", "all", "any", "can", "may", "our", "out", "new", "one", "two",
  "using", "used", "uses", "based", "data", "system", "model", "source", "found",
  "study", "paper", "report", "defines", "overview", "summary", "information",
]);

function evidenceWeight(evidenceClass?: string): number {
  switch (evidenceClass) {
    case "verified_primary":
      return 1.0;
    case "official_statistics":
      return 0.95;
    case "peer_reviewed_literature":
      return 0.9;
    case "preprint_unreviewed":
      return 0.6;
    case "encyclopedic_reference":
      return 0.55;
    default:
      return 0.4;
  }
}

function normalizeNodeId(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9.+-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
}

export function extractEntitiesFromText(text: string): Array<{ id: string; label: string; kind: KnowledgeNode["kind"] }> {
  const seen = new Map<string, { id: string; label: string; kind: KnowledgeNode["kind"] }>();
  const add = (label: string, kind: KnowledgeNode["kind"]) => {
    const clean = label.trim();
    if (clean.length < 2 || STOP_WORDS.has(clean.toLowerCase())) return;
    const id = normalizeNodeId(clean);
    if (!id || seen.has(id)) return;
    seen.set(id, { id, label: clean, kind });
  };

  // Structured technical identifiers (RFC, CVE, GHSA, DOI)
  for (const m of text.matchAll(/\b(?:RFC\s?\d{3,5}|CVE-\d{4}-\d{4,7}|GHSA-[a-z0-9-]{4,}|10\.\d{4,9}\/[^\s,;)"]+)/gi)) {
    add(m[0].replace(/\s+/g, ""), "identifier");
  }
  // Semver literals
  for (const m of text.matchAll(/\bv?(\d+\.\d+\.\d+)\b/g)) {
    add(m[1]!, "version");
  }
  // Acronyms (2-8 uppercase letters/digits like TLS, QUIC, HTTP, API, DNA, GDP)
  for (const m of text.matchAll(/\b[A-Z][A-Z0-9]{1,7}\b/g)) {
    if (!STOP_WORDS.has(m[0].toLowerCase())) add(m[0], "acronym");
  }
  // Key concept tokens (multi-word capitalized phrases)
  for (const m of text.matchAll(/\b([A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,}){1,2})\b/g)) {
    add(m[1]!, "concept");
  }
  // Fallback significant lowercase technical terms (limited)
  const words = text.toLowerCase().match(/\b[a-z][a-z0-9-]{4,}\b/g) ?? [];
  for (const w of words.slice(0, 24)) {
    if (!STOP_WORDS.has(w)) add(w, "concept");
  }

  return Array.from(seen.values()).slice(0, 18);
}

export function findConceptPath(
  edges: KnowledgeEdge[],
  fromQuery: string,
  toQuery: string
): ConceptPathResult {
  const fromId = normalizeNodeId(fromQuery);
  const toId = normalizeNodeId(toQuery);
  if (!fromId || !toId) {
    return { from: fromQuery, to: toQuery, found: false, hops: 0, path: [], connecting_sources: [] };
  }
  if (fromId === toId) {
    return { from: fromQuery, to: toQuery, found: true, hops: 0, path: [fromId], connecting_sources: [] };
  }

  const adj = new Map<string, Array<{ next: string; sources: string[] }>>();
  for (const edge of edges) {
    if (!adj.has(edge.from)) adj.set(edge.from, []);
    if (!adj.has(edge.to)) adj.set(edge.to, []);
    adj.get(edge.from)!.push({ next: edge.to, sources: edge.sources });
    adj.get(edge.to)!.push({ next: edge.from, sources: edge.sources });
  }

  const queue: Array<{ node: string; path: string[]; sources: Set<string> }> = [
    { node: fromId, path: [fromId], sources: new Set() },
  ];
  const visited = new Set<string>([fromId]);

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.path.length > 6) continue;
    for (const neighbor of adj.get(current.node) ?? []) {
      if (visited.has(neighbor.next)) continue;
      const nextSources = new Set([...current.sources, ...neighbor.sources]);
      const nextPath = [...current.path, neighbor.next];
      if (neighbor.next === toId) {
        return {
          from: fromQuery,
          to: toQuery,
          found: true,
          hops: nextPath.length - 1,
          path: nextPath,
          connecting_sources: Array.from(nextSources),
        };
      }
      visited.add(neighbor.next);
      queue.push({ node: neighbor.next, path: nextPath, sources: nextSources });
    }
  }

  return { from: fromQuery, to: toQuery, found: false, hops: 0, path: [], connecting_sources: [] };
}

export function synthesizeKnowledgeGraph(
  docs: SynthesisDocument[],
  options: {
    conceptPairs?: Array<{ from: string; to: string }>;
    maxNodes?: number;
    maxEdges?: number;
  } = {}
): KnowledgeSynthesisReport {
  const maxNodes = Math.min(80, Math.max(5, options.maxNodes ?? 32));
  const maxEdges = Math.min(120, Math.max(5, options.maxEdges ?? 48));

  const uniqueSources = new Set(docs.map((d) => d.source_id));
  const sourceIndependence = docs.length === 0 ? 0 : Math.round((uniqueSources.size / docs.length) * 100) / 100;

  const nodeMap = new Map<string, { label: string; kind: KnowledgeNode["kind"]; docs: Set<string>; sources: Set<string> }>();
  const edgeMap = new Map<string, { from: string; to: string; weight: number; sources: Set<string> }>();
  const classWeights = new Map<string, number>();

  for (const doc of docs) {
    const ec = doc.evidence_class ?? "public_discussion";
    const w = evidenceWeight(ec) * (Math.max(20, Math.min(100, doc.reliability_score ?? 70)) / 100);
    classWeights.set(ec, (classWeights.get(ec) ?? 0) + w);

    const entities = extractEntitiesFromText(`${doc.title} ${doc.summary}`);
    for (const ent of entities) {
      const existing = nodeMap.get(ent.id) ?? {
        label: ent.label,
        kind: ent.kind,
        docs: new Set<string>(),
        sources: new Set<string>(),
      };
      existing.docs.add(doc.id);
      existing.sources.add(doc.source_id);
      nodeMap.set(ent.id, existing);
    }

    for (let i = 0; i < entities.length; i++) {
      for (let j = i + 1; j < entities.length; j++) {
        const a = entities[i]!.id;
        const b = entities[j]!.id;
        const [from, to] = a < b ? [a, b] : [b, a];
        const key = `${from}|${to}`;
        const existing = edgeMap.get(key) ?? { from, to, weight: 0, sources: new Set<string>() };
        existing.weight += 1;
        existing.sources.add(doc.source_id);
        edgeMap.set(key, existing);
      }
    }
  }

  const nodes: KnowledgeNode[] = Array.from(nodeMap.entries())
    .map(([id, n]) => ({
      id,
      label: n.label,
      kind: n.kind,
      document_count: n.docs.size,
      independent_sources: Array.from(n.sources),
      corroborated: n.sources.size >= 2,
    }))
    .sort((a, b) => b.independent_sources.length - a.independent_sources.length || b.document_count - a.document_count)
    .slice(0, maxNodes);

  const edges: KnowledgeEdge[] = Array.from(edgeMap.values())
    .map((e) => ({
      from: e.from,
      to: e.to,
      weight: e.weight,
      sources: Array.from(e.sources),
      relation: (e.sources.size >= 2 ? "corroborated_link" : "co_occurs") as KnowledgeEdge["relation"],
    }))
    .sort((a, b) => b.sources.length - a.sources.length || b.weight - a.weight)
    .slice(0, maxEdges);

  // Normalized Shannon entropy over evidence class weights (0 = concentrated/single class, 1 = spread)
  const totalClassWeight = Array.from(classWeights.values()).reduce((s, v) => s + v, 0);
  let entropy = 0;
  if (totalClassWeight > 0 && classWeights.size > 1) {
    let rawH = 0;
    for (const v of classWeights.values()) {
      const p = v / totalClassWeight;
      if (p > 0) rawH -= p * Math.log2(p);
    }
    entropy = Math.round((rawH / Math.log2(classWeights.size)) * 1000) / 1000;
  }

  const corroboratedCount = nodes.filter((n) => n.corroborated).length;
  const avgEvidence =
    docs.length === 0
      ? 0
      : docs.reduce((s, d) => s + evidenceWeight(d.evidence_class) * ((d.reliability_score ?? 70) / 100), 0) /
        docs.length;
  const corroborationBonus = nodes.length === 0 ? 0 : Math.min(0.25, (corroboratedCount / nodes.length) * 0.4);
  const consensusScore = Math.min(100, Math.round((avgEvidence * 0.75 + corroborationBonus) * 100));

  const paths = (options.conceptPairs ?? [])
    .slice(0, 8)
    .map((pair) => findConceptPath(Array.from(edgeMap.values()).map((e) => ({
      from: e.from,
      to: e.to,
      weight: e.weight,
      sources: Array.from(e.sources),
      relation: (e.sources.size >= 2 ? "corroborated_link" : "co_occurs") as KnowledgeEdge["relation"],
    })), pair.from, pair.to));

  const summary =
    docs.length === 0
      ? "No documents supplied for synthesis."
      : `Synthesized ${docs.length} document(s) across ${uniqueSources.size} independent source(s): ${corroboratedCount} entity/concept node(s) corroborated by 2+ sources (consensus ${consensusScore}/100, evidence diversity entropy ${entropy}).`;

  return {
    document_count: docs.length,
    unique_source_count: uniqueSources.size,
    source_independence_ratio: sourceIndependence,
    evidence_consensus_score: consensusScore,
    uncertainty_entropy: entropy,
    corroborated_entity_count: corroboratedCount,
    top_entities: nodes,
    edges,
    paths,
    synthesis_summary: summary,
  };
}

export function createKnowledgeSynthesisCognitiveEngine(): CognitiveEngine<KnowledgeSynthesisReport> {
  return {
    descriptor: {
      id: "knowledge.graph_synthesis",
      version: "1.0.0",
      capabilities: [
        "entity_extraction",
        "knowledge_graph",
        "multi_hop_pathfinding",
        "evidence_consensus",
        "entropy_uncertainty",
      ],
      status: "ready",
    },
    async execute(input) {
      const docs = Array.isArray(input.documents) ? (input.documents as SynthesisDocument[]) : [];
      const pairs = Array.isArray(input.concept_pairs)
        ? (input.concept_pairs as Array<{ from: string; to: string }>)
        : undefined;
      return synthesizeKnowledgeGraph(docs, { conceptPairs: pairs });
    },
  };
}
