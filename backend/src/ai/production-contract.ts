/**
 * ACI shared creative-production contract.
 *
 * This is a deterministic project/timeline/task validation layer. It does not
 * claim to render video, clone voices, or generate neural music.
 */
export type ProductionStudio =
  | "film" | "video" | "image" | "music" | "animation" | "app" | "game";

export type ProductionTaskStatus =
  | "pending" | "running" | "completed" | "failed" | "cancelled" | "blocked";

export type ProductionAssetKind =
  | "image" | "audio" | "video" | "font" | "model" | "document"
  | "mesh" | "vector" | "voice_reference" | "identity_reference" | "motion_reference";

export interface ProductionAsset {
  id: string;
  kind: ProductionAssetKind;
  uri: string;
  sha256?: string;
  source: "user" | "generated" | "licensed" | "public_domain";
  consent: "not_required" | "granted" | "not_granted" | "unknown";
  metadata?: Record<string, string | number | boolean>;
}

export interface ProductionShot {
  id: string;
  scene_id: string;
  order: number;
  start_ms: number;
  duration_ms: number;
  description: string;
  camera?: { framing?: string; movement?: string; lens_mm?: number };
  asset_ids: string[];
  dialogue?: string;
  audio_cue_ids: string[];
}

export interface ProductionScene {
  id: string;
  title: string;
  order: number;
  location?: string;
  time_of_day?: string;
  shot_ids: string[];
}

export interface ProductionTask {
  id: string;
  engine_id: string;
  depends_on: string[];
  status: ProductionTaskStatus;
  idempotency_key: string;
  attempt: number;
  max_attempts: number;
  checkpoint?: string;
  input?: Record<string, unknown>;
  requires_owner_approval?: boolean;
}

export interface ProductionQualityCheck {
  id: string;
  status: "passed" | "failed" | "warning" | "not_run";
  message: string;
  evidence_asset_ids?: string[];
}

export interface ProductionProject {
  schema_version: "1.0";
  id: string;
  title: string;
  studio: ProductionStudio;
  created_at: string;
  updated_at: string;
  duration_ms: number;
  frame_rate: number;
  width: number;
  height: number;
  scenes: ProductionScene[];
  shots: ProductionShot[];
  assets: ProductionAsset[];
  tasks: ProductionTask[];
  quality_checks: ProductionQualityCheck[];
  excluded_capabilities: string[];
  provenance: {
    created_by: "user" | "aci";
    provider_ids: string[];
    notes: string[];
  };
}

export interface ProductionValidationIssue {
  code: string;
  path: string;
  message: string;
  severity: "error" | "warning";
}

export interface ProductionValidationReport {
  valid: boolean;
  project_id: string;
  issue_count: number;
  issues: ProductionValidationIssue[];
  passed_quality_checks: number;
  failed_quality_checks: number;
  pending_quality_checks: number;
}

const ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/;
const HASH = /^[a-f0-9]{64}$/i;
const STUDIO_VALUES: readonly string[] = [
  "film", "video", "image", "music", "animation", "app", "game",
];

function add(
  issues: ProductionValidationIssue[],
  code: string,
  path: string,
  message: string,
  severity: "error" | "warning" = "error",
): void {
  issues.push({ code, path, message, severity });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates IDs and dependency graph; returns every task participating in a cycle. */
function findCyclicTasks(tasks: readonly ProductionTask[]): Set<string> {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const cyclic = new Set<string>();
  const stack: string[] = [];

  const visit = (id: string): void => {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      const start = stack.lastIndexOf(id);
      for (const member of stack.slice(Math.max(0, start))) cyclic.add(member);
      cyclic.add(id);
      return;
    }
    visiting.add(id);
    stack.push(id);
    const task = byId.get(id);
    for (const dependency of task?.depends_on ?? []) {
      if (byId.has(dependency)) visit(dependency);
    }
    stack.pop();
    visiting.delete(id);
    visited.add(id);
  };

  for (const task of tasks) visit(task.id);
  return cyclic;
}

/**
 * Pure validation for project manifests before scheduling/rendering.
 * Bounds are intentionally conservative for a mobile-first, zero-cost runtime.
 */
export function validateProductionProject(value: unknown): ProductionValidationReport {
  const issues: ProductionValidationIssue[] = [];
  if (!isRecord(value)) {
    return {
      valid: false, project_id: "", issue_count: 1,
      issues: [{ code: "PROJECT_NOT_OBJECT", path: "$", message: "Project must be an object.", severity: "error" }],
      passed_quality_checks: 0, failed_quality_checks: 0, pending_quality_checks: 0,
    };
  }

  const project = value as unknown as ProductionProject;
  const projectId = typeof project.id === "string" ? project.id : "";
  if (project.schema_version !== "1.0") add(issues, "SCHEMA_VERSION_UNSUPPORTED", "schema_version", "schema_version must be 1.0.");
  if (!ID.test(projectId)) add(issues, "PROJECT_ID_INVALID", "id", "Project id must be 1–80 safe identifier characters.");
  if (typeof project.title !== "string" || !project.title.trim() || project.title.length > 160) {
    add(issues, "TITLE_INVALID", "title", "Title must contain 1–160 characters.");
  }
  if (!STUDIO_VALUES.includes(project.studio)) add(issues, "STUDIO_INVALID", "studio", "Unknown production studio.");
  for (const field of ["created_at", "updated_at"] as const) {
    if (typeof project[field] !== "string" || !Number.isFinite(Date.parse(project[field]))) {
      add(issues, "TIMESTAMP_INVALID", field, "Timestamp must be a valid ISO-compatible date.");
    }
  }
  if (!Number.isInteger(project.duration_ms) || project.duration_ms <= 0 || project.duration_ms > 86_400_000) {
    add(issues, "DURATION_INVALID", "duration_ms", "Duration must be 1 ms to 24 hours.");
  }
  if (!Number.isFinite(project.frame_rate) || project.frame_rate < 1 || project.frame_rate > 120) {
    add(issues, "FRAME_RATE_INVALID", "frame_rate", "Frame rate must be between 1 and 120.");
  }
  if (!Number.isInteger(project.width) || !Number.isInteger(project.height)
      || project.width < 1 || project.height < 1 || project.width > 7680 || project.height > 4320) {
    add(issues, "DIMENSIONS_INVALID", "width/height", "Dimensions must be positive integers up to 7680×4320.");
  }

  const scenes = Array.isArray(project.scenes) ? project.scenes : [];
  const shots = Array.isArray(project.shots) ? project.shots : [];
  const assets = Array.isArray(project.assets) ? project.assets : [];
  const tasks = Array.isArray(project.tasks) ? project.tasks : [];
  const checks = Array.isArray(project.quality_checks) ? project.quality_checks : [];
  if (!Array.isArray(project.scenes)) add(issues, "SCENES_INVALID", "scenes", "scenes must be an array.");
  if (!Array.isArray(project.shots)) add(issues, "SHOTS_INVALID", "shots", "shots must be an array.");
  if (!Array.isArray(project.assets)) add(issues, "ASSETS_INVALID", "assets", "assets must be an array.");
  if (!Array.isArray(project.tasks)) add(issues, "TASKS_INVALID", "tasks", "tasks must be an array.");
  if (scenes.length > 500 || shots.length > 5000 || assets.length > 2000 || tasks.length > 2000) {
    add(issues, "PROJECT_LIMIT_EXCEEDED", "$", "Project exceeds bounded scene, shot, asset, or task limits.");
  }

  const uniqueIds = (items: readonly { id: string }[], path: string): Set<string> => {
    const ids = new Set<string>();
    items.forEach((item, index) => {
      if (!item || typeof item.id !== "string" || !ID.test(item.id)) {
        add(issues, "ID_INVALID", `${path}[${index}].id`, "ID is missing or invalid.");
      } else if (ids.has(item.id)) {
        add(issues, "ID_DUPLICATE", `${path}[${index}].id`, "IDs must be unique within their collection.");
      } else ids.add(item.id);
    });
    return ids;
  };

  const sceneIds = uniqueIds(scenes, "scenes");
  const shotIds = uniqueIds(shots, "shots");
  const assetIds = uniqueIds(assets, "assets");
  uniqueIds(tasks, "tasks");

  scenes.forEach((scene, index) => {
    if (!Number.isInteger(scene.order) || scene.order < 0) add(issues, "SCENE_ORDER_INVALID", `scenes[${index}].order`, "Scene order must be a non-negative integer.");
    for (const shotId of scene.shot_ids ?? []) {
      if (!shotIds.has(shotId)) add(issues, "SCENE_SHOT_MISSING", `scenes[${index}].shot_ids`, `Unknown shot reference: ${shotId}.`);
    }
  });

  const sortedShots = [...shots].sort((a, b) => a.start_ms - b.start_ms);
  shots.forEach((shot, index) => {
    if (!sceneIds.has(shot.scene_id)) add(issues, "SHOT_SCENE_MISSING", `shots[${index}].scene_id`, "Shot references an unknown scene.");
    if (!Number.isInteger(shot.start_ms) || shot.start_ms < 0
        || !Number.isInteger(shot.duration_ms) || shot.duration_ms <= 0
        || shot.start_ms + shot.duration_ms > project.duration_ms) {
      add(issues, "SHOT_TIMING_INVALID", `shots[${index}]`, "Shot timing must be positive and fit inside the project duration.");
    }
    for (const assetId of shot.asset_ids ?? []) {
      if (!assetIds.has(assetId)) add(issues, "SHOT_ASSET_MISSING", `shots[${index}].asset_ids`, `Unknown asset reference: ${assetId}.`);
    }
    for (const assetId of shot.audio_cue_ids ?? []) {
      if (!assetIds.has(assetId)) add(issues, "SHOT_AUDIO_MISSING", `shots[${index}].audio_cue_ids`, `Unknown audio asset reference: ${assetId}.`);
    }
  });
  for (let index = 1; index < sortedShots.length; index += 1) {
    const previous = sortedShots[index - 1]!;
    const current = sortedShots[index]!;
    if (current.start_ms < previous.start_ms + previous.duration_ms) {
      add(issues, "SHOT_OVERLAP", `shots[${index}]`, "Shots overlap; explicitly model parallel layers before allowing overlap.", "warning");
    }
  }

  assets.forEach((asset, index) => {
    if (asset.sha256 && !HASH.test(asset.sha256)) add(issues, "ASSET_HASH_INVALID", `assets[${index}].sha256`, "SHA-256 must be 64 hexadecimal characters.");
    if (typeof asset.uri !== "string" || !asset.uri.trim() || asset.uri.length > 2048) add(issues, "ASSET_URI_INVALID", `assets[${index}].uri`, "Asset URI must contain 1–2048 characters.");
    if ((asset.kind === "identity_reference" || asset.kind === "voice_reference" || asset.kind === "motion_reference")
        && asset.consent !== "granted") {
      add(issues, "REFERENCE_CONSENT_REQUIRED", `assets[${index}].consent`, "Identity, voice and motion references require explicit consent before use.");
    }
  });

  const taskIds = new Set(tasks.map((task) => task.id));
  tasks.forEach((task, index) => {
    if (!task.idempotency_key || task.idempotency_key.length > 160) add(issues, "IDEMPOTENCY_KEY_INVALID", `tasks[${index}].idempotency_key`, "Task requires a bounded idempotency key.");
    if (!Number.isInteger(task.attempt) || task.attempt < 0 || !Number.isInteger(task.max_attempts)
        || task.max_attempts < 1 || task.max_attempts > 5 || task.attempt > task.max_attempts) {
      add(issues, "TASK_RETRY_BOUNDS_INVALID", `tasks[${index}]`, "Task attempts must be bounded to 1–5.");
    }
    for (const dependency of task.depends_on ?? []) {
      if (!taskIds.has(dependency)) add(issues, "TASK_DEPENDENCY_MISSING", `tasks[${index}].depends_on`, `Unknown task dependency: ${dependency}.`);
      if (dependency === task.id) add(issues, "TASK_SELF_DEPENDENCY", `tasks[${index}].depends_on`, "Task cannot depend on itself.");
    }
  });
  for (const id of findCyclicTasks(tasks)) add(issues, "TASK_DEPENDENCY_CYCLE", `tasks.${id}`, "Task dependency graph contains a cycle.");

  const passed = checks.filter((check) => check.status === "passed").length;
  const failed = checks.filter((check) => check.status === "failed").length;
  const pending = checks.filter((check) => check.status === "not_run" || check.status === "warning").length;
  if (failed > 0) add(issues, "QUALITY_CHECKS_FAILED", "quality_checks", `${failed} quality check(s) failed.`);
  if (pending > 0) add(issues, "QUALITY_CHECKS_PENDING", "quality_checks", `${pending} quality check(s) remain pending or warning.`, "warning");

  return {
    valid: !issues.some((issue) => issue.severity === "error"),
    project_id: projectId,
    issue_count: issues.length,
    issues,
    passed_quality_checks: passed,
    failed_quality_checks: failed,
    pending_quality_checks: pending,
  };
}
