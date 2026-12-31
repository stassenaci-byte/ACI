import { buildZipArchive } from "./zip-writer.js";
import type { GeneratedArtifactOutput } from "./generators.js";
import type { ProjectScaffoldResult } from "../ai/project-scaffolder.js";

const MAX_PROJECT_FILES = 80;
const MAX_PROJECT_BYTES = 1_500_000;

function safeProjectPath(path: string): string {
  const normalized = path.replace(/\\/g, "/").replace(/^\\/+/, "");
  if (!normalized || normalized.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new Error(`Unsafe generated project path: ${path}`);
  }
  if (normalized.startsWith(".git/") || normalized === ".git") {
    throw new Error("Generated project may not contain Git metadata.");
  }
  return normalized;
}

/**
 * Package actual scaffolded source files into a downloadable, reproducible ZIP.
 * This is source delivery only; compilation and APK production remain separate
 * verification stages and are never implied by archive creation.
 */
export async function buildProjectSourceArchive(
  project: ProjectScaffoldResult
): Promise<GeneratedArtifactOutput> {
  if (project.files.length === 0 || project.files.length > MAX_PROJECT_FILES) {
    throw new Error("Generated project file count is outside the supported archive limit.");
  }

  const entries = project.files.map((file) => ({
    name: safeProjectPath(file.path),
    data: file.content,
  }));
  const totalBytes = entries.reduce((sum, entry) => sum + new TextEncoder().encode(entry.data).byteLength, 0);
  if (totalBytes > MAX_PROJECT_BYTES) {
    throw new Error("Generated project exceeds the source archive size limit.");
  }

  const manifest = {
    schema_version: 1,
    generator: "ACI",
    project_name: project.projectName,
    slug: project.slug,
    template: project.template,
    version: project.version,
    source_file_count: entries.length,
    source_bytes: totalBytes,
    build_status: "not_built",
    verification_steps: project.verificationSteps,
    publication_requires_approval: true,
  };
  entries.push({ name: "aci-project-manifest.json", data: JSON.stringify(manifest, null, 2) + "\n" });

  const bytes = buildZipArchive(entries);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256Hex = Array.from(new Uint8Array(digest))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");

  return {
    format: "code",
    filename: `${project.slug}-source.zip`,
    mimeType: "application/zip",
    bytes,
    sizeBytes: bytes.byteLength,
    sha256Hex,
    generatorKind: "aci_project_source_zip",
    previewText: `${project.projectName} source archive (${entries.length} files; build not yet run)`,
  };
}
