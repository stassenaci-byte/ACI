import type { RepoDependencyNode, ApiEndpointRef } from "./improvement-intelligence.js";

export const SECURITY_PATH_PATTERN =
  /(?:^\/)(?:security|auth|crypto|improvement-safety|improvement-test-guard|wrangler|secrets?|oauth)/i;

export const TEST_PATH_PATTERN = /(?:^\/)(?:test|tests|__tests__)\/|(?:\.test\.|\.spec\.|Test\.kt$)/i;

export function classifyLayer(path: string): RepoDependencyNode["layer"] {
  const p = path.toLowerCase();
  if (TEST_PATH_PATTERN.test(p)) return "test";
  if (p.startsWith("backend/migrations/")) return "migration";
  if (p.startsWith(".github/workflows/")) return "workflow";
  if (p.startsWith("backend/src/routes/")) return "backend_route";
  if (p.startsWith("backend/src/ai/")) return "backend_ai";
  if (p.startsWith("backend/src/db/")) return "backend_db";
  if (p.startsWith("backend/src/security/")) return "backend_security";
  if (p.startsWith("backend/src/integrations/")) return "backend_integration";
  if (p.startsWith("backend/src/")) return "backend_other";
  if (p.startsWith("app/src/main/") && p.includes("/ui/")) return "android_ui";
  if (p.startsWith("app/src/main/") && p.includes("/network/")) return "android_network";
  if (p.startsWith("app/src/main/") && p.includes("/model/")) return "android_model";
  if (p.startsWith("app/src/main/")) return "android_other";
  if (/\.(?:json|toml|kts|gradle)$/.test(p)) return "config";
  if (/\.md$/.test(p)) return "docs";
  return "other";
}

export function dirname(filePath: string): string {
  const idx = filePath.lastIndexOf("/");
  return idx >= 0 ? filePath.slice(0, idx) : "";
}

export function resolveRelativeTsImport(fromFile: string, specifier: string, knownPaths: Set<string>): string | null {
  if (!specifier.startsWith(".")) return null;
  const baseParts = dirname(fromFile).split("/").filter(Boolean);
  for (const part of specifier.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") baseParts.pop();
    else baseParts.push(part);
  }
  const raw = baseParts.join("/");
  const candidates = [
    raw,
    raw.replace(/\.js$/, ".ts"),
    raw.replace(/\.mjs$/, ".ts"),
    `${raw}.ts`,
    `${raw}.tsx`,
    `${raw}/index.ts`,
  ];
  for (const cand of candidates) {
    if (knownPaths.has(cand)) return cand;
  }
  return raw.replace(/\.js$/, ".ts");
}

export function normalizeEndpointPath(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/^\/+/, "/");
  const withSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withSlash
    .replace(/:([A-Za-z0-9_]+)/g, "{param}")
    .replace(/\{[A-Za-z0-9_]+\}/g, "{param}")
    .replace(/\/+$/, "");
}

export function extractTsImports(content: string): string[] {
  const out = new Set<string>();
  const re = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    if (m[1]) out.add(m[1]);
  }
  return Array.from(out);
}

export function extractTsExports(content: string): string[] {
  const out = new Set<string>();
  const re = /export\s+(?:async\s+)?(?:function|const|class|interface|type|enum)\s+([A-Za-z0-9_]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    if (m[1]) out.add(m[1]);
  }
  return Array.from(out).slice(0, 40);
}

export function extractSqlTables(content: string): string[] {
  const out = new Set<string>();
  const skip = new Set(["select", "where", "values", "set", "table", "index", "exists", "not", "inner", "left", "right", "outer", "pragma", "null", "true", "false"]);
  const ddlRe = /\b(?:CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?|ALTER\s+TABLE)\s+`?([a-z][a-z0-9_]{2,})`?/gi;
  let m: RegExpExecArray | null;
  while ((m = ddlRe.exec(content)) !== null) {
    const t = (m[1] ?? "").toLowerCase();
    if (t && !skip.has(t)) out.add(t);
  }
  const dmlRe = /\b(?:FROM|INTO|UPDATE|JOIN)\s+`?([a-z][a-z0-9_]{2,})`?/gi;
  while ((m = dmlRe.exec(content)) !== null) {
    const t = (m[1] ?? "").toLowerCase();
    if (t && !skip.has(t) && t.includes("_")) out.add(t);
  }
  return Array.from(out);
}

export function extractBackendRoutes(file: string, content: string): ApiEndpointRef[] {
  const out: ApiEndpointRef[] = [];
  const re = /router\.(get|post|put|patch|delete)\s*\(\s*["'](\/v1\/[^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    out.push({
      method: m[1]!.toUpperCase(),
      path: normalizeEndpointPath(m[2]!),
      file,
    });
  }
  return out;
}

export function extractAndroidRetrofitEndpoints(file: string, content: string): ApiEndpointRef[] {
  const out: ApiEndpointRef[] = [];
  const re = /@(GET|POST|PUT|PATCH|DELETE)\s*\(\s*["'](v1\/[^"']+|\/v1\/[^"']+)["']\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    out.push({
      method: m[1]!.toUpperCase(),
      path: normalizeEndpointPath(m[2]!),
      file,
    });
  }
  return out;
}
