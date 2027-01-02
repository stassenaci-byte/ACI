import {
  generateRealCreationArtifact,
  SUPPORTED_ARTIFACT_FORMATS,
  type ArtifactFormat,
  type ArtifactGenerationSpec,
} from "../creations/generators.js";
import { scaffoldSoftwareProject, type ProjectTemplateKind } from "../ai/project-scaffolder.js";
import { buildProjectSourceArchive } from "../creations/project-source-archive.js";
import { dispatchGeneratedAndroidBuild, fetchGeneratedAndroidBuildArtifact, fetchLatestVerifiedAciReleaseArtifact, getGeneratedAndroidBuildStatus } from "../creations/github-android-build.js";
import {
  getCreationArtifactD1,
  listCreationArtifactsMetaD1,
  listCreationPublications,
  recordCreationPublication,
  saveCreationArtifactD1,
} from "../db/creation-artifacts.js";
import {
  createCreationWithVersion,
  deleteCreationForOwner,
  getCreationForOwner,
  getCreationVersionForOwner,
  listCreationsForOwner,
  listCreationVersionsForOwner,
} from "../db/creations.js";
import { DriveApiError, uploadDriveFileMultipart } from "../drive/client.js";
import { DriveAuthExpiredError, OAuthValidationError } from "../drive/oauth.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";
import {
  buildOwnerR2Key,
  deleteOwnerObject,
  getOwnerObject,
  isR2BucketBound,
  putOwnerObject,
  R2AuthorizationError,
  R2ConfigError,
  R2NotFoundError,
  R2StorageError,
  R2ValidationError,
} from "../storage/r2.js";

const FORMAT_SET = new Set<string>(SUPPORTED_ARTIFACT_FORMATS);

function mapCreationR2Error(err: unknown): Response | null {
  if (
    err instanceof R2ConfigError ||
    err instanceof R2ValidationError ||
    err instanceof R2AuthorizationError ||
    err instanceof R2StorageError
  ) {
    return jsonError(err.httpStatus, err.code, err.message);
  }
  if (err instanceof R2NotFoundError) {
    return jsonError(404, err.code, err.message);
  }
  if (err instanceof DriveAuthExpiredError) {
    return jsonError(401, "DRIVE_AUTH_EXPIRED", err.message);
  }
  if (err instanceof DriveApiError) {
    return jsonError(err.httpStatus, err.code, err.message);
  }
  if (err instanceof OAuthValidationError) {
    return jsonError(400, "DRIVE_SLOT_ERROR", err.message);
  }
  return null;
}

function validateCreationIdParam(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(trimmed)) return null;
  return trimmed;
}

interface DeleteCreationBody extends Record<string, unknown> {
  confirm?: unknown;
  confirm_creation_id?: unknown;
}

interface CreateCreationBody extends Record<string, unknown> {
  title?: string;
  category?: string;
  summary?: string;
  artifact_format?: string;
  body?: string;
  spec?: {
    sections?: Array<{ heading: string; content: string }>;
    rows?: Array<Array<string | number>>;
    slides?: Array<{ title: string; bullets: string[] }>;
    shape?: "cube" | "pyramid" | "cylinder" | "tower" | "sphere" | "cone" | "torus" | "octahedron";
    svg_style?: "bar_chart" | "flowchart" | "geometric" | "logo" | "poster" | "icon";
    audio_style?: "chime" | "chord" | "melody" | "pulse";
    music_root?: string;
    music_scale?: string;
    music_bpm?: number;
    music_bars?: number;
    language?: string;
  };
}

function categoryForFormat(format: ArtifactFormat, rawCategory?: string): "document" | "code" | "system" | "media" {
  if (rawCategory === "code" || rawCategory === "system" || rawCategory === "media" || rawCategory === "document") {
    return rawCategory;
  }
  if (format === "svg" || format === "motion" || format === "obj" || format === "stl" || format === "wav" || format === "mid") return "media";
  if (format === "html" || format === "code" || format === "json") return "code";
  return "document";
}

function buildSpec(title: string, bodyText: string, format: ArtifactFormat, extra?: CreateCreationBody["spec"]): ArtifactGenerationSpec {
  return {
    title,
    body: bodyText,
    format,
    sections: Array.isArray(extra?.sections) ? extra.sections : undefined,
    rows: Array.isArray(extra?.rows) ? extra.rows : undefined,
    slides: Array.isArray(extra?.slides) ? extra.slides : undefined,
    shape: extra?.shape,
    svgStyle: extra?.svg_style,
    audioStyle: extra?.audio_style,
    musicRoot: extra?.music_root,
    musicScale: extra?.music_scale,
    musicBpm: extra?.music_bpm,
    musicBars: extra?.music_bars,
    language: extra?.language,
  };
}

export async function handleListCreations(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const items = await listCreationsForOwner(ctx.env.DB, auth.owner.ownerId);
  return jsonOk({ items, supported_formats: SUPPORTED_ARTIFACT_FORMATS });
}

export async function handleCreateCreation(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<CreateCreationBody>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const title = parsed.data.title?.trim() ?? "";
  if (!title || title.length > 200) {
    return jsonError(400, "INVALID_TITLE", "title must be 1–200 characters.");
  }

  const rawFormat = parsed.data.artifact_format?.trim().toLowerCase();
  if (rawFormat && !FORMAT_SET.has(rawFormat)) {
    return jsonError(
      400,
      "INVALID_ARTIFACT_FORMAT",
      `Unsupported artifact_format "${rawFormat}". Supported: ${SUPPORTED_ARTIFACT_FORMATS.join(", ")}.`
    );
  }
  const artifactFormat = rawFormat ? (rawFormat as ArtifactFormat) : null;
  const category = artifactFormat
    ? categoryForFormat(artifactFormat, parsed.data.category?.trim())
    : (() => {
        const c = parsed.data.category?.trim() ?? "document";
        return c === "code" || c === "system" || c === "media" ? c : "document";
      })();

  const bodyText = (parsed.data.body ?? parsed.data.summary ?? "").trim();
  const creationId = crypto.randomUUID();
  const now = Date.now();

  let artifactMeta = null;
  let r2Bucket: "CREATIONS_BUCKET" | null = null;
  let r2Key: string | null = null;
  let checksumSha256: string | null = null;

  if (artifactFormat) {
    const generated = await generateRealCreationArtifact(
      buildSpec(title, bodyText, artifactFormat, parsed.data.spec)
    );
    checksumSha256 = generated.sha256Hex;

    // Persist to R2 when bound, and always persist real bytes to D1 creation_artifacts (when within safe size limit)
    if (isR2BucketBound(ctx.env, "CREATIONS_BUCKET")) {
      const candidateKey = buildOwnerR2Key({
        ownerId: auth.owner.ownerId,
        category: "creations",
        objectId: creationId,
        version: 1,
        filename: generated.filename,
      });
      try {
        const stored = await putOwnerObject(ctx.env, {
          bucketName: "CREATIONS_BUCKET",
          ownerId: auth.owner.ownerId,
          r2Key: candidateKey,
          body: generated.bytes,
          contentType: generated.mimeType,
          customMetadata: {
            creation_id: creationId,
            category,
            format: generated.format,
            version: "1",
          },
        });
        r2Bucket = "CREATIONS_BUCKET";
        r2Key = stored.r2Key;
        checksumSha256 = stored.sha256Hex;
      } catch {
        // Gracefully fall back to D1 inline artifact storage
      }
    }

    const creation = await createCreationWithVersion(ctx.env.DB, {
      id: creationId,
      ownerId: auth.owner.ownerId,
      title,
      category,
      summary: (parsed.data.summary?.trim() || generated.previewText).slice(0, 1200),
      r2Bucket,
      r2Key,
      checksumSha256,
      changeNote: `Generated ${generated.format.toUpperCase()} artifact (${generated.generatorKind})`,
      now,
    });

    artifactMeta = await saveCreationArtifactD1(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      creationId,
      versionNumber: 1,
      artifact: generated,
      now,
    });

    return jsonOk({ creation, artifact: artifactMeta }, 201);
  }

  const creation = await createCreationWithVersion(ctx.env.DB, {
    id: creationId,
    ownerId: auth.owner.ownerId,
    title,
    category,
    summary: parsed.data.summary?.trim() ?? "",
    r2Bucket: null,
    r2Key: null,
    now,
  });

  return jsonOk({ creation, artifact: null }, 201);
}

export async function handleGenerateCreationArtifact(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const creationId = validateCreationIdParam(ctx.params.creationId);
  if (!creationId) {
    return jsonError(400, "INVALID_CREATION_ID", "Invalid creation identifier.");
  }

  const creation = await getCreationForOwner(ctx.env.DB, auth.owner.ownerId, creationId);
  if (!creation) {
    return jsonError(404, "CREATION_NOT_FOUND", "Creation record was not found.");
  }

  const parsed = await readJsonBody<{
    artifact_format?: string;
    body?: string;
    spec?: CreateCreationBody["spec"];
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const rawFormat = (parsed.data.artifact_format?.trim().toLowerCase() || "md");
  if (!FORMAT_SET.has(rawFormat)) {
    return jsonError(
      400,
      "INVALID_ARTIFACT_FORMAT",
      `Unsupported artifact_format "${rawFormat}". Supported: ${SUPPORTED_ARTIFACT_FORMATS.join(", ")}.`
    );
  }

  const existingArtifacts = await listCreationArtifactsMetaD1(
    ctx.env.DB,
    auth.owner.ownerId,
    creationId
  );
  const nextVersion =
    Math.max(
      creation.current_version,
      ...existingArtifacts.map((a) => a.version_number)
    ) + 1;

  const generated = await generateRealCreationArtifact(
    buildSpec(
      creation.title,
      parsed.data.body?.trim() || creation.summary,
      rawFormat as ArtifactFormat,
      parsed.data.spec
    )
  );

  const saved = await saveCreationArtifactD1(ctx.env.DB, {
    ownerId: auth.owner.ownerId,
    creationId,
    versionNumber: nextVersion,
    artifact: generated,
  });

  await ctx.env.DB
    .prepare("UPDATE creations SET current_version = ?, updated_at = ? WHERE id = ? AND owner_id = ?")
    .bind(nextVersion, Date.now(), creationId, auth.owner.ownerId)
    .run();

  return jsonOk({
    creation_id: creationId,
    artifact: saved,
    download_url: `/v1/creations/${creationId}/download?version=${nextVersion}`,
  }, 201);
}

export async function handleGetCreationDetail(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const creationId = validateCreationIdParam(ctx.params.creationId);
  if (!creationId) {
    return jsonError(400, "INVALID_CREATION_ID", "Invalid creation identifier.");
  }

  const creation = await getCreationForOwner(ctx.env.DB, auth.owner.ownerId, creationId);
  if (!creation) {
    return jsonError(404, "CREATION_NOT_FOUND", "Creation record was not found.");
  }

  const [versions, artifacts, publications] = await Promise.all([
    listCreationVersionsForOwner(ctx.env.DB, auth.owner.ownerId, creationId),
    listCreationArtifactsMetaD1(ctx.env.DB, auth.owner.ownerId, creationId),
    listCreationPublications(ctx.env.DB, auth.owner.ownerId, creationId),
  ]);
  return jsonOk({ creation, versions, artifacts, publications });
}

export async function handleDownloadCreationArtifact(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const creationId = validateCreationIdParam(ctx.params.creationId);
  if (!creationId) {
    return jsonError(400, "INVALID_CREATION_ID", "Invalid creation identifier.");
  }

  const rawVersion = ctx.url.searchParams.get("version");
  let versionNumber: number | undefined;
  if (rawVersion !== null) {
    const parsed = Number(rawVersion);
    if (!Number.isInteger(parsed) || parsed < 1) {
      return jsonError(400, "INVALID_VERSION", "version must be a positive integer.");
    }
    versionNumber = parsed;
  }

  try {
    const creation = await getCreationForOwner(ctx.env.DB, auth.owner.ownerId, creationId);
    if (!creation) {
      return jsonError(404, "CREATION_NOT_FOUND", "Creation record was not found.");
    }

    // 1. Check D1 creation_artifacts first (always available even without R2)
    const d1Artifact = await getCreationArtifactD1(
      ctx.env.DB,
      auth.owner.ownerId,
      creationId,
      versionNumber
    );
    if (d1Artifact) {
      const copy = new Uint8Array(d1Artifact.bytes.byteLength);
      copy.set(d1Artifact.bytes);
      return new Response(copy.buffer, {
        status: 200,
        headers: {
          "Content-Type": d1Artifact.meta.mime_type,
          "Content-Disposition": `attachment; filename="${d1Artifact.meta.filename.replace(/["\\\r\n]/g, "_")}"`,
          "Content-Length": String(d1Artifact.bytes.byteLength),
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
          "Referrer-Policy": "no-referrer",
          "Cache-Control": "no-store",
          "X-ACI-SHA256": d1Artifact.meta.sha256_hex,
          "X-ACI-Generator": d1Artifact.meta.generator_kind,
        },
      });
    }

    // 2. Fall back to R2 CREATIONS_BUCKET for legacy R2-only artifacts
    const version = await getCreationVersionForOwner(
      ctx.env.DB,
      auth.owner.ownerId,
      creationId,
      versionNumber ?? creation.current_version
    );
    const targetKey = version?.r2_key ?? (versionNumber === undefined ? creation.r2_key : null);

    if (!targetKey) {
      return jsonError(
        404,
        "CREATION_ARTIFACT_NOT_FOUND",
        "Creation has no generated or stored artifact for the requested version. Call POST /v1/creations/:creationId/generate first."
      );
    }

    const obj = await getOwnerObject(ctx.env, {
      bucketName: "CREATIONS_BUCKET",
      ownerId: auth.owner.ownerId,
      r2Key: targetKey,
    });

    const filenamePart = targetKey.split("/").pop() || `${creation.id}.txt`;
    const headers = new Headers({
      "Content-Type": obj.httpMetadata?.contentType || "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filenamePart.replace(/["\\\r\n]/g, "_")}"`,
      "Content-Length": String(obj.size),
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    });
    if (obj.etag) headers.set("ETag", obj.etag);
    const sha = version?.checksum_sha256 ?? obj.customMetadata?.sha256_hex;
    if (sha) headers.set("X-ACI-SHA256", sha);

    return new Response(obj.body, { status: 200, headers });
  } catch (err) {
    const mapped = mapCreationR2Error(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handlePublishCreationToDrive(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const creationId = validateCreationIdParam(ctx.params.creationId);
  if (!creationId) {
    return jsonError(400, "INVALID_CREATION_ID", "Invalid creation identifier.");
  }

  const parsed = await readJsonBody<{
    slot_index?: number;
    parent_id?: string | null;
    file_name?: string | null;
    version?: number | null;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const slotIndex = Number(parsed.data.slot_index);
  if (!Number.isInteger(slotIndex) || slotIndex < 1 || slotIndex > 5) {
    return jsonError(400, "INVALID_SLOT", "slot_index must be an integer between 1 and 5.");
  }

  try {
    const creation = await getCreationForOwner(ctx.env.DB, auth.owner.ownerId, creationId);
    if (!creation) {
      return jsonError(404, "CREATION_NOT_FOUND", "Creation record was not found.");
    }

    let bytes: Uint8Array;
    let fileName: string;
    let mimeType: string;

    const d1Artifact = await getCreationArtifactD1(
      ctx.env.DB,
      auth.owner.ownerId,
      creationId,
      typeof parsed.data.version === "number" ? parsed.data.version : undefined
    );
    if (d1Artifact) {
      bytes = d1Artifact.bytes;
      fileName = parsed.data.file_name?.trim() || d1Artifact.meta.filename;
      mimeType = d1Artifact.meta.mime_type.split(";")[0]!.trim();
    } else {
      // Fall back to publishing a clean Markdown file containing the creation summary
      const fallbackText = `# ${creation.title}\n\n${creation.summary}\n`;
      bytes = new TextEncoder().encode(fallbackText);
      const slug = creation.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || creation.id;
      fileName = parsed.data.file_name?.trim() || `${slug}.md`;
      mimeType = "text/markdown";
    }

    const uploaded = await uploadDriveFileMultipart(
      ctx.env,
      auth.owner.ownerId,
      slotIndex,
      {
        fileName,
        mimeType,
        bytes,
        parentId: parsed.data.parent_id ?? null,
        description: `Published from ACI Creation: ${creation.title}`,
      },
      ctx.fetchImpl
    );

    const publication = await recordCreationPublication(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      creationId,
      targetType: "google_drive",
      targetRef: `DRV-0${slotIndex}/${uploaded.name}`,
      driveSlotIndex: slotIndex,
      remoteFileId: uploaded.id,
      remoteUrl: uploaded.webViewLink,
      status: "published",
    });

    return jsonOk({
      published: true,
      publication,
      drive_file: {
        slot_index: slotIndex,
        file_id: uploaded.id,
        name: uploaded.name,
        web_view_link: uploaded.webViewLink,
      },
    }, 201);
  } catch (err) {
    const mapped = mapCreationR2Error(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleDeleteCreation(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const creationId = validateCreationIdParam(ctx.params.creationId);
  if (!creationId) {
    return jsonError(400, "INVALID_CREATION_ID", "Invalid creation identifier.");
  }

  const parsed = await readJsonBody<DeleteCreationBody>(ctx.request);
  if (!parsed.ok) {
    return jsonError(
      400,
      "DELETE_CONFIRMATION_REQUIRED",
      "Deleting a creation requires JSON body { confirm: true, confirm_creation_id }."
    );
  }
  if (parsed.data.confirm !== true || parsed.data.confirm_creation_id !== creationId) {
    return jsonError(
      400,
      "DELETE_CONFIRMATION_REQUIRED",
      "Explicit delete confirmation with confirm=true and matching confirm_creation_id is required."
    );
  }

  try {
    const creation = await getCreationForOwner(ctx.env.DB, auth.owner.ownerId, creationId);
    if (!creation) {
      return jsonError(404, "CREATION_NOT_FOUND", "Creation record was not found.");
    }

    const versions = await listCreationVersionsForOwner(ctx.env.DB, auth.owner.ownerId, creationId);
    const keysToDelete = new Set<string>();
    if (creation.r2_key) keysToDelete.add(creation.r2_key);
    for (const v of versions) {
      if (v.r2_key) keysToDelete.add(v.r2_key);
    }

    if (keysToDelete.size > 0) {
      if (!isR2BucketBound(ctx.env, "CREATIONS_BUCKET")) {
        return jsonError(
          503,
          "R2_NOT_CONFIGURED",
          "Cloudflare R2 bucket binding (CREATIONS_BUCKET) is not attached; cannot remove stored artifacts safely."
        );
      }
      for (const r2Key of keysToDelete) {
        await deleteOwnerObject(ctx.env, {
          bucketName: "CREATIONS_BUCKET",
          ownerId: auth.owner.ownerId,
          r2Key,
        });
      }
    }

    await deleteCreationForOwner(ctx.env.DB, auth.owner.ownerId, creationId);

    return jsonOk({
      deleted: true,
      creation_id: creationId,
      deleted_object_count: keysToDelete.size,
    });
  } catch (err) {
    const mapped = mapCreationR2Error(err);
    if (mapped) return mapped;
    throw err;
  }
}

const VALID_PROJECT_TEMPLATES = new Set<ProjectTemplateKind>([
  "cloudflare_worker_api",
  "web_ts",
  "android_compose",
  "cli_library",
]);

export async function handleScaffoldProject(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const parsed = await readJsonBody(ctx.request);
    if (!parsed.ok) {
      return jsonError(400, "INVALID_JSON", parsed.error);
    }
    const body = parsed.data;
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const goal = typeof body.goal === "string" ? body.goal.trim() : "";
    const rawTemplate = typeof body.template === "string" ? body.template.trim() : "cloudflare_worker_api";

    if (!name) {
      return jsonError(400, "INVALID_INPUT", "Project name is required.");
    }
    if (!goal) {
      return jsonError(400, "INVALID_INPUT", "Project goal is required.");
    }
    if (!VALID_PROJECT_TEMPLATES.has(rawTemplate as ProjectTemplateKind)) {
      return jsonError(
        400,
        "INVALID_TEMPLATE",
        "template must be one of: cloudflare_worker_api, web_ts, android_compose, cli_library."
      );
    }

    const result = scaffoldSoftwareProject({
      name,
      goal,
      template: rawTemplate as ProjectTemplateKind,
      version: typeof body.version === "string" ? body.version : undefined,
    });
    const artifact = await buildProjectSourceArchive(result);
    const creationId = crypto.randomUUID();
    const now = Date.now();
    const creation = await createCreationWithVersion(ctx.env.DB, {
      id: creationId,
      ownerId: auth.owner.ownerId,
      title: result.projectName,
      category: "code",
      summary: artifact.previewText,
      checksumSha256: artifact.sha256Hex,
      changeNote: "Generated project source archive; target build has not yet run.",
      now,
    });
    const savedArtifact = await saveCreationArtifactD1(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      creationId,
      versionNumber: 1,
      artifact,
      now,
    });
    const androidBuild = result.template === "android_compose"
      ? await dispatchGeneratedAndroidBuild(
          ctx.env,
          { projectName: result.projectName, projectSlug: result.slug, creationId, archiveBytes: artifact.bytes },
          ctx.fetchImpl
        )
      : null;
    const buildStatus = androidBuild?.queued ? "queued" : "not_built";
    return jsonOk({
      ...result,
      creation,
      artifact: savedArtifact,
      download_url: `/v1/creations/${creationId}/download?version=1`,
      build_status: buildStatus,
      build_workflow_url: androidBuild?.workflowUrl ?? null,
      build_dispatch_reason: androidBuild?.reason ?? null,
      honest_disclosure: androidBuild?.queued
        ? "Source files were generated and saved. GitHub Actions accepted the Android build request; compilation, tests, and APK verification are still pending."
        : result.template === "android_compose"
          ? "Source files were generated and saved, but the Android build was not queued: " + (androidBuild?.reason ?? "unknown dispatch error")
          : "Source files were generated, packaged, and saved. This template does not yet have an automated target build.",
    }, 201);
  } catch (err) {
    const mapped = mapCreationR2Error(err);
    if (mapped) return mapped;
    throw err;
  }
}



export async function handleDownloadGeneratedAndroidBuildArtifact(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const creationId = validateCreationIdParam(ctx.params.creationId);
  if (!creationId) {
    return jsonError(400, "INVALID_CREATION_ID", "Invalid creation identifier.");
  }
  const creation = await getCreationForOwner(ctx.env.DB, auth.owner.ownerId, creationId);
  if (!creation) {
    return jsonError(404, "CREATION_NOT_FOUND", "Creation record was not found.");
  }
  if (creation.category !== "code") {
    return jsonError(409, "NOT_ANDROID_BUILD", "This creation is not an Android project.");
  }

  try {
    const artifact = await fetchGeneratedAndroidBuildArtifact(ctx.env, creationId, ctx.fetchImpl);
    const headers = new Headers({
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="aci-android-build-${creationId}.zip"`,
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
      "X-ACI-GitHub-Artifact-ID": String(artifact.artifactId),
    });
    return new Response(artifact.response.body, { status: 200, headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Verified Android artifact is unavailable.";
    return jsonError(409, "ANDROID_BUILD_ARTIFACT_UNAVAILABLE", message);
  }
}

export async function handleGetGeneratedAndroidBuildStatus(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const creationId = validateCreationIdParam(ctx.params.creationId);
  if (!creationId) {
    return jsonError(400, "INVALID_CREATION_ID", "Invalid creation identifier.");
  }
  const creation = await getCreationForOwner(ctx.env.DB, auth.owner.ownerId, creationId);
  if (!creation) {
    return jsonError(404, "CREATION_NOT_FOUND", "Creation record was not found.");
  }
  if (creation.category !== "code") {
    return jsonError(409, "NOT_ANDROID_BUILD", "This creation is not an Android project.");
  }

  const status = await getGeneratedAndroidBuildStatus(ctx.env, creationId, ctx.fetchImpl);
  return jsonOk({
    creation_id: creationId,
    ...status,
    honest_disclosure: status.message,
  });
}


/** Owner-authenticated retrieval of the latest verified signed ACI app build. */
export async function handleDownloadLatestVerifiedAciRelease(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  try {
    const artifact = await fetchLatestVerifiedAciReleaseArtifact(ctx.env, ctx.fetchImpl);
    const headers = new Headers({
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="aci-verified-release-artifact.zip"',
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
      "X-ACI-GitHub-Artifact-ID": String(artifact.artifactId),
      "X-ACI-GitHub-Run-ID": String(artifact.runId),
    });
    if (artifact.runUrl) headers.set("X-ACI-GitHub-Run-URL", artifact.runUrl);
    return new Response(artifact.response.body, { status: 200, headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Verified ACI release artifact is unavailable.";
    return jsonError(409, "ACI_RELEASE_ARTIFACT_UNAVAILABLE", message);
  }
}
