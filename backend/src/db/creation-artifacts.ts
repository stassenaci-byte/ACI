import {
  base64ToUint8Array,
  uint8ArrayToBase64,
  type GeneratedArtifactOutput,
} from "../creations/generators.js";

export interface CreationArtifactRow {
  id: string;
  owner_id: string;
  creation_id: string;
  version_number: number;
  artifact_format: string;
  filename: string;
  mime_type: string;
  content_base64: string;
  size_bytes: number;
  sha256_hex: string;
  generator_kind: string;
  created_at: number;
}

export interface CreationArtifactMeta {
  id: string;
  creation_id: string;
  version_number: number;
  artifact_format: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  sha256_hex: string;
  generator_kind: string;
  created_at: number;
}

export interface CreationPublicationRow {
  id: string;
  creation_id: string;
  target_type: string;
  target_ref: string;
  drive_slot_index: number | null;
  remote_file_id: string | null;
  remote_url: string | null;
  status: string;
  created_at: number;
}

// Guard against oversized D1 rows on Cloudflare free tier (1MB max per BLOB/TEXT safely capped to 700KB raw)
const MAX_D1_ARTIFACT_BYTES = 700_000;

export async function saveCreationArtifactD1(
  db: D1Database,
  params: {
    ownerId: string;
    creationId: string;
    versionNumber: number;
    artifact: GeneratedArtifactOutput;
    now?: number;
  }
): Promise<CreationArtifactMeta> {
  if (params.artifact.sizeBytes > MAX_D1_ARTIFACT_BYTES) {
    throw new Error(
      `Artifact exceeds safe D1 inline storage limit (${MAX_D1_ARTIFACT_BYTES} bytes). Bind R2 CREATIONS_BUCKET for larger files.`
    );
  }
  const id = crypto.randomUUID();
  const now = params.now ?? Date.now();
  const contentBase64 = uint8ArrayToBase64(params.artifact.bytes);

  await db
    .prepare(
      `INSERT INTO creation_artifacts (
         id, owner_id, creation_id, version_number, artifact_format,
         filename, mime_type, content_base64, size_bytes, sha256_hex,
         generator_kind, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      params.ownerId,
      params.creationId,
      params.versionNumber,
      params.artifact.format,
      params.artifact.filename,
      params.artifact.mimeType,
      contentBase64,
      params.artifact.sizeBytes,
      params.artifact.sha256Hex,
      params.artifact.generatorKind,
      now
    )
    .run();

  return {
    id,
    creation_id: params.creationId,
    version_number: params.versionNumber,
    artifact_format: params.artifact.format,
    filename: params.artifact.filename,
    mime_type: params.artifact.mimeType,
    size_bytes: params.artifact.sizeBytes,
    sha256_hex: params.artifact.sha256Hex,
    generator_kind: params.artifact.generatorKind,
    created_at: now,
  };
}

export async function getCreationArtifactD1(
  db: D1Database,
  ownerId: string,
  creationId: string,
  versionNumber?: number
): Promise<{ meta: CreationArtifactMeta; bytes: Uint8Array } | null> {
  const row = versionNumber !== undefined
    ? await db
        .prepare(
          `SELECT * FROM creation_artifacts
           WHERE owner_id = ? AND creation_id = ? AND version_number = ?
           ORDER BY created_at DESC LIMIT 1`
        )
        .bind(ownerId, creationId, versionNumber)
        .first<CreationArtifactRow>()
    : await db
        .prepare(
          `SELECT * FROM creation_artifacts
           WHERE owner_id = ? AND creation_id = ?
           ORDER BY version_number DESC, created_at DESC LIMIT 1`
        )
        .bind(ownerId, creationId)
        .first<CreationArtifactRow>();

  if (!row) return null;
  return {
    meta: {
      id: row.id,
      creation_id: row.creation_id,
      version_number: row.version_number,
      artifact_format: row.artifact_format,
      filename: row.filename,
      mime_type: row.mime_type,
      size_bytes: row.size_bytes,
      sha256_hex: row.sha256_hex,
      generator_kind: row.generator_kind,
      created_at: row.created_at,
    },
    bytes: base64ToUint8Array(row.content_base64),
  };
}

export async function listCreationArtifactsMetaD1(
  db: D1Database,
  ownerId: string,
  creationId: string
): Promise<CreationArtifactMeta[]> {
  const res = await db
    .prepare(
      `SELECT id, creation_id, version_number, artifact_format, filename, mime_type,
              size_bytes, sha256_hex, generator_kind, created_at
       FROM creation_artifacts
       WHERE owner_id = ? AND creation_id = ?
       ORDER BY version_number DESC, created_at DESC`
    )
    .bind(ownerId, creationId)
    .all<CreationArtifactMeta>();
  return res.results;
}

export async function recordCreationPublication(
  db: D1Database,
  params: {
    ownerId: string;
    creationId: string;
    targetType: string;
    targetRef: string;
    driveSlotIndex?: number | null;
    remoteFileId?: string | null;
    remoteUrl?: string | null;
    status: string;
    now?: number;
  }
): Promise<CreationPublicationRow> {
  const id = crypto.randomUUID();
  const now = params.now ?? Date.now();
  await db
    .prepare(
      `INSERT INTO creation_publications (
         id, owner_id, creation_id, target_type, target_ref,
         drive_slot_index, remote_file_id, remote_url, status, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      params.ownerId,
      params.creationId,
      params.targetType,
      params.targetRef,
      params.driveSlotIndex ?? null,
      params.remoteFileId ?? null,
      params.remoteUrl ?? null,
      params.status,
      now
    )
    .run();

  return {
    id,
    creation_id: params.creationId,
    target_type: params.targetType,
    target_ref: params.targetRef,
    drive_slot_index: params.driveSlotIndex ?? null,
    remote_file_id: params.remoteFileId ?? null,
    remote_url: params.remoteUrl ?? null,
    status: params.status,
    created_at: now,
  };
}

export async function listCreationPublications(
  db: D1Database,
  ownerId: string,
  creationId: string
): Promise<CreationPublicationRow[]> {
  const res = await db
    .prepare(
      `SELECT id, creation_id, target_type, target_ref, drive_slot_index,
              remote_file_id, remote_url, status, created_at
       FROM creation_publications
       WHERE owner_id = ? AND creation_id = ?
       ORDER BY created_at DESC LIMIT 50`
    )
    .bind(ownerId, creationId)
    .all<CreationPublicationRow>();
  return res.results;
}
