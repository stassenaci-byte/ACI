import { sha256Hex } from "../security/crypto.js";
import { extractTargetFilesOverlap, sanitizeSecretText } from "../ai/improvement-safety.js";

export type CapabilityStatus =
  | "planned"
  | "implemented"
  | "tested"
  | "verified_operational"
  | "blocked";

export type ProposalCategory =
  | "bug"
  | "security"
  | "performance"
  | "reliability"
  | "ux"
  | "architecture"
  | "integration"
  | "dependency"
  | "missing_capability"
  | "simplification"
  | "testing"
  | "documentation";

export type ProposalSeverity = "low" | "medium" | "high" | "critical";
export type ProposalStatus =
  | "discovered"
  | "planned"
  | "awaiting_approval"
  | "approved"
  | "in_progress"
  | "testing"
  | "repairing"
  | "pr_opened"
  | "verified"
  | "rejected"
  | "failed"
  | "blocked";

export type MissionStatus =
  | "active"
  | "paused"
  | "completed"
  | "failed"
  | "awaiting_approval"
  | "cancelled";
export type TaskType = "analyze" | "plan" | "generate_code" | "submit_pr" | "verify" | "repair" | "learn";
export type TaskStatus =
  | "queued"
  | "running"
  | "paused"
  | "awaiting_approval"
  | "retry_scheduled"
  | "completed"
  | "failed_exhausted"
  | "cancelled";

export type LearningRecordType =
  | "success"
  | "failure"
  | "rejection"
  | "lesson"
  | "benchmark"
  | "root_cause";

export type AuditActor = "owner" | "engine" | "github" | "scheduler";
export type AuditSeverity = "info" | "warning" | "error" | "critical";

export interface ProposalDto {
  id: string;
  mission_id: string | null;
  fingerprint: string;
  title: string;
  category: ProposalCategory;
  severity: ProposalSeverity;
  problem_description: string;
  evidence: unknown[];
  proposed_solution: string;
  expected_benefits: string;
  risk_level: ProposalSeverity;
  risk_assessment: string;
  dependencies: string[];
  effort_estimate: string;
  acceptance_criteria: string;
  verification_method: string;
  priority_score: number;
  impact_score: number;
  target_files: string[];
  status: ProposalStatus;
  requires_owner_approval: boolean;
  plan: Record<string, unknown> | null;
  source_ref: string | null;
  occurrence_count: number;
  created_at: number;
  updated_at: number;
}

export interface MissionDto {
  id: string;
  title: string;
  objective: string;
  status: MissionStatus;
  priority: number;
  concurrency_limit: number;
  max_retries: number;
  max_runtime_ms: number;
  schedule_cron: string | null;
  next_run_at: number | null;
  last_run_at: number | null;
  active_task_count: number;
  summary: string | null;
  created_at: number;
  updated_at: number;
}

export interface TaskDto {
  id: string;
  mission_id: string;
  proposal_id: string;
  task_type: TaskType;
  status: TaskStatus;
  priority: number;
  depends_on: string[];
  target_files: string[];
  branch_name: string | null;
  pr_number: number | null;
  pr_url: string | null;
  attempt_count: number;
  max_attempts: number;
  lease_owner: string | null;
  locked_until: number | null;
  checkpoint: Record<string, unknown> | null;
  next_retry_at: number | null;
  last_error: string | null;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
}

export interface CapabilityDto {
  id: string;
  capability_key: string;
  domain: string;
  name: string;
  status: CapabilityStatus;
  evidence: Record<string, unknown>;
  notes: string | null;
  last_verified_at: number | null;
  updated_at: number;
}

export interface MetricsSnapshotDto {
  computed_at: number;
  capabilities_planned: number;
  capabilities_implemented: number;
  capabilities_tested: number;
  capabilities_verified: number;
  capabilities_blocked: number;
  defects_detected: number;
  defects_fixed: number;
  test_success_rate: number;
  improvement_success_rate: number;
  regression_rate: number;
  avg_detect_to_repair_ms: number;
  api_reliability_rate: number;
  backlog_count: number;
  autonomous_completion_rate: number;
  implementation_coverage_pct: number;
  verified_operational_pct: number;
  resource_usage: Record<string, unknown>;
  notes: string | null;
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function clampScore(value: number, min = 0, max = 100): number {
  if (!Number.isFinite(value)) return 50;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function mapProposal(row: Record<string, unknown>): ProposalDto {
  return {
    id: String(row.id),
    mission_id: row.mission_id ? String(row.mission_id) : null,
    fingerprint: String(row.fingerprint),
    title: String(row.title),
    category: String(row.category) as ProposalCategory,
    severity: String(row.severity) as ProposalSeverity,
    problem_description: String(row.problem_description),
    evidence: safeParseJson<unknown[]>(row.evidence_json as string, []),
    proposed_solution: String(row.proposed_solution),
    expected_benefits: String(row.expected_benefits),
    risk_level: String(row.risk_level) as ProposalSeverity,
    risk_assessment: String(row.risk_assessment),
    dependencies: safeParseJson<string[]>(row.dependencies_json as string, []),
    effort_estimate: String(row.effort_estimate),
    acceptance_criteria: String(row.acceptance_criteria),
    verification_method: String(row.verification_method),
    priority_score: Number(row.priority_score ?? 50),
    impact_score: Number(row.impact_score ?? 50),
    target_files: safeParseJson<string[]>(row.target_files_json as string, []),
    status: String(row.status) as ProposalStatus,
    requires_owner_approval: Number(row.requires_owner_approval) === 1,
    plan: safeParseJson<Record<string, unknown> | null>(row.plan_json as string | null, null),
    source_ref: row.source_ref ? String(row.source_ref) : null,
    occurrence_count: Number(row.occurrence_count ?? 1),
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
  };
}

function mapMission(row: Record<string, unknown>): MissionDto {
  return {
    id: String(row.id),
    title: String(row.title),
    objective: String(row.objective),
    status: String(row.status) as MissionStatus,
    priority: Number(row.priority ?? 50),
    concurrency_limit: Number(row.concurrency_limit ?? 1),
    max_retries: Number(row.max_retries ?? 2),
    max_runtime_ms: Number(row.max_runtime_ms ?? 120_000),
    schedule_cron: row.schedule_cron ? String(row.schedule_cron) : null,
    next_run_at: row.next_run_at !== null && row.next_run_at !== undefined ? Number(row.next_run_at) : null,
    last_run_at: row.last_run_at !== null && row.last_run_at !== undefined ? Number(row.last_run_at) : null,
    active_task_count: Number(row.active_task_count ?? 0),
    summary: row.summary ? String(row.summary) : null,
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
  };
}

function mapTask(row: Record<string, unknown>): TaskDto {
  return {
    id: String(row.id),
    mission_id: String(row.mission_id),
    proposal_id: String(row.proposal_id),
    task_type: String(row.task_type) as TaskType,
    status: String(row.status) as TaskStatus,
    priority: Number(row.priority ?? 50),
    depends_on: safeParseJson<string[]>(row.depends_on_json as string, []),
    target_files: safeParseJson<string[]>(row.target_files_json as string, []),
    branch_name: row.branch_name ? String(row.branch_name) : null,
    pr_number: row.pr_number !== null && row.pr_number !== undefined ? Number(row.pr_number) : null,
    pr_url: row.pr_url ? String(row.pr_url) : null,
    attempt_count: Number(row.attempt_count ?? 0),
    max_attempts: Number(row.max_attempts ?? 3),
    lease_owner: row.lease_owner ? String(row.lease_owner) : null,
    locked_until: row.locked_until !== null && row.locked_until !== undefined ? Number(row.locked_until) : null,
    checkpoint: safeParseJson<Record<string, unknown> | null>(row.checkpoint_json as string | null, null),
    next_retry_at: row.next_retry_at !== null && row.next_retry_at !== undefined ? Number(row.next_retry_at) : null,
    last_error: row.last_error ? String(row.last_error) : null,
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
    completed_at: row.completed_at !== null && row.completed_at !== undefined ? Number(row.completed_at) : null,
  };
}

export async function appendAuditEvent(
  db: D1Database,
  params: {
    ownerId: string;
    eventType: string;
    actor: AuditActor;
    entityType: string;
    entityId?: string | null;
    severity?: AuditSeverity;
    summary: string;
    metadata?: Record<string, unknown>;
    extraSecrets?: string[];
    now?: number;
  }
): Promise<{ id: string; eventHash: string; prevEventHash: string }> {
  const now = params.now ?? Date.now();
  const id = crypto.randomUUID();
  const severity = params.severity ?? "info";
  const safeSummary = sanitizeSecretText(params.summary.trim().slice(0, 500), params.extraSecrets);
  const metadataJson = sanitizeSecretText(
    JSON.stringify(params.metadata ?? {}),
    params.extraSecrets
  );

  const prevRow = await db
    .prepare(
      `SELECT event_hash FROM improvement_audit_events
       WHERE owner_id = ?
       ORDER BY created_at DESC, rowid DESC
       LIMIT 1`
    )
    .bind(params.ownerId)
    .first<{ event_hash: string }>();

  const prevEventHash = prevRow?.event_hash ?? "GENESIS";
  const eventHash = await sha256Hex(
    `${prevEventHash}|${id}|${params.ownerId}|${params.eventType}|${params.actor}|${params.entityType}|${params.entityId ?? ""}|${severity}|${safeSummary}|${metadataJson}|${now}`
  );

  await db
    .prepare(
      `INSERT INTO improvement_audit_events (
         id, owner_id, event_type, actor, entity_type, entity_id, severity, summary,
         metadata_json, prev_event_hash, event_hash, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      params.ownerId,
      params.eventType,
      params.actor,
      params.entityType,
      params.entityId ?? null,
      severity,
      safeSummary,
      metadataJson,
      prevEventHash,
      eventHash,
      now
    )
    .run();

  return { id, eventHash, prevEventHash };
}

export async function verifyAuditChainIntegrity(
  db: D1Database,
  ownerId: string
): Promise<{ valid: boolean; eventCount: number; brokenAtEventId: string | null }> {
  const res = await db
    .prepare(
      `SELECT * FROM improvement_audit_events
       WHERE owner_id = ?
       ORDER BY created_at ASC, rowid ASC`
    )
    .bind(ownerId)
    .all<Record<string, unknown>>();

  let expectedPrev = "GENESIS";
  for (const row of res.results) {
    const id = String(row.id);
    const prev = String(row.prev_event_hash);
    if (prev !== expectedPrev) {
      return { valid: false, eventCount: res.results.length, brokenAtEventId: id };
    }
    const recomputed = await sha256Hex(
      `${prev}|${id}|${String(row.owner_id)}|${String(row.event_type)}|${String(row.actor)}|${String(row.entity_type)}|${row.entity_id ? String(row.entity_id) : ""}|${String(row.severity)}|${String(row.summary)}|${String(row.metadata_json)}|${Number(row.created_at)}`
    );
    if (recomputed !== String(row.event_hash)) {
      return { valid: false, eventCount: res.results.length, brokenAtEventId: id };
    }
    expectedPrev = recomputed;
  }
  return { valid: true, eventCount: res.results.length, brokenAtEventId: null };
}

export async function listAuditEvents(
  db: D1Database,
  ownerId: string,
  limit = 60
): Promise<Array<Record<string, unknown>>> {
  const bounded = Math.min(200, Math.max(1, Math.floor(limit)));
  const res = await db
    .prepare(
      `SELECT id, event_type, actor, entity_type, entity_id, severity, summary, metadata_json,
              prev_event_hash, event_hash, created_at
       FROM improvement_audit_events
       WHERE owner_id = ?
       ORDER BY created_at DESC, rowid DESC
       LIMIT ?`
    )
    .bind(ownerId, bounded)
    .all<Record<string, unknown>>();

  return res.results.map((r) => ({
    id: r.id,
    event_type: r.event_type,
    actor: r.actor,
    entity_type: r.entity_type,
    entity_id: r.entity_id,
    severity: r.severity,
    summary: r.summary,
    metadata: safeParseJson(r.metadata_json as string, {}),
    prev_event_hash: r.prev_event_hash,
    event_hash: r.event_hash,
    created_at: r.created_at,
  }));
}

export async function saveRepoSnapshot(
  db: D1Database,
  params: {
    ownerId: string;
    repoName: string;
    branchName: string;
    commitSha: string | null;
    fileCount: number;
    inventory: Record<string, unknown>;
    capabilities: Array<{ key: string; domain: string; name: string; status: CapabilityStatus; evidence: Record<string, unknown>; notes?: string }>;
    healthSummary: Record<string, unknown>;
    sourceMode: "github" | "snapshot" | "local_manifest";
    now?: number;
  }
): Promise<string> {
  const now = params.now ?? Date.now();
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO improvement_repo_snapshots (
         id, owner_id, repo_name, branch_name, commit_sha, file_count,
         inventory_json, capabilities_json, health_summary_json, source_mode, analyzed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      params.ownerId,
      params.repoName,
      params.branchName,
      params.commitSha,
      params.fileCount,
      JSON.stringify(params.inventory),
      JSON.stringify(params.capabilities),
      JSON.stringify(params.healthSummary),
      params.sourceMode,
      now
    )
    .run();

  for (const cap of params.capabilities) {
    await upsertCapability(db, {
      ownerId: params.ownerId,
      capabilityKey: cap.key,
      domain: cap.domain,
      name: cap.name,
      status: cap.status,
      evidence: cap.evidence,
      notes: cap.notes ?? null,
      now,
    });
  }
  return id;
}

export async function upsertCapability(
  db: D1Database,
  params: {
    ownerId: string;
    capabilityKey: string;
    domain: string;
    name: string;
    status: CapabilityStatus;
    evidence: Record<string, unknown>;
    notes?: string | null;
    now?: number;
  }
): Promise<void> {
  const now = params.now ?? Date.now();
  const verifiedAt = params.status === "verified_operational" ? now : null;
  await db
    .prepare(
      `INSERT INTO improvement_capabilities (
         id, owner_id, capability_key, domain, name, status, evidence_json, notes, last_verified_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, capability_key) DO UPDATE SET
         domain = excluded.domain,
         name = excluded.name,
         status = excluded.status,
         evidence_json = excluded.evidence_json,
         notes = COALESCE(excluded.notes, improvement_capabilities.notes),
         last_verified_at = COALESCE(excluded.last_verified_at, improvement_capabilities.last_verified_at),
         updated_at = excluded.updated_at`
    )
    .bind(
      crypto.randomUUID(),
      params.ownerId,
      params.capabilityKey.slice(0, 120),
      params.domain.slice(0, 80),
      params.name.slice(0, 160),
      params.status,
      JSON.stringify(params.evidence),
      params.notes ? params.notes.slice(0, 600) : null,
      verifiedAt,
      now
    )
    .run();
}

export async function listCapabilities(
  db: D1Database,
  ownerId: string
): Promise<CapabilityDto[]> {
  const res = await db
    .prepare(
      `SELECT * FROM improvement_capabilities
       WHERE owner_id = ?
       ORDER BY domain ASC, name ASC`
    )
    .bind(ownerId)
    .all<Record<string, unknown>>();

  return res.results.map((r) => ({
    id: String(r.id),
    capability_key: String(r.capability_key),
    domain: String(r.domain),
    name: String(r.name),
    status: String(r.status) as CapabilityStatus,
    evidence: safeParseJson<Record<string, unknown>>(r.evidence_json as string, {}),
    notes: r.notes ? String(r.notes) : null,
    last_verified_at: r.last_verified_at !== null && r.last_verified_at !== undefined ? Number(r.last_verified_at) : null,
    updated_at: Number(r.updated_at),
  }));
}

export async function computeProposalFingerprint(params: {
  category: string;
  title: string;
  targetFiles: string[];
}): Promise<string> {
  const normalizedFiles = [...params.targetFiles].map((f) => f.trim().toLowerCase()).sort().join("|");
  const normalizedTitle = params.title.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ");
  return (await sha256Hex(`${params.category}|${normalizedTitle}|${normalizedFiles}`)).slice(0, 32);
}

export async function upsertProposalDeduplicated(
  db: D1Database,
  params: {
    ownerId: string;
    missionId?: string | null;
    fingerprint?: string;
    title: string;
    category: ProposalCategory;
    severity: ProposalSeverity;
    problemDescription: string;
    evidence?: unknown[];
    proposedSolution: string;
    expectedBenefits: string;
    riskLevel: ProposalSeverity;
    riskAssessment: string;
    dependencies?: string[];
    effortEstimate: string;
    acceptanceCriteria: string;
    verificationMethod: string;
    priorityScore: number;
    impactScore: number;
    targetFiles?: string[];
    requiresOwnerApproval?: boolean;
    sourceRef?: string | null;
    now?: number;
  }
): Promise<{ proposal: ProposalDto; deduplicated: boolean }> {
  const now = params.now ?? Date.now();
  const targetFiles = params.targetFiles ?? [];
  const fingerprint =
    params.fingerprint?.trim() ||
    (await computeProposalFingerprint({
      category: params.category,
      title: params.title,
      targetFiles,
    }));

  const existing = await db
    .prepare(
      `SELECT * FROM improvement_proposals
       WHERE owner_id = ? AND fingerprint = ?
       LIMIT 1`
    )
    .bind(params.ownerId, fingerprint)
    .first<Record<string, unknown>>();

  if (existing) {
    const existingStatus = String(existing.status ?? "discovered");
    const newCount = Number(existing.occurrence_count ?? 1) + 1;
    // Respect prior rejections and completed/verified work: do not inflate priority or reopen rejected proposals.
    const existingPriority = Number(existing.priority_score ?? params.priorityScore);
    const shouldKeepPriority =
      existingStatus === "rejected" || existingStatus === "verified" || existingStatus === "blocked";
    const adjustedPriority = shouldKeepPriority
      ? existingPriority
      : Math.min(99, Math.max(existingPriority, params.priorityScore) + (newCount >= 3 ? 2 : 0));
    await db
      .prepare(
        `UPDATE improvement_proposals
         SET occurrence_count = ?, priority_score = ?, updated_at = ?, evidence_json = ?
         WHERE id = ? AND owner_id = ?`
      )
      .bind(
        newCount,
        adjustedPriority,
        now,
        JSON.stringify(params.evidence ?? safeParseJson(existing.evidence_json as string, [])),
        String(existing.id),
        params.ownerId
      )
      .run();

    const updated = await getProposalById(db, params.ownerId, String(existing.id));
    return { proposal: updated!, deduplicated: true };
  }

  // Factor historical verified outcomes and rejections into initial priority score (bounded 0..100).
  let learningAdjustedPriority = params.priorityScore;
  try {
    const histRes = await db
      .prepare(
        `SELECT record_type, confidence, title, summary
         FROM improvement_learning_records
         WHERE owner_id = ?
         ORDER BY created_at DESC
         LIMIT 30`
      )
      .bind(params.ownerId)
      .all<{ record_type: string; confidence: number; title: string; summary: string }>();
    const titleLower = params.title.toLowerCase();
    for (const h of histRes.results) {
      const conf = Number(h.confidence ?? 0.5);
      if (conf < 0.7) continue; // Ignore low-confidence / unverified guesses
      const hay = `${h.title} ${h.summary}`.toLowerCase();
      const targetMatch = targetFiles.some((tf) => {
        const name = tf.split("/").pop()?.toLowerCase() ?? "";
        return name.length >= 6 && hay.includes(name);
      });
      if (!targetMatch && !hay.includes(params.category.toLowerCase()) && !hay.includes(titleLower.slice(0, 18))) {
        continue;
      }
      if (h.record_type === "rejection") {
        learningAdjustedPriority -= 12;
      } else if (h.record_type === "root_cause" || h.record_type === "failure") {
        learningAdjustedPriority += 4;
      }
    }
  } catch {
    // Non-fatal if learning table unavailable
  }
  const finalPriority = clampScore(learningAdjustedPriority);

  const id = crypto.randomUUID();
  const requiresApproval = params.requiresOwnerApproval ?? true;

  await db
    .prepare(
      `INSERT INTO improvement_proposals (
         id, owner_id, mission_id, fingerprint, title, category, severity,
         problem_description, evidence_json, proposed_solution, expected_benefits,
         risk_level, risk_assessment, dependencies_json, effort_estimate,
         acceptance_criteria, verification_method, priority_score, impact_score,
         target_files_json, status, requires_owner_approval, source_ref,
         occurrence_count, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    )
    .bind(
      id,
      params.ownerId,
      params.missionId ?? null,
      fingerprint,
      params.title.trim().slice(0, 180),
      params.category,
      params.severity,
      params.problemDescription.trim().slice(0, 2000),
      JSON.stringify(params.evidence ?? []),
      params.proposedSolution.trim().slice(0, 2000),
      params.expectedBenefits.trim().slice(0, 1000),
      params.riskLevel,
      params.riskAssessment.trim().slice(0, 1000),
      JSON.stringify(params.dependencies ?? []),
      params.effortEstimate.trim().slice(0, 80),
      params.acceptanceCriteria.trim().slice(0, 1000),
      params.verificationMethod.trim().slice(0, 600),
      clampScore(finalPriority),
      clampScore(params.impactScore),
      JSON.stringify(targetFiles.slice(0, 25)),
      "discovered",
      requiresApproval ? 1 : 0,
      params.sourceRef ? params.sourceRef.slice(0, 200) : null,
      now,
      now
    )
    .run();

  const created = await getProposalById(db, params.ownerId, id);
  return { proposal: created!, deduplicated: false };
}

export async function getProposalById(
  db: D1Database,
  ownerId: string,
  proposalId: string
): Promise<ProposalDto | null> {
  const row = await db
    .prepare(`SELECT * FROM improvement_proposals WHERE owner_id = ? AND id = ? LIMIT 1`)
    .bind(ownerId, proposalId)
    .first<Record<string, unknown>>();
  return row ? mapProposal(row) : null;
}

export async function listProposals(
  db: D1Database,
  ownerId: string,
  filters?: { status?: string; category?: string; risk?: string; limit?: number }
): Promise<ProposalDto[]> {
  const clauses = ["owner_id = ?"];
  const binds: unknown[] = [ownerId];
  if (filters?.status) {
    clauses.push("status = ?");
    binds.push(filters.status);
  }
  if (filters?.category) {
    clauses.push("category = ?");
    binds.push(filters.category);
  }
  if (filters?.risk) {
    clauses.push("risk_level = ?");
    binds.push(filters.risk);
  }
  const limit = Math.min(100, Math.max(1, filters?.limit ?? 50));
  binds.push(limit);

  const res = await db
    .prepare(
      `SELECT * FROM improvement_proposals
       WHERE ${clauses.join(" AND ")}
       ORDER BY priority_score DESC, impact_score DESC, updated_at DESC
       LIMIT ?`
    )
    .bind(...binds)
    .all<Record<string, unknown>>();

  return res.results.map(mapProposal);
}

export async function updateProposalStatusAndPlan(
  db: D1Database,
  params: {
    ownerId: string;
    proposalId: string;
    status?: ProposalStatus;
    plan?: Record<string, unknown>;
    now?: number;
  }
): Promise<ProposalDto | null> {
  const now = params.now ?? Date.now();
  const sets = ["updated_at = ?"];
  const binds: unknown[] = [now];
  if (params.status) {
    sets.push("status = ?");
    binds.push(params.status);
  }
  if (params.plan) {
    sets.push("plan_json = ?");
    binds.push(JSON.stringify(params.plan));
  }
  binds.push(params.ownerId, params.proposalId);

  await db
    .prepare(
      `UPDATE improvement_proposals SET ${sets.join(", ")} WHERE owner_id = ? AND id = ?`
    )
    .bind(...binds)
    .run();

  return getProposalById(db, params.ownerId, params.proposalId);
}

export async function createMission(
  db: D1Database,
  params: {
    ownerId: string;
    title: string;
    objective: string;
    priority?: number;
    concurrencyLimit?: number;
    maxRetries?: number;
    maxRuntimeMs?: number;
    scheduleCron?: string | null;
    now?: number;
  }
): Promise<MissionDto> {
  const now = params.now ?? Date.now();
  const id = crypto.randomUUID();
  const row: Record<string, unknown> = {
    id,
    owner_id: params.ownerId,
    title: params.title.trim().slice(0, 160),
    objective: params.objective.trim().slice(0, 1200),
    status: "active",
    priority: clampScore(params.priority ?? 60),
    concurrency_limit: Math.min(5, Math.max(1, params.concurrencyLimit ?? 1)),
    max_retries: Math.min(5, Math.max(0, params.maxRetries ?? 2)),
    max_runtime_ms: Math.min(600_000, Math.max(5_000, params.maxRuntimeMs ?? 120_000)),
    schedule_cron: params.scheduleCron ?? null,
    next_run_at: now,
    last_run_at: null,
    active_task_count: 0,
    summary: null,
    created_at: now,
    updated_at: now,
  };

  await db
    .prepare(
      `INSERT INTO improvement_missions (
         id, owner_id, title, objective, status, priority, concurrency_limit,
         max_retries, max_runtime_ms, schedule_cron, next_run_at, last_run_at,
         active_task_count, summary, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`
    )
    .bind(
      row.id,
      row.owner_id,
      row.title,
      row.objective,
      row.status,
      row.priority,
      row.concurrency_limit,
      row.max_retries,
      row.max_runtime_ms,
      row.schedule_cron,
      row.next_run_at,
      row.last_run_at,
      row.created_at,
      row.updated_at
    )
    .run();

  return mapMission(row);
}

export async function listMissions(db: D1Database, ownerId: string): Promise<MissionDto[]> {
  const res = await db
    .prepare(
      `SELECT * FROM improvement_missions
       WHERE owner_id = ?
       ORDER BY priority DESC, updated_at DESC`
    )
    .bind(ownerId)
    .all<Record<string, unknown>>();
  return res.results.map(mapMission);
}

export async function getMissionById(
  db: D1Database,
  ownerId: string,
  missionId: string
): Promise<MissionDto | null> {
  const row = await db
    .prepare(`SELECT * FROM improvement_missions WHERE owner_id = ? AND id = ? LIMIT 1`)
    .bind(ownerId, missionId)
    .first<Record<string, unknown>>();
  return row ? mapMission(row) : null;
}

export async function setMissionStatus(
  db: D1Database,
  ownerId: string,
  missionId: string,
  status: MissionStatus,
  summary?: string | null,
  now = Date.now()
): Promise<MissionDto | null> {
  await db
    .prepare(
      `UPDATE improvement_missions
       SET status = ?, summary = COALESCE(?, summary), updated_at = ?
       WHERE owner_id = ? AND id = ?`
    )
    .bind(status, summary ?? null, now, ownerId, missionId)
    .run();
  return getMissionById(db, ownerId, missionId);
}

/**
 * Fair scheduler selector across active missions:
 * prioritizes missions that have never run, then orders by least-recently-run
 * (with priority tie-breaking so high-priority work wins ties without starving others).
 */
export async function pickNextFairActiveMission(
  db: D1Database,
  ownerId: string,
  now = Date.now()
): Promise<MissionDto | null> {
  const res = await db
    .prepare(
      `SELECT * FROM improvement_missions
       WHERE owner_id = ? AND status = 'active'
         AND (next_run_at IS NULL OR next_run_at <= ?)
       ORDER BY COALESCE(last_run_at, 0) ASC, priority DESC, created_at ASC
       LIMIT 10`
    )
    .bind(ownerId, now)
    .all<Record<string, unknown>>();
  for (const row of res.results) {
    const mission = mapMission(row);
    const taskCountRow = await db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM improvement_tasks
         WHERE owner_id = ? AND mission_id = ? AND status IN ('queued', 'retry_scheduled', 'running')`
      )
      .bind(ownerId, mission.id)
      .first<{ cnt: number }>();
    if (Number(taskCountRow?.cnt ?? 0) > 0) {
      return mission;
    }
  }
  return res.results.length > 0 ? mapMission(res.results[0]!) : null;
}

/**
 * Transitions an active mission to 'completed' (or 'failed' if tasks exhausted
 * and zero succeeded) when no queued, running, retry_scheduled, or awaiting_approval
 * tasks remain.
 */
export async function completeMissionIfDone(
  db: D1Database,
  ownerId: string,
  missionId: string,
  now = Date.now()
): Promise<MissionDto | null> {
  const mission = await getMissionById(db, ownerId, missionId);
  if (!mission || mission.status !== "active") return mission;

  const tasks = await listTasksForMission(db, ownerId, missionId);
  if (tasks.length === 0) return mission;

  const stillOpen = tasks.some(
    (t) =>
      t.status === "queued" ||
      t.status === "running" ||
      t.status === "retry_scheduled" ||
      t.status === "awaiting_approval"
  );
  if (stillOpen) return mission;

  const completedCount = tasks.filter((t) => t.status === "completed").length;
  const failedCount = tasks.filter((t) => t.status === "failed_exhausted").length;
  const cancelledCount = tasks.filter((t) => t.status === "cancelled").length;

  let nextStatus: MissionStatus = "completed";
  let summary = `Completed ${completedCount} task(s)${failedCount > 0 ? `, ${failedCount} failed` : ""}${cancelledCount > 0 ? `, ${cancelledCount} cancelled` : ""}.`;
  if (completedCount === 0 && failedCount > 0) {
    nextStatus = "failed";
    summary = `Mission failed: ${failedCount} task(s) exhausted retries.`;
  } else if (completedCount === 0 && cancelledCount > 0) {
    nextStatus = "cancelled";
    summary = `Mission cancelled (${cancelledCount} task(s) cancelled).`;
  }

  return setMissionStatus(db, ownerId, missionId, nextStatus, summary, now);
}

/**
 * Returns all target files currently leased by 'running' tasks across all missions
 * for this owner, preventing cross-mission parallel edits on overlapping files.
 */
export async function getRunningTargetFilesAcrossMissions(
  db: D1Database,
  ownerId: string
): Promise<string[]> {
  const res = await db
    .prepare(
      `SELECT target_files_json FROM improvement_tasks
       WHERE owner_id = ? AND status = 'running'`
    )
    .bind(ownerId)
    .all<{ target_files_json: string }>();
  const files: string[] = [];
  for (const row of res.results) {
    files.push(...safeParseJson<string[]>(row.target_files_json, []));
  }
  return files;
}

/**
 * Looks up the original base-branch commit SHA recorded when a proposal patch
 * was first generated or submitted (ignoring isolated repair branch commits).
 */
export async function getLatestBaseCommitShaForProposal(
  db: D1Database,
  ownerId: string,
  proposalId: string
): Promise<string | null> {
  try {
    const row = await db
      .prepare(
        `SELECT base_commit_sha FROM improvement_code_patches
         WHERE owner_id = ? AND proposal_id = ? AND base_commit_sha IS NOT NULL
         ORDER BY created_at ASC
         LIMIT 1`
      )
      .bind(ownerId, proposalId)
      .first<{ base_commit_sha: string | null }>();
    return row?.base_commit_sha ?? null;
  } catch {
    return null;
  }
}

export async function decrementMissionActiveCount(
  db: D1Database,
  ownerId: string,
  missionId: string,
  now = Date.now()
): Promise<void> {
  await db
    .prepare(
      `UPDATE improvement_missions
       SET active_task_count = MAX(0, active_task_count - 1), updated_at = ?
       WHERE id = ? AND owner_id = ?`
    )
    .bind(now, missionId, ownerId)
    .run();
}

export async function cancelMission(
  db: D1Database,
  ownerId: string,
  missionId: string,
  reason = "Cancelled by owner.",
  now = Date.now()
): Promise<{ mission: MissionDto | null; cancelledTasks: number }> {
  const existing = await getMissionById(db, ownerId, missionId);
  if (!existing) return { mission: null, cancelledTasks: 0 };

  const taskRes = await db
    .prepare(
      `UPDATE improvement_tasks
       SET status = 'cancelled', lease_owner = NULL, locked_until = NULL,
           next_retry_at = NULL, last_error = ?, updated_at = ?
       WHERE owner_id = ? AND mission_id = ?
         AND status IN ('queued', 'retry_scheduled', 'awaiting_approval', 'running')`
    )
    .bind(sanitizeSecretText(reason.slice(0, 500)), now, ownerId, missionId)
    .run();

  await db
    .prepare(
      `UPDATE improvement_missions
       SET status = 'cancelled', active_task_count = 0, summary = ?, updated_at = ?
       WHERE owner_id = ? AND id = ?`
    )
    .bind(sanitizeSecretText(reason.slice(0, 500)), now, ownerId, missionId)
    .run();

  return {
    mission: await getMissionById(db, ownerId, missionId),
    cancelledTasks: Number(taskRes.meta?.changes ?? 0),
  };
}

export async function enqueueImprovementTask(
  db: D1Database,
  params: {
    ownerId: string;
    missionId: string;
    proposalId: string;
    taskType: TaskType;
    priority: number;
    targetFiles: string[];
    dependsOn?: string[];
    maxAttempts?: number;
    dedupeActive?: boolean;
    now?: number;
  }
): Promise<TaskDto> {
  const now = params.now ?? Date.now();
  const id = crypto.randomUUID();
  const maxAttempts = Math.min(6, Math.max(1, params.maxAttempts ?? 3));

  // Idempotent stage enqueue: a retried worker must not create duplicate active stages.
  // INSERT..SELECT..WHERE NOT EXISTS is a single atomic D1 statement.
  await db
    .prepare(
      `INSERT INTO improvement_tasks (
         id, owner_id, mission_id, proposal_id, task_type, status, priority,
         depends_on_json, target_files_json, attempt_count, max_attempts,
         created_at, updated_at
       )
       SELECT ?, ?, ?, ?, ?, 'queued', ?, ?, ?, 0, ?, ?, ?
       WHERE ? = 0 OR NOT EXISTS (
         SELECT 1 FROM improvement_tasks
         WHERE owner_id = ? AND mission_id = ? AND proposal_id = ? AND task_type = ?
           AND target_files_json = ?
           AND status IN ('queued', 'running', 'retry_scheduled', 'awaiting_approval')
       )`
    )
    .bind(
      id,
      params.ownerId,
      params.missionId,
      params.proposalId,
      params.taskType,
      clampScore(params.priority),
      JSON.stringify(params.dependsOn ?? []),
      JSON.stringify(params.targetFiles),
      maxAttempts,
      now,
      now,
      params.dedupeActive ? 1 : 0,
      params.ownerId,
      params.missionId,
      params.proposalId,
      params.taskType,
      JSON.stringify(params.targetFiles)
    )
    .run();

  const createdById = await db
    .prepare(`SELECT * FROM improvement_tasks WHERE id = ? AND owner_id = ? LIMIT 1`)
    .bind(id, params.ownerId)
    .first<Record<string, unknown>>();
  if (createdById) return mapTask(createdById);

  const existing = await db
    .prepare(
      `SELECT * FROM improvement_tasks
       WHERE owner_id = ? AND mission_id = ? AND proposal_id = ? AND task_type = ?
         AND target_files_json = ?
         AND status IN ('queued', 'running', 'retry_scheduled', 'awaiting_approval')
       ORDER BY created_at ASC, rowid ASC LIMIT 1`
    )
    .bind(params.ownerId, params.missionId, params.proposalId, params.taskType, JSON.stringify(params.targetFiles))
    .first<Record<string, unknown>>();
  if (!existing) throw new Error("Improvement task enqueue did not create or find an active stage.");
  return mapTask(existing);
}

export async function listTasksForMission(
  db: D1Database,
  ownerId: string,
  missionId: string
): Promise<TaskDto[]> {
  const res = await db
    .prepare(
      `SELECT * FROM improvement_tasks
       WHERE owner_id = ? AND mission_id = ?
       ORDER BY priority DESC, created_at ASC, rowid ASC`
    )
    .bind(ownerId, missionId)
    .all<Record<string, unknown>>();
  return res.results.map(mapTask);
}

export function getImprovementTaskRetryDelayMs(attemptCount: number): number {
  const exponent = Math.min(6, Math.max(0, Math.floor(attemptCount) - 1));
  return Math.min(300_000, 5_000 * 2 ** exponent);
}

export async function recoverExpiredTaskLeases(
  db: D1Database,
  ownerId: string,
  now = Date.now()
): Promise<number> {
  const expired = await db
    .prepare(
      `SELECT id, mission_id, proposal_id, task_type, attempt_count, max_attempts, last_error
       FROM improvement_tasks
       WHERE owner_id = ? AND status = 'running' AND locked_until IS NOT NULL AND locked_until < ?`
    )
    .bind(ownerId, now)
    .all<{
      id: string;
      mission_id: string;
      proposal_id: string;
      task_type: string;
      attempt_count: number;
      max_attempts: number;
      last_error: string | null;
    }>();

  let recoveredCount = 0;
  const affectedMissions = new Set<string>();

  for (const task of expired.results) {
    const exhausted = task.attempt_count >= task.max_attempts;
    const failure = sanitizeSecretText(
      task.last_error ?? "Lease expired before completion; recovered from checkpoint."
    );
    const evidence = {
      mission_id: task.mission_id,
      task_id: task.id,
      task_type: task.task_type,
      attempt_count: task.attempt_count,
      max_attempts: task.max_attempts,
      recovered_at: now,
    };
    const updated = await db
      .prepare(
        `UPDATE improvement_tasks
         SET status = ?, lease_owner = NULL, locked_until = NULL,
             next_retry_at = ?, last_error = COALESCE(last_error, ?),
             checkpoint_json = CASE WHEN ? = 1 THEN COALESCE(checkpoint_json, ?) ELSE checkpoint_json END,
             updated_at = ?
         WHERE id = ? AND owner_id = ? AND status = 'running'
           AND locked_until IS NOT NULL AND locked_until < ?`
      )
      .bind(
        exhausted ? "failed_exhausted" : "retry_scheduled",
        exhausted ? null : now + getImprovementTaskRetryDelayMs(task.attempt_count),
        failure,
        exhausted ? 1 : 0,
        JSON.stringify({ stage: "lease_recovery", exhausted: true, recovered_at: now }),
        now,
        task.id,
        ownerId,
        now
      )
      .run();

    // Only the worker that wins the conditional state transition may record recovery.
    if (Number(updated.meta?.changes ?? 0) !== 1) continue;
    recoveredCount += 1;
    affectedMissions.add(task.mission_id);

    if (!exhausted) continue;
    await Promise.allSettled([
      insertLearningRecord(db, {
        ownerId,
        proposalId: task.proposal_id,
        recordType: "failure",
        title: `Task lease exhausted: ${task.task_type}`,
        summary: failure,
        tags: ["self_improvement", task.task_type, "lease_expired", "retry_exhausted"],
        evidence,
        confidence: 0.9,
        now,
      }),
      appendAuditEvent(db, {
        ownerId,
        eventType: "improvement_task_lease_exhausted",
        actor: "scheduler",
        entityType: "improvement_task",
        entityId: task.id,
        severity: "error",
        summary: `Task lease for "${task.task_type}" expired after ${task.attempt_count}/${task.max_attempts} attempts.`,
        metadata: evidence,
        now,
      }),
      setMissionStatus(
        db,
        ownerId,
        task.mission_id,
        "awaiting_approval",
        `Task lease for "${task.task_type}" exhausted its retry limit; owner review required.`,
        now
      ),
    ]);
  }

  for (const missionId of affectedMissions) {
    await db
      .prepare(
        `UPDATE improvement_missions
         SET active_task_count = (
           SELECT COUNT(*) FROM improvement_tasks
           WHERE owner_id = ? AND mission_id = ? AND status = 'running'
         ), updated_at = ?
         WHERE owner_id = ? AND id = ?`
      )
      .bind(ownerId, missionId, now, ownerId, missionId)
      .run();
  }

  return recoveredCount;
}

export async function claimNextRunnableTask(
  db: D1Database,
  params: {
    ownerId: string;
    missionId: string;
    leaseOwner: string;
    leaseDurationMs?: number;
    now?: number;
  }
): Promise<{ task: TaskDto | null; conflictFiles: string[] }> {
  const now = params.now ?? Date.now();
  const leaseDurationMs = params.leaseDurationMs ?? 60_000;

  await recoverExpiredTaskLeases(db, params.ownerId, now);

  const mission = await getMissionById(db, params.ownerId, params.missionId);
  if (!mission || mission.status !== "active") {
    return { task: null, conflictFiles: [] };
  }

  const allTasks = await listTasksForMission(db, params.ownerId, params.missionId);
  const runningTasks = allTasks.filter((t) => t.status === "running");
  if (runningTasks.length >= mission.concurrency_limit) {
    return { task: null, conflictFiles: [] };
  }

  const completedIds = new Set(allTasks.filter((t) => t.status === "completed").map((t) => t.id));
  const candidates = allTasks.filter((t) => {
    if (t.status !== "queued" && t.status !== "retry_scheduled") return false;
    if (t.status === "retry_scheduled" && t.next_retry_at && t.next_retry_at > now) return false;
    if (t.attempt_count >= t.max_attempts) return false;
    return t.depends_on.every((dep) => completedIds.has(dep));
  });

  const runningFiles = await getRunningTargetFilesAcrossMissions(db, params.ownerId);
  let lastConflict: string[] = [];

  for (const candidate of candidates) {
    const overlap = extractTargetFilesOverlap(runningFiles, candidate.target_files);
    if (overlap.length > 0) {
      lastConflict = overlap;
      continue;
    }

    // Reserve a mission concurrency slot and claim the task in one D1 transaction.
    // The exact active-count/running-count equality prevents two workers from oversubscribing.
    const batchResults = await db.batch([
      // Repair a stale active-task counter from interrupted legacy workers before reserving a slot.
      db
        .prepare(
          `UPDATE improvement_missions
           SET active_task_count = (
             SELECT COUNT(*) FROM improvement_tasks
             WHERE owner_id = ? AND mission_id = ? AND status = 'running'
           ), updated_at = ?
           WHERE id = ? AND owner_id = ? AND status = 'active'`
        )
        .bind(params.ownerId, params.missionId, now, params.missionId, params.ownerId),
      db
        .prepare(
          `UPDATE improvement_missions
           SET active_task_count = active_task_count + 1, last_run_at = ?, updated_at = ?
           WHERE id = ? AND owner_id = ? AND status = 'active'
             AND active_task_count = (
               SELECT COUNT(*) FROM improvement_tasks
               WHERE owner_id = ? AND mission_id = ? AND status = 'running'
             )
             AND active_task_count < concurrency_limit`
        )
        .bind(now, now, params.missionId, params.ownerId, params.ownerId, params.missionId),
      db
        .prepare(
          `UPDATE improvement_tasks
           SET status = 'running',
               attempt_count = attempt_count + 1,
               lease_owner = ?,
               locked_until = ?,
               updated_at = ?
           WHERE id = ? AND owner_id = ? AND status IN ('queued', 'retry_scheduled')
             AND NOT EXISTS (
               SELECT 1
               FROM improvement_tasks running
               JOIN json_each(running.target_files_json) running_file
               JOIN json_each(?) candidate_file
               WHERE running.owner_id = ? AND running.status = 'running'
                 AND lower(trim(CAST(running_file.value AS TEXT))) =
                     lower(trim(CAST(candidate_file.value AS TEXT)))
             )
             AND EXISTS (
               SELECT 1 FROM improvement_missions m
               WHERE m.id = ? AND m.owner_id = ? AND m.status = 'active'
                 AND m.active_task_count = (
                   SELECT COUNT(*) + 1 FROM improvement_tasks
                   WHERE owner_id = ? AND mission_id = ? AND status = 'running'
                 )
             )`
        )
        .bind(
          params.leaseOwner,
          now + leaseDurationMs,
          now,
          candidate.id,
          params.ownerId,
          JSON.stringify(candidate.target_files),
          params.ownerId,
          params.missionId,
          params.ownerId,
          params.ownerId,
          params.missionId
        ),
      db
        .prepare(
          `UPDATE improvement_missions
           SET active_task_count = MAX(0, active_task_count - 1), updated_at = ?
           WHERE id = ? AND owner_id = ?
             AND NOT EXISTS (
               SELECT 1 FROM improvement_tasks
               WHERE id = ? AND owner_id = ? AND status = 'running' AND lease_owner = ?
             )
             AND active_task_count > (
               SELECT COUNT(*) FROM improvement_tasks
               WHERE owner_id = ? AND mission_id = ? AND status = 'running'
             )`
        )
        .bind(
          now,
          params.missionId,
          params.ownerId,
          candidate.id,
          params.ownerId,
          params.leaseOwner,
          params.ownerId,
          params.missionId
        ),
    ]);

    if (Number(batchResults[2]?.meta?.changes ?? 0) === 1) {
      const updated = await db
        .prepare(`SELECT * FROM improvement_tasks WHERE id = ? AND owner_id = ? LIMIT 1`)
        .bind(candidate.id, params.ownerId)
        .first<Record<string, unknown>>();
      return { task: updated ? mapTask(updated) : null, conflictFiles: [] };
    }
  }

  return { task: null, conflictFiles: lastConflict };
}

export async function recordCodeChange(
  db: D1Database,
  params: {
    ownerId: string;
    proposalId: string;
    taskId?: string | null;
    branchName: string;
    baseBranch: string;
    commitSha?: string | null;
    prNumber?: number | null;
    prUrl?: string | null;
    diffSummary: string;
    files: Array<{ path: string; action: string; byteSize: number; contentPreview?: string }>;
    safetyStatus: "passed" | "flagged" | "blocked";
    safetyFindings: unknown[];
    provider: string;
    model?: string | null;
    now?: number;
  }
): Promise<string> {
  const id = crypto.randomUUID();
  const now = params.now ?? Date.now();
  await db
    .prepare(
      `INSERT INTO improvement_code_changes (
         id, owner_id, proposal_id, task_id, branch_name, base_branch, commit_sha,
         pr_number, pr_url, diff_summary, files_json, safety_check_status,
         safety_findings_json, generated_by_provider, generated_by_model, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      params.ownerId,
      params.proposalId,
      params.taskId ?? null,
      params.branchName,
      params.baseBranch,
      params.commitSha ?? null,
      params.prNumber ?? null,
      params.prUrl ?? null,
      sanitizeSecretText(params.diffSummary.slice(0, 2000)),
      JSON.stringify(params.files),
      params.safetyStatus,
      JSON.stringify(params.safetyFindings),
      params.provider,
      params.model ?? null,
      now
    )
    .run();
  return id;
}

export async function recordTestRun(
  db: D1Database,
  params: {
    ownerId: string;
    proposalId: string;
    taskId?: string | null;
    codeChangeId?: string | null;
    suiteName: string;
    status: "passed" | "failed" | "blocked" | "error";
    passedCount: number;
    failedCount: number;
    skippedCount?: number;
    durationMs: number;
    rootCauseSummary?: string | null;
    failureOutputExcerpt?: string | null;
    triggeredBy: string;
    now?: number;
  }
): Promise<string> {
  const id = crypto.randomUUID();
  const now = params.now ?? Date.now();
  await db
    .prepare(
      `INSERT INTO improvement_test_runs (
         id, owner_id, proposal_id, task_id, code_change_id, suite_name, status,
         passed_count, failed_count, skipped_count, duration_ms, root_cause_summary,
         failure_output_excerpt, triggered_by, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      params.ownerId,
      params.proposalId,
      params.taskId ?? null,
      params.codeChangeId ?? null,
      params.suiteName.slice(0, 120),
      params.status,
      Math.max(0, params.passedCount),
      Math.max(0, params.failedCount),
      Math.max(0, params.skippedCount ?? 0),
      Math.max(0, params.durationMs),
      params.rootCauseSummary ? sanitizeSecretText(params.rootCauseSummary.slice(0, 1000)) : null,
      params.failureOutputExcerpt ? sanitizeSecretText(params.failureOutputExcerpt.slice(0, 2000)) : null,
      params.triggeredBy.slice(0, 80),
      now
    )
    .run();
  return id;
}

export async function recordRepairAttempt(
  db: D1Database,
  params: {
    ownerId: string;
    proposalId: string;
    taskId?: string | null;
    testRunId?: string | null;
    attemptNumber: number;
    diagnosis: string;
    proposedFix: string;
    codeChangeId?: string | null;
    outcome: "succeeded" | "failed" | "stopped_limit" | "blocked_policy";
    now?: number;
  }
): Promise<string> {
  const id = crypto.randomUUID();
  const now = params.now ?? Date.now();
  await db
    .prepare(
      `INSERT INTO improvement_repair_attempts (
         id, owner_id, proposal_id, task_id, test_run_id, attempt_number,
         diagnosis, proposed_fix, code_change_id, outcome, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      params.ownerId,
      params.proposalId,
      params.taskId ?? null,
      params.testRunId ?? null,
      Math.max(1, params.attemptNumber),
      sanitizeSecretText(params.diagnosis.slice(0, 1500)),
      sanitizeSecretText(params.proposedFix.slice(0, 1500)),
      params.codeChangeId ?? null,
      params.outcome,
      now
    )
    .run();
  return id;
}

export async function recordOwnerApproval(
  db: D1Database,
  params: {
    ownerId: string;
    proposalId: string;
    actionType: string;
    decision: "approved" | "rejected" | "request_changes" | "paused" | "resumed";
    ownerNote?: string | null;
    decidedByOwnerId: string;
    evidenceHash: string;
    now?: number;
  }
): Promise<string> {
  const id = crypto.randomUUID();
  const now = params.now ?? Date.now();
  await db
    .prepare(
      `INSERT INTO improvement_approvals (
         id, owner_id, proposal_id, action_type, decision, owner_note,
         decided_by_owner_id, evidence_hash, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      params.ownerId,
      params.proposalId,
      params.actionType,
      params.decision,
      params.ownerNote ? sanitizeSecretText(params.ownerNote.slice(0, 1000)) : null,
      params.decidedByOwnerId,
      params.evidenceHash,
      now
    )
    .run();
  return id;
}

export type EpistemicStatus =
  | "verified_fact"
  | "hypothesis"
  | "historical"
  | "failed_assumption"
  | "owner_decision";

export function checkProposalDecisionTransition(
  currentStatus: ProposalStatus,
  decision: "approved" | "rejected" | "request_changes"
): { allowed: boolean; reason?: string } {
  if (decision === "approved") {
    if (currentStatus === "blocked") {
      return {
        allowed: false,
        reason: "Cannot approve a safety-blocked proposal until the blocking findings are resolved.",
      };
    }
    if (currentStatus === "verified") {
      return {
        allowed: false,
        reason: "Proposal is already verified; no further approval transition is allowed.",
      };
    }
    if (currentStatus === "rejected") {
      return {
        allowed: false,
        reason: "Rejected proposal must be re-planned before it can be approved.",
      };
    }
    return { allowed: true };
  }
  if (decision === "rejected") {
    if (currentStatus === "verified") {
      return {
        allowed: false,
        reason: "Verified proposal cannot be retroactively rejected via approval transition.",
      };
    }
    return { allowed: true };
  }
  // request_changes
  if (currentStatus === "verified") {
    return {
      allowed: false,
      reason: "Verified proposal cannot move back to planned via request_changes.",
    };
  }
  return { allowed: true };
}

export async function insertLearningRecord(
  db: D1Database,
  params: {
    ownerId: string;
    proposalId?: string | null;
    recordType: LearningRecordType;
    title: string;
    summary: string;
    tags?: string[];
    evidence?: Record<string, unknown>;
    sourceRef?: string | null;
    versionRef?: string | null;
    confidence?: number;
    epistemicStatus?: EpistemicStatus;
    referencedFiles?: string[];
    strategyFingerprint?: string | null;
    strategyOutcome?: "succeeded" | "failed" | "skipped" | null;
    supersedesId?: string | null;
    now?: number;
  }
): Promise<string> {
  const id = crypto.randomUUID();
  const now = params.now ?? Date.now();
  const defaultEpistemic: EpistemicStatus =
    params.epistemicStatus ??
    (params.recordType === "rejection"
      ? "owner_decision"
      : params.recordType === "success" || params.recordType === "benchmark"
      ? "verified_fact"
      : params.recordType === "failure"
      ? "failed_assumption"
      : "hypothesis");

  const mergedEvidence: Record<string, unknown> = {
    ...(params.evidence ?? {}),
    epistemic_status: defaultEpistemic,
    stale: false,
    ...(params.referencedFiles?.length ? { referenced_files: params.referencedFiles } : {}),
    ...(params.strategyFingerprint ? { strategy_fingerprint: params.strategyFingerprint } : {}),
    ...(params.strategyOutcome ? { strategy_outcome: params.strategyOutcome } : {}),
    ...(params.supersedesId ? { supersedes_id: params.supersedesId } : {}),
  };

  const mergedTags = Array.from(
    new Set([...(params.tags ?? []), `epistemic:${defaultEpistemic}`])
  );

  await db
    .prepare(
      `INSERT INTO improvement_learning_records (
         id, owner_id, proposal_id, record_type, title, summary, tags_json,
         evidence_json, source_ref, version_ref, confidence, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      params.ownerId,
      params.proposalId ?? null,
      params.recordType,
      sanitizeSecretText(params.title.slice(0, 180)),
      sanitizeSecretText(params.summary.slice(0, 2000)),
      JSON.stringify(mergedTags),
      JSON.stringify(mergedEvidence),
      params.sourceRef ?? null,
      params.versionRef ?? null,
      Math.min(1, Math.max(0, params.confidence ?? 0.6)),
      now
    )
    .run();
  return id;
}

export async function invalidateStaleMemoriesForFiles(
  db: D1Database,
  ownerId: string,
  modifiedFiles: string[],
  reason: string,
  newVersionRef?: string | null
): Promise<number> {
  const normalizedTargets = new Set(
    modifiedFiles.map((f) => f.trim().toLowerCase()).filter((f) => f.length >= 4)
  );
  if (normalizedTargets.size === 0) return 0;

  const res = await db
    .prepare(
      `SELECT id, title, summary, tags_json, evidence_json, confidence
       FROM improvement_learning_records
       WHERE owner_id = ?
       ORDER BY created_at DESC
       LIMIT 120`
    )
    .bind(ownerId)
    .all<Record<string, unknown>>();

  let invalidated = 0;
  for (const row of res.results) {
    const ev = safeParseJson<Record<string, unknown>>(row.evidence_json as string, {});
    if (ev.stale === true) continue;
    // Never invalidate explicit owner decisions automatically
    if (ev.epistemic_status === "owner_decision") continue;

    const refs = Array.isArray(ev.referenced_files)
      ? ev.referenced_files.map((x) => String(x).toLowerCase())
      : [];
    const text = `${String(row.title ?? "")} ${String(row.summary ?? "")}`.toLowerCase();
    const matchesFile = Array.from(normalizedTargets).some((target) => {
      const base = target.split("/").pop() ?? target;
      return refs.includes(target) || (base.length >= 6 && text.includes(base));
    });
    if (!matchesFile) continue;

    const nextConfidence = Math.min(Number(row.confidence ?? 0.5), 0.3);
    const updatedEv = {
      ...ev,
      stale: true,
      epistemic_status: "historical",
      stale_reason: reason.slice(0, 300),
      stale_at: Date.now(),
      ...(newVersionRef ? { superseded_by_version: newVersionRef } : {}),
    };
    await db
      .prepare(
        `UPDATE improvement_learning_records
         SET evidence_json = ?, confidence = ?
         WHERE owner_id = ? AND id = ?`
      )
      .bind(JSON.stringify(updatedEv), nextConfidence, ownerId, String(row.id))
      .run();
    invalidated++;
  }
  return invalidated;
}

export async function listFailedRepairStrategyFingerprints(
  db: D1Database,
  ownerId: string,
  proposalId?: string
): Promise<string[]> {
  const res = await db
    .prepare(
      proposalId
        ? `SELECT evidence_json FROM improvement_learning_records
           WHERE owner_id = ? AND proposal_id = ? AND record_type IN ('failure', 'root_cause')
           ORDER BY created_at DESC LIMIT 80`
        : `SELECT evidence_json FROM improvement_learning_records
           WHERE owner_id = ? AND record_type IN ('failure', 'root_cause')
           ORDER BY created_at DESC LIMIT 80`
    )
    .bind(...(proposalId ? [ownerId, proposalId] : [ownerId]))
    .all<{ evidence_json: string }>();

  const fps = new Set<string>();
  for (const row of res.results) {
    const ev = safeParseJson<Record<string, unknown>>(row.evidence_json, {});
    if (
      typeof ev.strategy_fingerprint === "string" &&
      ev.strategy_fingerprint.length > 0 &&
      ev.strategy_outcome === "failed"
    ) {
      fps.add(ev.strategy_fingerprint);
    }
  }
  return Array.from(fps);
}

export interface EpistemicMemorySummary {
  total: number;
  verified_facts: number;
  hypotheses: number;
  historical: number;
  failed_assumptions: number;
  owner_decisions: number;
  stale_count: number;
}

export async function summarizeEpistemicMemory(
  db: D1Database,
  ownerId: string
): Promise<EpistemicMemorySummary> {
  const res = await db
    .prepare(
      `SELECT record_type, evidence_json FROM improvement_learning_records
       WHERE owner_id = ? ORDER BY created_at DESC LIMIT 300`
    )
    .bind(ownerId)
    .all<{ record_type: string; evidence_json: string }>();

  const summary: EpistemicMemorySummary = {
    total: res.results.length,
    verified_facts: 0,
    hypotheses: 0,
    historical: 0,
    failed_assumptions: 0,
    owner_decisions: 0,
    stale_count: 0,
  };

  for (const row of res.results) {
    const ev = safeParseJson<Record<string, unknown>>(row.evidence_json, {});
    if (ev.stale === true) summary.stale_count++;
    const status = String(
      ev.epistemic_status ??
        (row.record_type === "rejection"
          ? "owner_decision"
          : row.record_type === "success" || row.record_type === "benchmark"
          ? "verified_fact"
          : row.record_type === "failure"
          ? "failed_assumption"
          : "hypothesis")
    );
    switch (status) {
      case "verified_fact":
        summary.verified_facts++;
        break;
      case "historical":
        summary.historical++;
        break;
      case "failed_assumption":
        summary.failed_assumptions++;
        break;
      case "owner_decision":
        summary.owner_decisions++;
        break;
      default:
        summary.hypotheses++;
        break;
    }
  }
  return summary;
}

export async function searchLearningRecords(
  db: D1Database,
  ownerId: string,
  query = "",
  limit = 40,
  options?: { excludeStale?: boolean }
): Promise<Array<Record<string, unknown>>> {
  const bounded = Math.min(100, Math.max(1, Math.floor(limit)));
  const trimmed = query.trim().toLowerCase();
  const filtered = await db
    .prepare(
      trimmed
        ? `SELECT * FROM improvement_learning_records
           WHERE owner_id = ?
             AND (LOWER(title) LIKE ? OR LOWER(summary) LIKE ? OR LOWER(tags_json) LIKE ?)
           ORDER BY confidence DESC, created_at DESC
           LIMIT ?`
        : `SELECT * FROM improvement_learning_records
           WHERE owner_id = ?
           ORDER BY confidence DESC, created_at DESC
           LIMIT ?`
    )
    .bind(
      ...(trimmed
        ? [ownerId, `%${trimmed}%`, `%${trimmed}%`, `%${trimmed}%`, bounded]
        : [ownerId, bounded])
    )
    .all<Record<string, unknown>>();

  return filtered.results
    .map((r) => {
      const ev = safeParseJson<Record<string, unknown>>(r.evidence_json as string, {});
      const status = String(
        ev.epistemic_status ??
          (r.record_type === "rejection"
            ? "owner_decision"
            : r.record_type === "success" || r.record_type === "benchmark"
            ? "verified_fact"
            : r.record_type === "failure"
            ? "failed_assumption"
            : "hypothesis")
      );
      return {
        id: r.id,
        proposal_id: r.proposal_id,
        record_type: r.record_type,
        title: r.title,
        summary: r.summary,
        tags: safeParseJson<string[]>(r.tags_json as string, []),
        evidence: ev,
        epistemic_status: status,
        stale: ev.stale === true,
        source_ref: r.source_ref,
        version_ref: r.version_ref,
        confidence: Number(r.confidence ?? 0.5),
        created_at: Number(r.created_at),
      };
    })
    .filter((item) => (options?.excludeStale ? !item.stale : true));
}

export interface ProposalDetailDto {
  proposal: ProposalDto;
  code_changes: Array<Record<string, unknown>>;
  code_patches: Array<Record<string, unknown>>;
  test_runs: Array<Record<string, unknown>>;
  repair_attempts: Array<Record<string, unknown>>;
  approvals: Array<Record<string, unknown>>;
  learning_records: Array<Record<string, unknown>>;
}

export async function getProposalDetail(
  db: D1Database,
  ownerId: string,
  proposalId: string
): Promise<ProposalDetailDto | null> {
  const proposal = await getProposalById(db, ownerId, proposalId);
  if (!proposal) return null;

  const [codeChanges, testRuns, repairAttempts, approvals, learning] = await Promise.all([
    db
      .prepare(
        `SELECT * FROM improvement_code_changes
         WHERE owner_id = ? AND proposal_id = ?
         ORDER BY created_at DESC, rowid DESC LIMIT 20`
      )
      .bind(ownerId, proposalId)
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT * FROM improvement_test_runs
         WHERE owner_id = ? AND proposal_id = ?
         ORDER BY created_at DESC, rowid DESC LIMIT 20`
      )
      .bind(ownerId, proposalId)
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT * FROM improvement_repair_attempts
         WHERE owner_id = ? AND proposal_id = ?
         ORDER BY attempt_number DESC, rowid DESC LIMIT 20`
      )
      .bind(ownerId, proposalId)
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT * FROM improvement_approvals
         WHERE owner_id = ? AND proposal_id = ?
         ORDER BY created_at DESC, rowid DESC LIMIT 20`
      )
      .bind(ownerId, proposalId)
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT * FROM improvement_learning_records
         WHERE owner_id = ? AND proposal_id = ?
         ORDER BY created_at DESC, rowid DESC LIMIT 20`
      )
      .bind(ownerId, proposalId)
      .all<Record<string, unknown>>(),
  ]);

  let codePatches: Array<Record<string, unknown>> = [];
  try {
    const patchRes = await db
      .prepare(
        `SELECT id, code_change_id, file_path, from_path, action, base_commit_sha,
                expected_branch_head_sha, content_sha256, byte_size,
                SUBSTR(COALESCE(content, ''), 1, 600) AS content_preview,
                created_at
         FROM improvement_code_patches
         WHERE owner_id = ? AND proposal_id = ?
         ORDER BY created_at DESC, rowid DESC LIMIT 40`
      )
      .bind(ownerId, proposalId)
      .all<Record<string, unknown>>();
    codePatches = patchRes.results.map((p) => ({
      ...p,
      content_preview: sanitizeSecretText(String(p.content_preview ?? "")),
    }));
  } catch {
    try {
      const legacyPatchRes = await db
        .prepare(
          `SELECT id, code_change_id, file_path, from_path, action, base_commit_sha,
                  content_sha256, byte_size, SUBSTR(COALESCE(content, ''), 1, 600) AS content_preview,
                  created_at
           FROM improvement_code_patches
           WHERE owner_id = ? AND proposal_id = ?
           ORDER BY created_at DESC, rowid DESC LIMIT 40`
        )
        .bind(ownerId, proposalId)
        .all<Record<string, unknown>>();
      codePatches = legacyPatchRes.results.map((p) => ({
        ...p,
        expected_branch_head_sha: null,
        content_preview: sanitizeSecretText(String(p.content_preview ?? "")),
      }));
    } catch {
      codePatches = [];
    }
  }

  return {
    proposal,
    code_changes: codeChanges.results.map((r) => ({
      ...r,
      files: safeParseJson(r.files_json as string, []),
      safety_findings: safeParseJson(r.safety_findings_json as string, []),
    })),
    code_patches: codePatches,
    test_runs: testRuns.results,
    repair_attempts: repairAttempts.results,
    approvals: approvals.results,
    learning_records: learning.results.map((r) => ({
      ...r,
      tags: safeParseJson(r.tags_json as string, []),
      evidence: safeParseJson(r.evidence_json as string, {}),
    })),
  };
}

export async function computeAndPersistMetrics(
  db: D1Database,
  ownerId: string,
  options?: { persist?: boolean; notes?: string | null; now?: number }
): Promise<MetricsSnapshotDto> {
  const now = options?.now ?? Date.now();
  const [caps, proposals, tests, repairs, tasks] = await Promise.all([
    db
      .prepare(`SELECT status, COUNT(*) AS cnt FROM improvement_capabilities WHERE owner_id = ? GROUP BY status`)
      .bind(ownerId)
      .all<{ status: string; cnt: number }>(),
    db
      .prepare(`SELECT status, category, created_at, updated_at FROM improvement_proposals WHERE owner_id = ?`)
      .bind(ownerId)
      .all<{ status: string; category: string; created_at: number; updated_at: number }>(),
    db
      .prepare(`SELECT status, duration_ms FROM improvement_test_runs WHERE owner_id = ?`)
      .bind(ownerId)
      .all<{ status: string; duration_ms: number }>(),
    db
      .prepare(`SELECT outcome FROM improvement_repair_attempts WHERE owner_id = ?`)
      .bind(ownerId)
      .all<{ outcome: string }>(),
    db
      .prepare(`SELECT status FROM improvement_tasks WHERE owner_id = ?`)
      .bind(ownerId)
      .all<{ status: string }>(),
  ]);

  const capCounts = { planned: 0, implemented: 0, tested: 0, verified_operational: 0, blocked: 0 };
  for (const row of caps.results) {
    if (row.status in capCounts) {
      capCounts[row.status as keyof typeof capCounts] = Number(row.cnt);
    }
  }
  const totalCaps =
    capCounts.planned +
    capCounts.implemented +
    capCounts.tested +
    capCounts.verified_operational +
    capCounts.blocked;

  const implementedOrHigher =
    capCounts.implemented + capCounts.tested + capCounts.verified_operational;

  const defectsDetected = proposals.results.filter(
    (p) => p.category === "bug" || p.category === "security" || p.category === "reliability"
  ).length;
  const fixedProposals = proposals.results.filter((p) => p.status === "verified");
  const defectsFixed = fixedProposals.filter(
    (p) => p.category === "bug" || p.category === "security" || p.category === "reliability"
  ).length;

  const closedProposals = proposals.results.filter(
    (p) => p.status === "verified" || p.status === "failed" || p.status === "rejected"
  );
  const improvementSuccessRate =
    closedProposals.length > 0 ? round2((fixedProposals.length / closedProposals.length) * 100) : 0;

  const passedTests = tests.results.filter((t) => t.status === "passed").length;
  const failedTests = tests.results.filter((t) => t.status === "failed" || t.status === "error").length;
  const testTotal = tests.results.length;
  const testSuccessRate = testTotal > 0 ? round2((passedTests / testTotal) * 100) : 0;
  const regressionRate = testTotal > 0 ? round2((failedTests / testTotal) * 100) : 0;

  const avgDetectToRepairMs =
    fixedProposals.length > 0
      ? Math.round(
          fixedProposals.reduce((acc, p) => acc + Math.max(0, p.updated_at - p.created_at), 0) /
            fixedProposals.length
        )
      : 0;

  const backlogCount = proposals.results.filter((p) =>
    ["discovered", "planned", "awaiting_approval", "approved", "in_progress", "testing", "repairing", "pr_opened"].includes(
      p.status
    )
  ).length;

  const completedTasks = tasks.results.filter((t) => t.status === "completed").length;
  const terminalTasks = tasks.results.filter((t) =>
    ["completed", "failed_exhausted", "cancelled"].includes(t.status)
  ).length;
  const autonomousCompletionRate =
    terminalTasks > 0 ? round2((completedTasks / terminalTasks) * 100) : 0;

  const snapshot: MetricsSnapshotDto = {
    computed_at: now,
    capabilities_planned: capCounts.planned,
    capabilities_implemented: capCounts.implemented,
    capabilities_tested: capCounts.tested,
    capabilities_verified: capCounts.verified_operational,
    capabilities_blocked: capCounts.blocked,
    defects_detected: defectsDetected,
    defects_fixed: defectsFixed,
    test_success_rate: testSuccessRate,
    improvement_success_rate: improvementSuccessRate,
    regression_rate: regressionRate,
    avg_detect_to_repair_ms: avgDetectToRepairMs,
    api_reliability_rate: testTotal > 0 ? round2(((testTotal - failedTests) / testTotal) * 100) : 0,
    backlog_count: backlogCount,
    autonomous_completion_rate: autonomousCompletionRate,
    implementation_coverage_pct: totalCaps > 0 ? round2((implementedOrHigher / totalCaps) * 100) : 0,
    verified_operational_pct:
      totalCaps > 0 ? round2((capCounts.verified_operational / totalCaps) * 100) : 0,
    resource_usage: {
      total_proposals: proposals.results.length,
      total_test_runs: testTotal,
      total_repair_attempts: repairs.results.length,
      total_tasks: tasks.results.length,
    },
    notes: options?.notes ?? null,
  };

  if (options?.persist !== false) {
    await db
      .prepare(
        `INSERT INTO improvement_metrics_snapshots (
           id, owner_id, computed_at, capabilities_planned, capabilities_implemented,
           capabilities_tested, capabilities_verified, capabilities_blocked,
           defects_detected, defects_fixed, test_success_rate, improvement_success_rate,
           regression_rate, avg_detect_to_repair_ms, api_reliability_rate, backlog_count,
           autonomous_completion_rate, implementation_coverage_pct, verified_operational_pct,
           resource_usage_json, notes
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        crypto.randomUUID(),
        ownerId,
        snapshot.computed_at,
        snapshot.capabilities_planned,
        snapshot.capabilities_implemented,
        snapshot.capabilities_tested,
        snapshot.capabilities_verified,
        snapshot.capabilities_blocked,
        snapshot.defects_detected,
        snapshot.defects_fixed,
        snapshot.test_success_rate,
        snapshot.improvement_success_rate,
        snapshot.regression_rate,
        snapshot.avg_detect_to_repair_ms,
        snapshot.api_reliability_rate,
        snapshot.backlog_count,
        snapshot.autonomous_completion_rate,
        snapshot.implementation_coverage_pct,
        snapshot.verified_operational_pct,
        JSON.stringify(snapshot.resource_usage),
        snapshot.notes
      )
      .run();
  }

  return snapshot;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Acquires a durable per-proposal lease lock to prevent concurrent competing commits
 * or repairs on the same proposal/branch. Fails closed when held by another worker.
 */
export async function acquireProposalLock(
  db: D1Database,
  params: {
    ownerId: string;
    proposalId: string;
    leaseOwner: string;
    operation: string;
    ttlMs?: number;
    now?: number;
  }
): Promise<boolean> {
  const now = params.now ?? Date.now();
  const ttlMs = Math.max(5_000, Math.min(300_000, params.ttlMs ?? 60_000));
  const lockedUntil = now + ttlMs;
  const res = await db
    .prepare(
      `INSERT INTO improvement_proposal_locks (
         owner_id, proposal_id, lease_owner, operation, locked_until, acquired_at
       ) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (owner_id, proposal_id) DO UPDATE SET
         lease_owner = excluded.lease_owner,
         operation = excluded.operation,
         locked_until = excluded.locked_until,
         acquired_at = excluded.acquired_at
       WHERE improvement_proposal_locks.locked_until <= ?
          OR improvement_proposal_locks.lease_owner = excluded.lease_owner`
    )
    .bind(
      params.ownerId,
      params.proposalId,
      params.leaseOwner,
      params.operation.slice(0, 80),
      lockedUntil,
      now,
      now
    )
    .run();
  return Number(res.meta?.changes ?? 0) === 1;
}

export async function releaseProposalLock(
  db: D1Database,
  ownerId: string,
  proposalId: string,
  leaseOwner: string
): Promise<void> {
  try {
    await db
      .prepare(
        `DELETE FROM improvement_proposal_locks
         WHERE owner_id = ? AND proposal_id = ? AND lease_owner = ?`
      )
      .bind(ownerId, proposalId, leaseOwner)
      .run();
  } catch {
    // Best-effort release; lease TTL provides automatic recovery
  }
}

/**
 * Releases paused missions and queues the next stage after an owner explicitly approves
 * a proposal that was paused at an approval gate (without ever bypassing approval).
 */
export async function releaseApprovedProposalTasks(
  db: D1Database,
  ownerId: string,
  proposalId: string,
  now = Date.now()
): Promise<{ releasedMissions: number; queuedTasks: number; reQueuedTasks: number }> {
  // Re-queue any tasks explicitly paused awaiting owner approval
  const pausedRes = await db
    .prepare(
      `SELECT id, mission_id FROM improvement_tasks
       WHERE owner_id = ? AND proposal_id = ? AND status = 'awaiting_approval'`
    )
    .bind(ownerId, proposalId)
    .all<{ id: string; mission_id: string }>();

  let reQueuedTasks = 0;
  const missionIds = new Set<string>();
  for (const row of pausedRes.results) {
    missionIds.add(String(row.mission_id));
    await db
      .prepare(
        `UPDATE improvement_tasks
         SET status = 'queued', lease_owner = NULL, locked_until = NULL,
             next_retry_at = NULL, updated_at = ?
         WHERE id = ? AND owner_id = ? AND status = 'awaiting_approval'`
      )
      .bind(now, String(row.id), ownerId)
      .run();
    reQueuedTasks += 1;
  }

  // Also check missions waiting for approval after a completed 'plan' task
  const awaitingMissions = await db
    .prepare(
      `SELECT DISTINCT m.id, p.priority_score, p.target_files_json, m.max_retries
       FROM improvement_missions m
       JOIN improvement_tasks t ON t.mission_id = m.id AND t.owner_id = m.owner_id
       JOIN improvement_proposals p ON p.id = t.proposal_id AND p.owner_id = m.owner_id
       WHERE m.owner_id = ? AND t.proposal_id = ? AND m.status = 'awaiting_approval'`
    )
    .bind(ownerId, proposalId)
    .all<{ id: string; priority_score: number; target_files_json: string; max_retries: number }>();

  let releasedMissions = 0;
  let queuedTasks = 0;
  for (const m of awaitingMissions.results) {
    missionIds.add(String(m.id));
    // Only enqueue generate_code if no runnable/paused generate_code/submit_pr/verify/repair task exists
    const existingNext = await db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM improvement_tasks
         WHERE owner_id = ? AND mission_id = ? AND proposal_id = ?
           AND task_type IN ('generate_code', 'submit_pr', 'verify', 'repair')
           AND status IN ('queued', 'running', 'retry_scheduled', 'awaiting_approval')`
      )
      .bind(ownerId, String(m.id), proposalId)
      .first<{ cnt: number }>();

    if (Number(existingNext?.cnt ?? 0) === 0 && reQueuedTasks === 0) {
      const targetFiles = safeParseJson<string[]>(m.target_files_json, []);
      await enqueueImprovementTask(db, {
        ownerId,
        missionId: String(m.id),
        proposalId,
        taskType: "generate_code",
        priority: Number(m.priority_score ?? 60),
        targetFiles,
        maxAttempts: Math.max(1, Number(m.max_retries ?? 2) + 1),
        now,
      });
      queuedTasks += 1;
    }
  }

  for (const missionId of missionIds) {
    await db
      .prepare(
        `UPDATE improvement_missions
         SET status = 'active',
             summary = 'Resumed after explicit owner approval.',
             updated_at = ?
         WHERE id = ? AND owner_id = ? AND status = 'awaiting_approval'`
      )
      .bind(now, missionId, ownerId)
      .run();
    releasedMissions += 1;
  }

  return { releasedMissions, queuedTasks, reQueuedTasks };
}

export interface OperationalBenchmarksDto {
  measured_at: number;
  cycle_completion_ms: {
    sample_count: number;
    min: number;
    p50: number;
    p95: number;
    max: number;
    avg: number;
  };
  test_reliability: {
    total_runs: number;
    passed_runs: number;
    failed_runs: number;
    error_runs: number;
    blocked_runs: number;
    pass_rate_pct: number;
    avg_duration_ms: number;
  };
  patch_acceptance: {
    total_code_changes: number;
    passed_safety: number;
    flagged_safety: number;
    blocked_safety: number;
    acceptance_rate_pct: number;
  };
  regression_rate_pct: number;
  recovery: {
    total_repair_attempts: number;
    succeeded: number;
    failed: number;
    stopped_limit: number;
    blocked_policy: number;
    recovery_success_rate_pct: number;
    tasks_recovered_from_lease: number;
  };
  resource_usage: {
    cached_files: number;
    cached_bytes: number;
    total_proposals: number;
    total_approvals: number;
    total_learning_records: number;
  };
  repeated_failure_avoidance: {
    blocked_or_failed_proposals: number;
    failure_learning_records: number;
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

export async function computeOperationalBenchmarks(
  db: D1Database,
  ownerId: string,
  now = Date.now()
): Promise<OperationalBenchmarksDto> {
  const [proposals, tests, changes, repairs, tasks, learning, approvals] = await Promise.all([
    db
      .prepare(`SELECT status, created_at, updated_at FROM improvement_proposals WHERE owner_id = ?`)
      .bind(ownerId)
      .all<{ status: string; created_at: number; updated_at: number }>(),
    db
      .prepare(`SELECT status, duration_ms FROM improvement_test_runs WHERE owner_id = ?`)
      .bind(ownerId)
      .all<{ status: string; duration_ms: number }>(),
    db
      .prepare(`SELECT safety_check_status FROM improvement_code_changes WHERE owner_id = ?`)
      .bind(ownerId)
      .all<{ safety_check_status: string }>(),
    db
      .prepare(`SELECT outcome FROM improvement_repair_attempts WHERE owner_id = ?`)
      .bind(ownerId)
      .all<{ outcome: string }>(),
    db
      .prepare(`SELECT last_error FROM improvement_tasks WHERE owner_id = ?`)
      .bind(ownerId)
      .all<{ last_error: string | null }>(),
    db
      .prepare(`SELECT record_type FROM improvement_learning_records WHERE owner_id = ?`)
      .bind(ownerId)
      .all<{ record_type: string }>(),
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM improvement_approvals WHERE owner_id = ?`)
      .bind(ownerId)
      .first<{ cnt: number }>(),
  ]);

  let cachedFiles = 0;
  let cachedBytes = 0;
  try {
    const cacheRow = await db
      .prepare(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(size_bytes), 0) AS bytes
         FROM improvement_file_cache WHERE owner_id = ?`
      )
      .bind(ownerId)
      .first<{ cnt: number; bytes: number }>();
    cachedFiles = Number(cacheRow?.cnt ?? 0);
    cachedBytes = Number(cacheRow?.bytes ?? 0);
  } catch {
    cachedFiles = 0;
    cachedBytes = 0;
  }

  const cycleTimes = proposals.results
    .filter((p) => p.status === "verified" || p.status === "failed" || p.status === "rejected")
    .map((p) => Math.max(0, Number(p.updated_at) - Number(p.created_at)))
    .sort((a, b) => a - b);

  const cycleAvg =
    cycleTimes.length > 0
      ? Math.round(cycleTimes.reduce((acc, v) => acc + v, 0) / cycleTimes.length)
      : 0;

  const passedRuns = tests.results.filter((t) => t.status === "passed").length;
  const failedRuns = tests.results.filter((t) => t.status === "failed").length;
  const errorRuns = tests.results.filter((t) => t.status === "error").length;
  const blockedRuns = tests.results.filter((t) => t.status === "blocked").length;
  const totalRuns = tests.results.length;
  const avgTestMs =
    totalRuns > 0
      ? Math.round(tests.results.reduce((acc, t) => acc + Math.max(0, Number(t.duration_ms)), 0) / totalRuns)
      : 0;

  const passedSafety = changes.results.filter((c) => c.safety_check_status === "passed").length;
  const flaggedSafety = changes.results.filter((c) => c.safety_check_status === "flagged").length;
  const blockedSafety = changes.results.filter((c) => c.safety_check_status === "blocked").length;
  const totalChanges = changes.results.length;

  const repairSucceeded = repairs.results.filter((r) => r.outcome === "succeeded").length;
  const repairFailed = repairs.results.filter((r) => r.outcome === "failed").length;
  const repairStoppedLimit = repairs.results.filter((r) => r.outcome === "stopped_limit").length;
  const repairBlockedPolicy = repairs.results.filter((r) => r.outcome === "blocked_policy").length;
  const totalRepairs = repairs.results.length;

  const leaseRecovered = tasks.results.filter((t) =>
    String(t.last_error ?? "").includes("Lease expired before completion")
  ).length;

  const blockedOrFailedProposals = proposals.results.filter(
    (p) => p.status === "blocked" || p.status === "failed" || p.status === "rejected"
  ).length;
  const failureLearningRecords = learning.results.filter(
    (l) => l.record_type === "failure" || l.record_type === "rejection" || l.record_type === "root_cause"
  ).length;

  return {
    measured_at: now,
    cycle_completion_ms: {
      sample_count: cycleTimes.length,
      min: cycleTimes[0] ?? 0,
      p50: percentile(cycleTimes, 50),
      p95: percentile(cycleTimes, 95),
      max: cycleTimes[cycleTimes.length - 1] ?? 0,
      avg: cycleAvg,
    },
    test_reliability: {
      total_runs: totalRuns,
      passed_runs: passedRuns,
      failed_runs: failedRuns,
      error_runs: errorRuns,
      blocked_runs: blockedRuns,
      pass_rate_pct: totalRuns > 0 ? round2((passedRuns / totalRuns) * 100) : 0,
      avg_duration_ms: avgTestMs,
    },
    patch_acceptance: {
      total_code_changes: totalChanges,
      passed_safety: passedSafety,
      flagged_safety: flaggedSafety,
      blocked_safety: blockedSafety,
      acceptance_rate_pct: totalChanges > 0 ? round2((passedSafety / totalChanges) * 100) : 0,
    },
    regression_rate_pct:
      totalRuns > 0 ? round2(((failedRuns + errorRuns) / totalRuns) * 100) : 0,
    recovery: {
      total_repair_attempts: totalRepairs,
      succeeded: repairSucceeded,
      failed: repairFailed,
      stopped_limit: repairStoppedLimit,
      blocked_policy: repairBlockedPolicy,
      recovery_success_rate_pct:
        totalRepairs > 0 ? round2((repairSucceeded / totalRepairs) * 100) : 0,
      tasks_recovered_from_lease: leaseRecovered,
    },
    resource_usage: {
      cached_files: cachedFiles,
      cached_bytes: cachedBytes,
      total_proposals: proposals.results.length,
      total_approvals: Number(approvals?.cnt ?? 0),
      total_learning_records: learning.results.length,
    },
    repeated_failure_avoidance: {
      blocked_or_failed_proposals: blockedOrFailedProposals,
      failure_learning_records: failureLearningRecords,
    },
  };
}
