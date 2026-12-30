/**
 * Reusable Autonomous Software Creation & Project Scaffolding Pipeline.
 *
 * Converts a product goal into requirements, architecture manifest, multi-file
 * source code, real non-empty unit tests, documentation, and release-readiness
 * checklists for zero-cost stacks:
 * - cloudflare_worker_api
 * - web_ts
 * - android_compose
 * - cli_library
 *
 * Strictly separates creation from external publication (always requires owner approval).
 */

export type ProjectTemplateKind =
  | "cloudflare_worker_api"
  | "web_ts"
  | "android_compose"
  | "cli_library";

export interface ScaffoldedFile {
  path: string;
  role: "config" | "source" | "test" | "docs";
  content: string;
  bytes: number;
}

export interface ProjectScaffoldResult {
  projectName: string;
  slug: string;
  template: ProjectTemplateKind;
  version: string;
  goal: string;
  requirements: string[];
  architecture: {
    entrypoint: string;
    layers: string[];
    runtime: string;
    zero_cost_compatible: boolean;
  };
  files: ScaffoldedFile[];
  totalBytes: number;
  verificationSteps: string[];
  releaseReadiness: Array<{ check: string; status: "passed" | "pending_local_build" | "requires_owner_approval" }>;
  publication_requires_approval: true;
  honest_disclosure: string;
}

function toSlug(raw: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return clean || "aci-project";
}

function toPascal(raw: string): string {
  const parts = raw
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const joined = parts.map((p) => p[0]!.toUpperCase() + p.slice(1).toLowerCase()).join("");
  return joined || "AciProject";
}

function makeFile(path: string, role: ScaffoldedFile["role"], content: string): ScaffoldedFile {
  return {
    path,
    role,
    content,
    bytes: new TextEncoder().encode(content).byteLength,
  };
}

export function scaffoldSoftwareProject(params: {
  name: string;
  goal: string;
  template: ProjectTemplateKind;
  version?: string;
}): ProjectScaffoldResult {
  const projectName = params.name.trim().slice(0, 80) || "ACI Project";
  const goal = params.goal.trim().slice(0, 600) || "Software application scaffolded by ACI.";
  const slug = toSlug(projectName);
  const pascal = toPascal(projectName);
  const version = (params.version?.trim() || "0.1.0").slice(0, 24);
  const pkgId = `com.aistudio.${slug.replace(/-/g, "").slice(0, 18) || "app"}`;

  const requirements = [
    `Deliver core product objective: ${goal}`,
    "Enforce explicit input validation and structured error responses.",
    "Include automated unit tests verifying core behavior without empty assertions.",
    "Keep stack zero-cost compatible with zero hardcoded secrets.",
    "Require explicit owner approval before any external publication or deployment.",
  ];

  const files: ScaffoldedFile[] = [];
  let architecture: ProjectScaffoldResult["architecture"];
  let verificationSteps: string[] = [];

  if (params.template === "cloudflare_worker_api") {
    architecture = {
      entrypoint: "src/index.ts",
      layers: ["http_router", "domain_service", "unit_tests"],
      runtime: "Cloudflare Workers (TypeScript, ESM)",
      zero_cost_compatible: true,
    };
    verificationSteps = ["npm run typecheck", "npm test", "npx wrangler deploy --dry-run"];
    files.push(
      makeFile(
        "package.json",
        "config",
        JSON.stringify(
          {
            name: slug,
            version,
            private: true,
            type: "module",
            scripts: {
              typecheck: "tsc --noEmit",
              test: "node --test dist/test/*.test.js",
            },
          },
          null,
          2
        ) + "\n"
      ),
      makeFile(
        "src/service.ts",
        "source",
        `export interface HealthResponse {\n  ok: true;\n  service: string;\n  version: string;\n  goal: string;\n}\n\nexport function buildHealthPayload(service = "${slug}", version = "${version}"): HealthResponse {\n  return {\n    ok: true,\n    service,\n    version,\n    goal: ${JSON.stringify(goal)},\n  };\n}\n\nexport function validateInputMessage(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {\n  if (typeof raw !== "string") return { ok: false, error: "Message must be a string." };\n  const trimmed = raw.trim();\n  if (!trimmed) return { ok: false, error: "Message must not be empty." };\n  if (trimmed.length > 1000) return { ok: false, error: "Message exceeds 1000 characters." };\n  return { ok: true, value: trimmed };\n}\n`
      ),
      makeFile(
        "src/index.ts",
        "source",
        `import { buildHealthPayload, validateInputMessage } from "./service.js";\n\nexport default {\n  async fetch(request: Request): Promise<Response> {\n    const url = new URL(request.url);\n    if (request.method === "GET" && url.pathname === "/health") {\n      return Response.json(buildHealthPayload());\n    }\n    if (request.method === "POST" && url.pathname === "/v1/echo") {\n      const body = await request.json().catch(() => null) as { message?: unknown } | null;\n      const check = validateInputMessage(body?.message);\n      if (!check.ok) return Response.json({ ok: false, error: check.error }, { status: 400 });\n      return Response.json({ ok: true, message: check.value });\n    }\n    return Response.json({ ok: false, error: "Not Found" }, { status: 404 });\n  },\n};\n`
      ),
      makeFile(
        "test/service.test.ts",
        "test",
        `import assert from "node:assert/strict";\nimport test from "node:test";\nimport { buildHealthPayload, validateInputMessage } from "../src/service.js";\n\ntest("health payload reports service and version", () => {\n  const payload = buildHealthPayload();\n  assert.equal(payload.ok, true);\n  assert.equal(payload.service, "${slug}");\n  assert.equal(payload.version, "${version}");\n});\n\ntest("validateInputMessage rejects empty and accepts clean strings", () => {\n  assert.equal(validateInputMessage("").ok, false);\n  assert.equal(validateInputMessage(42).ok, false);\n  const ok = validateInputMessage("  hello world  ");\n  assert.equal(ok.ok, true);\n  if (ok.ok) assert.equal(ok.value, "hello world");\n});\n`
      )
    );
  } else if (params.template === "android_compose") {
    architecture = {
      entrypoint: `app/src/main/java/${pkgId.replace(/\./g, "/")}/MainActivity.kt`,
      layers: ["ui_compose", "state_viewmodel", "unit_tests"],
      runtime: "Android Kotlin + Jetpack Compose + Material 3",
      zero_cost_compatible: true,
    };
    verificationSteps = ["./gradlew :app:testDebugUnitTest :app:assembleDebug --no-daemon"];
    files.push(
      makeFile(
        `app/src/main/java/${pkgId.replace(/\./g, "/")}/${pascal}State.kt`,
        "source",
        `package ${pkgId}\n\ndata class ${pascal}UiState(\n    val title: String = ${JSON.stringify(projectName)},\n    val summary: String = ${JSON.stringify(goal)},\n    val items: List<String> = emptyList(),\n    val errorMessage: String? = null\n)\n\nfun validateNewItem(raw: String): Result<String> {\n    val trimmed = raw.trim()\n    return when {\n        trimmed.isEmpty() -> Result.failure(IllegalArgumentException("Item cannot be empty."))\n        trimmed.length > 200 -> Result.failure(IllegalArgumentException("Item exceeds 200 characters."))\n        else -> Result.success(trimmed)\n    }\n}\n`
      ),
      makeFile(
        `app/src/main/java/${pkgId.replace(/\./g, "/")}/${pascal}Screen.kt`,
        "source",
        `package ${pkgId}\n\nimport androidx.compose.foundation.layout.Arrangement\nimport androidx.compose.foundation.layout.Column\nimport androidx.compose.foundation.layout.fillMaxSize\nimport androidx.compose.foundation.layout.padding\nimport androidx.compose.material3.MaterialTheme\nimport androidx.compose.material3.Scaffold\nimport androidx.compose.material3.Text\nimport androidx.compose.runtime.Composable\nimport androidx.compose.ui.Modifier\nimport androidx.compose.ui.unit.dp\n\n@Composable\nfun ${pascal}Screen(state: ${pascal}UiState) {\n    Scaffold { padding ->\n        Column(\n            modifier = Modifier.fillMaxSize().padding(padding).padding(16.dp),\n            verticalArrangement = Arrangement.spacedBy(12.dp)\n        ) {\n            Text(text = state.title, style = MaterialTheme.typography.headlineSmall)\n            Text(text = state.summary, style = MaterialTheme.typography.bodyMedium)\n        }\n    }\n}\n`
      ),
      makeFile(
        `app/src/test/java/${pkgId.replace(/\./g, "/")}/${pascal}StateTest.kt`,
        "test",
        `package ${pkgId}\n\nimport org.junit.Assert.assertEquals\nimport org.junit.Assert.assertTrue\nimport org.junit.Test\n\nclass ${pascal}StateTest {\n    @Test\n    fun validateNewItemRejectsBlankAndTrimsValidInput() {\n        assertTrue(validateNewItem("   ").isFailure)\n        assertEquals("Task A", validateNewItem("  Task A  ").getOrNull())\n    }\n}\n`
      )
    );
  } else if (params.template === "web_ts") {
    architecture = {
      entrypoint: "index.html",
      layers: ["static_html", "typescript_module", "unit_tests"],
      runtime: "Zero-dependency Web (HTML5 + ES Modules)",
      zero_cost_compatible: true,
    };
    verificationSteps = ["tsc --noEmit", "node --test test/app.test.js"];
    files.push(
      makeFile(
        "index.html",
        "source",
        `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width,initial-scale=1">\n  <title>${projectName.replace(/[<>&"]/g, "")}</title>\n</head>\n<body>\n  <main id="app"><h1>${projectName.replace(/[<>&"]/g, "")}</h1><p>${goal.replace(/[<>&"]/g, "")}</p></main>\n  <script type="module" src="./src/app.js"></script>\n</body>\n</html>\n`
      ),
      makeFile(
        "src/app.ts",
        "source",
        `export function formatGreeting(name: string): string {\n  const clean = name.trim();\n  return clean ? \`Hello, \${clean}!\` : "Hello!";\n}\n`
      ),
      makeFile(
        "test/app.test.ts",
        "test",
        `import assert from "node:assert/strict";\nimport test from "node:test";\nimport { formatGreeting } from "../src/app.js";\n\ntest("formatGreeting trims input and handles blank values", () => {\n  assert.equal(formatGreeting("  ACI "), "Hello, ACI!");\n  assert.equal(formatGreeting("   "), "Hello!");\n});\n`
      )
    );
  } else {
    architecture = {
      entrypoint: "src/index.ts",
      layers: ["library_core", "unit_tests"],
      runtime: "Node.js TypeScript ESM Library / CLI",
      zero_cost_compatible: true,
    };
    verificationSteps = ["npm run typecheck", "npm test"];
    files.push(
      makeFile(
        "package.json",
        "config",
        JSON.stringify(
          {
            name: slug,
            version,
            private: true,
            type: "module",
            main: "./dist/src/index.js",
            scripts: { typecheck: "tsc --noEmit", test: "node --test dist/test/*.test.js" },
          },
          null,
          2
        ) + "\n"
      ),
      makeFile(
        "src/index.ts",
        "source",
        `export function run${pascal}(input: string): { ok: true; length: number; normalized: string } {\n  const normalized = input.trim().replace(/\\s+/g, " ");\n  return { ok: true, length: normalized.length, normalized };\n}\n`
      ),
      makeFile(
        "test/index.test.ts",
        "test",
        `import assert from "node:assert/strict";\nimport test from "node:test";\nimport { run${pascal} } from "../src/index.js";\n\ntest("run${pascal} normalizes whitespace", () => {\n  const out = run${pascal}("  alpha   beta ");\n  assert.equal(out.ok, true);\n  assert.equal(out.normalized, "alpha beta");\n  assert.equal(out.length, 10);\n});\n`
      )
    );
  }

  files.push(
    makeFile(
      "README.md",
      "docs",
      `# ${projectName}\n\nVersion: ${version}\nTemplate: \`${params.template}\`\n\n## Goal\n${goal}\n\n## Verification\n${verificationSteps.map((s) => `- \`${s}\``).join("\n")}\n\n## Release Safety\nThis project was scaffolded locally. External deployment or store publication requires explicit owner approval.\n`
    )
  );

  const totalBytes = files.reduce((sum, f) => sum + f.bytes, 0);

  return {
    projectName,
    slug,
    template: params.template,
    version,
    goal,
    requirements,
    architecture,
    files,
    totalBytes,
    verificationSteps,
    releaseReadiness: [
      { check: "Requirements and architecture manifest generated", status: "passed" },
      { check: "Non-empty source files and unit tests included", status: "passed" },
      { check: "No hardcoded secrets in generated template", status: "passed" },
      { check: "Execute compiler and test suite in target workspace", status: "pending_local_build" },
      { check: "External deployment / store publication", status: "requires_owner_approval" },
    ],
    publication_requires_approval: true,
    honest_disclosure:
      "Generated files are real starter source, tests, and documentation; they have NOT been compiled, deployed, or published inside this Worker request.",
  };
}
