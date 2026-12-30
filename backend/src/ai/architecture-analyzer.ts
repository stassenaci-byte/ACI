/**
 * Software Architecture Intelligence Analyzer.
 *
 * Performs deterministic structural analysis over a RepoDependencyGraph and source files:
 * - Circular dependency cycle detection (DFS with canonical cycle paths)
 * - Layer-boundary violation checks (e.g., db -> route, security -> ui)
 * - Coupling hotspots (fan-in / fan-out metrics)
 * - Oversized module detection with modularization hints
 * - Normalized duplicated-code block detection across files
 * - Honest architecture health score + prioritized refactoring recommendations
 */
import type { RepoDependencyGraph, RepoDependencyNode, SourceInputFile } from "./improvement-intelligence.js";
import { normalizeRepoPath } from "./improvement-safety.js";

export interface LayerViolation {
  fromFile: string;
  fromLayer: RepoDependencyNode["layer"];
  toFile: string;
  toLayer: RepoDependencyNode["layer"];
  reason: string;
}

export interface CouplingHotspot {
  file: string;
  layer: RepoDependencyNode["layer"];
  fanIn: number;
  fanOut: number;
  instability: number;
  totalCoupling: number;
}

export interface OversizedModuleFinding {
  file: string;
  lineCount: number;
  exportCount: number;
  layer: RepoDependencyNode["layer"];
  suggestion: string;
}

export interface DuplicateBlockFinding {
  fingerprint: string;
  lineCount: number;
  files: string[];
  sample: string;
}

export interface ArchitectureQualityReport {
  healthScore: number;
  circularDependencies: string[][];
  layerViolations: LayerViolation[];
  couplingHotspots: CouplingHotspot[];
  oversizedModules: OversizedModuleFinding[];
  duplicatedBlocks: DuplicateBlockFinding[];
  untestedSourceCount: number;
  untestedSample: string[];
  recommendations: Array<{
    priority: "high" | "medium" | "low";
    category: "circular_dependency" | "layer_violation" | "coupling" | "oversized_module" | "duplication" | "test_coverage";
    targetFiles: string[];
    summary: string;
    verificationStrategy: string;
  }>;
  summary: string;
}

const DISALLOWED_LAYER_EDGES: ReadonlyArray<{
  from: RepoDependencyNode["layer"];
  to: RepoDependencyNode["layer"];
  reason: string;
}> = [
  { from: "backend_db", to: "backend_route", reason: "Database layer must not depend on HTTP route handlers." },
  { from: "backend_db", to: "android_ui", reason: "Backend database layer must not depend on Android UI." },
  { from: "backend_security", to: "backend_route", reason: "Security primitives must not depend on HTTP routes." },
  { from: "backend_security", to: "android_ui", reason: "Security layer must not depend on Android UI." },
  { from: "android_model", to: "android_ui", reason: "Data model layer must not depend on UI composables." },
  { from: "backend_integration", to: "backend_route", reason: "External integration adapters must not depend on HTTP routes." },
];

/**
 * Finds unique directed import cycles using DFS color-marking (capped at 25 cycles).
 */
export function detectCircularDependencies(graph: RepoDependencyGraph, maxCycles = 25): string[][] {
  const nodes = graph.nodes;
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const seenKeys = new Set<string>();
  const cycles: string[][] = [];

  const canonicalKey = (cycle: string[]): string => {
    const core = cycle.slice(0, -1);
    if (core.length === 0) return "";
    let best = core.join("->");
    for (let i = 1; i < core.length; i++) {
      const rotated = [...core.slice(i), ...core.slice(0, i)].join("->");
      if (rotated < best) best = rotated;
    }
    return best;
  };

  const visit = (path: string) => {
    if (cycles.length >= maxCycles) return;
    color.set(path, 1);
    stack.push(path);
    const node = nodes[path];
    if (node) {
      const sortedImports = [...node.imports].sort();
      for (const target of sortedImports) {
        if (!nodes[target]) continue;
        const targetColor = color.get(target) ?? 0;
        if (targetColor === 1) {
          const idx = stack.indexOf(target);
          if (idx >= 0) {
            const cycle = [...stack.slice(idx), target];
            const key = canonicalKey(cycle);
            if (key && !seenKeys.has(key)) {
              seenKeys.add(key);
              cycles.push(cycle);
              if (cycles.length >= maxCycles) break;
            }
          }
        } else if (targetColor === 0) {
          visit(target);
        }
      }
    }
    stack.pop();
    color.set(path, 2);
  };

  for (const path of Object.keys(nodes).sort()) {
    if ((color.get(path) ?? 0) === 0) {
      visit(path);
    }
    if (cycles.length >= maxCycles) break;
  }

  return cycles;
}

/**
 * Finds normalized multi-line code blocks (default >= 6 meaningful lines) repeated in 2+ distinct files.
 */
export function detectDuplicatedCodeBlocks(
  files: SourceInputFile[],
  options: { windowLines?: number; maxFindings?: number } = {}
): DuplicateBlockFinding[] {
  const windowLines = Math.max(4, options.windowLines ?? 6);
  const maxFindings = Math.max(1, options.maxFindings ?? 15);
  const occurrences = new Map<string, { files: Set<string>; sample: string }>();

  for (const file of files) {
    if (!file.content) continue;
    const normPath = normalizeRepoPath(file.path) ?? file.path;
    if (!/\.(?:ts|tsx|js|mjs|kt|java)$/.test(normPath)) continue;
    if (/(?:\.test\.|\.spec\.|Test\.kt$)/i.test(normPath)) continue;

    const meaningful = file.content
      .split(/\r?\n/)
      .map((line) => line.replace(/\/\/.*$/, "").trim().replace(/\s+/g, " "))
      .filter((line) => line.length >= 8 && line !== "{" && line !== "}" && line !== "});" && !line.startsWith("import ") && !line.startsWith("package "));

    if (meaningful.length < windowLines) continue;
    const seenInFile = new Set<string>();

    for (let i = 0; i <= meaningful.length - windowLines; i++) {
      const slice = meaningful.slice(i, i + windowLines);
      const fingerprint = slice.join("\n");
      if (seenInFile.has(fingerprint)) continue;
      seenInFile.add(fingerprint);
      const existing = occurrences.get(fingerprint);
      if (existing) {
        existing.files.add(normPath);
      } else {
        occurrences.set(fingerprint, {
          files: new Set([normPath]),
          sample: slice.slice(0, 3).join(" | ").slice(0, 180),
        });
      }
    }
  }

  const findings: DuplicateBlockFinding[] = [];
  for (const [fingerprint, entry] of occurrences.entries()) {
    if (entry.files.size < 2) continue;
    findings.push({
      fingerprint: simpleHashHex(fingerprint),
      lineCount: windowLines,
      files: Array.from(entry.files).sort(),
      sample: entry.sample,
    });
  }

  findings.sort((a, b) => b.files.length - a.files.length || a.files[0]!.localeCompare(b.files[0]!));
  return findings.slice(0, maxFindings);
}

function simpleHashHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

export function analyzeArchitectureQuality(
  graph: RepoDependencyGraph,
  files: SourceInputFile[] = [],
  options: { maxModuleLines?: number; couplingThreshold?: number } = {}
): ArchitectureQualityReport {
  const maxModuleLines = options.maxModuleLines ?? 500;
  const couplingThreshold = options.couplingThreshold ?? 10;

  const circularDependencies = detectCircularDependencies(graph);
  const layerViolations: LayerViolation[] = [];
  const couplingHotspots: CouplingHotspot[] = [];
  const oversizedModules: OversizedModuleFinding[] = [];

  const contentByPath = new Map<string, string>();
  for (const f of files) {
    const norm = normalizeRepoPath(f.path);
    if (norm && typeof f.content === "string") contentByPath.set(norm, f.content);
  }

  for (const node of Object.values(graph.nodes)) {
    if (node.layer === "test" || node.layer === "docs" || node.layer === "config" || node.layer === "migration") {
      continue;
    }

    for (const imp of node.imports) {
      const target = graph.nodes[imp];
      if (!target) continue;
      for (const rule of DISALLOWED_LAYER_EDGES) {
        if (node.layer === rule.from && target.layer === rule.to) {
          layerViolations.push({
            fromFile: node.path,
            fromLayer: node.layer,
            toFile: target.path,
            toLayer: target.layer,
            reason: rule.reason,
          });
        }
      }
    }

    const fanIn = node.importedBy.length;
    const fanOut = node.imports.filter((imp) => Boolean(graph.nodes[imp])).length;
    const totalCoupling = fanIn + fanOut;
    if (totalCoupling >= couplingThreshold) {
      const instability = totalCoupling > 0 ? Math.round((fanOut / totalCoupling) * 100) / 100 : 0;
      couplingHotspots.push({ file: node.path, layer: node.layer, fanIn, fanOut, instability, totalCoupling });
    }

    const content = contentByPath.get(node.path);
    if (content) {
      const lineCount = content.split(/\r?\n/).length;
      if (lineCount > maxModuleLines) {
        oversizedModules.push({
          file: node.path,
          lineCount,
          exportCount: node.exports.length,
          layer: node.layer,
          suggestion: `Extract cohesive sub-modules by responsibility (${lineCount} lines, ${node.exports.length} exports) while preserving exported contracts.`,
        });
      }
    }
  }

  couplingHotspots.sort((a, b) => b.totalCoupling - a.totalCoupling);
  oversizedModules.sort((a, b) => b.lineCount - a.lineCount);
  const duplicatedBlocks = detectDuplicatedCodeBlocks(files);

  const recommendations: ArchitectureQualityReport["recommendations"] = [];
  for (const cycle of circularDependencies.slice(0, 5)) {
    recommendations.push({
      priority: "high",
      category: "circular_dependency",
      targetFiles: cycle,
      summary: `Break circular import cycle: ${cycle.join(" -> ")}`,
      verificationStrategy: "Run typecheck and unit tests for every module in the cycle after extracting shared types/interfaces.",
    });
  }
  for (const v of layerViolations.slice(0, 5)) {
    recommendations.push({
      priority: "high",
      category: "layer_violation",
      targetFiles: [v.fromFile, v.toFile],
      summary: `${v.fromFile} (${v.fromLayer}) imports ${v.toFile} (${v.toLayer}): ${v.reason}`,
      verificationStrategy: "Move shared contracts downward or pass callbacks via dependency injection, then verify API/DB tests.",
    });
  }
  for (const dup of duplicatedBlocks.slice(0, 4)) {
    recommendations.push({
      priority: "medium",
      category: "duplication",
      targetFiles: dup.files,
      summary: `Extract duplicated ${dup.lineCount}-line logic shared across ${dup.files.length} files.`,
      verificationStrategy: "Add a focused unit test for the shared helper and confirm existing caller tests pass unchanged.",
    });
  }
  for (const mod of oversizedModules.slice(0, 4)) {
    recommendations.push({
      priority: "medium",
      category: "oversized_module",
      targetFiles: [mod.file],
      summary: `Decompose oversized module ${mod.file} (${mod.lineCount} lines).`,
      verificationStrategy: "Preserve barrel exports and confirm reverse-dependent module tests pass.",
    });
  }
  if (graph.untestedSourceFiles.length > 0) {
    recommendations.push({
      priority: "medium",
      category: "test_coverage",
      targetFiles: graph.untestedSourceFiles.slice(0, 6),
      summary: `${graph.untestedSourceFiles.length} backend source module(s) have no linked test file.`,
      verificationStrategy: "Add targeted contract and edge-case tests importing each untested module directly.",
    });
  }

  const penalty =
    circularDependencies.length * 14 +
    layerViolations.length * 12 +
    Math.min(20, duplicatedBlocks.length * 4) +
    Math.min(18, oversizedModules.length * 3) +
    Math.min(12, couplingHotspots.length * 2) +
    Math.min(14, graph.untestedSourceFiles.length * 2);
  const healthScore = Math.max(0, Math.min(100, 100 - penalty));

  return {
    healthScore,
    circularDependencies,
    layerViolations,
    couplingHotspots: couplingHotspots.slice(0, 15),
    oversizedModules: oversizedModules.slice(0, 15),
    duplicatedBlocks,
    untestedSourceCount: graph.untestedSourceFiles.length,
    untestedSample: graph.untestedSourceFiles.slice(0, 10),
    recommendations,
    summary: `Architecture health ${healthScore}/100: ${circularDependencies.length} cycle(s), ${layerViolations.length} layer violation(s), ${duplicatedBlocks.length} duplicated block(s), ${oversizedModules.length} oversized module(s), ${graph.untestedSourceFiles.length} untested backend module(s).`,
  };
}
