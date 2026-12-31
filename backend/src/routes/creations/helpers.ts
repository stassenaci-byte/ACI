import { SUPPORTED_ARTIFACT_FORMATS, type ArtifactFormat, type ArtifactGenerationSpec } from "../../creations/generators.js";
import { DriveApiError } from "../../drive/client.js";
import { DriveAuthExpiredError, OAuthValidationError } from "../../drive/oauth.js";
import { jsonError } from "../../http/response.js";
import {
  R2AuthorizationError,
  R2ConfigError,
  R2NotFoundError,
  R2StorageError,
  R2ValidationError,
} from "../../storage/r2.js";

export const FORMAT_SET = new Set<string>(SUPPORTED_ARTIFACT_FORMATS);

export function mapCreationR2Error(err: unknown): Response | null {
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

export function validateCreationIdParam(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(trimmed)) return null;
  return trimmed;
}

export interface DeleteCreationBody extends Record<string, unknown> {
  confirm?: unknown;
  confirm_creation_id?: unknown;
}

export interface CreateCreationBody extends Record<string, unknown> {
  title?: string;
  category?: string;
  summary?: string;
  artifact_format?: string;
  body?: string;
  spec?: {
    sections?: Array<{ heading: string; content: string }>;
    rows?: Array<Array<string | number>>;
    slides?: Array<{ title: string; bullets: string[] }>;
    shape?: "cube" | "pyramid" | "cylinder" | "tower";
    svg_style?: "bar_chart" | "flowchart" | "geometric";
    audio_style?: "chime" | "chord" | "melody" | "pulse";
    language?: string;
  };
}

export function categoryForFormat(format: ArtifactFormat, rawCategory?: string): "document" | "code" | "system" | "media" {
  if (rawCategory === "code" || rawCategory === "system" || rawCategory === "media" || rawCategory === "document") {
    return rawCategory;
  }
  if (format === "svg" || format === "obj" || format === "stl" || format === "wav") return "media";
  if (format === "html" || format === "code" || format === "json") return "code";
  return "document";
}

export function buildSpec(title: string, bodyText: string, format: ArtifactFormat, extra?: CreateCreationBody["spec"]): ArtifactGenerationSpec {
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
    language: extra?.language,
  };
}
