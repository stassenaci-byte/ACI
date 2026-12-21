import { listCapabilities } from "../ai/capabilities.js";
import { buildImprovementPlan } from "../ai/improvement-engine.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";

export async function handleGetImprovementPlan(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  return jsonOk(buildImprovementPlan(listCapabilities()));
}

export async function handleListImprovementProposals(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const status = ctx.url.searchParams.get("status")?.trim();
  if (status && !["proposed", "approved", "rejected", "completed"].includes(status)) {
    return jsonError(400, "INVALID_STATUS", "status must be proposed, approved, rejected, or completed.");
  }
  const rows = await ctx.env.DB.prepare(
    `SELECT id, capability_id, capability_name, priority, score, proposal_json,
            status, created_at, updated_at, decided_at
     FROM aci_improvement_proposals
     WHERE owner_id = ? AND (? IS NULL OR status = ?)
     ORDER BY score DESC, created_at ASC LIMIT 100`
  ).bind(auth.owner.ownerId, status ?? null, status ?? null).all<Record<string, unknown>>();
  return jsonOk({
    proposals: rows.results.map((row) => ({
      ...row,
      proposal: JSON.parse(String(row.proposal_json)),
      proposal_json: undefined,
    })),
    result_count: rows.results.length,
  });
}

export async function handleCreateImprovementProposal(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const parsed = await readJsonBody<Record<string, unknown>>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);
  const capabilityId = typeof parsed.data.capability_id === "string" ? parsed.data.capability_id.trim() : "";
  if (!/^[a-z0-9_]{2,64}$/.test(capabilityId)) {
    return jsonError(400, "INVALID_CAPABILITY_ID", "capability_id must be a valid capability identifier.");
  }
  const plan = buildImprovementPlan(listCapabilities());
  const task = plan.tasks.find((item) => item.capabilityId === capabilityId);
  if (!task) {
    return jsonError(404, "CAPABILITY_NOT_ACTIONABLE", "No open improvement task exists for this capability.");
  }
  const id = crypto.randomUUID();
  const now = Date.now();
  const proposal = {
    ...task,
    executionAllowed: false,
    executionBoundary: "proposal_only_until_separately_implemented_and_authorized",
  };
  try {
    await ctx.env.DB.prepare(
      `INSERT INTO aci_improvement_proposals
       (id, owner_id, capability_id, capability_name, priority, score, proposal_json, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?)`
    ).bind(id, auth.owner.ownerId, capabilityId, task.capabilityName, task.priority, task.score, JSON.stringify(proposal), now, now).run();
  } catch {
    return jsonError(409, "PROPOSAL_EXISTS", "An improvement proposal for this capability already exists.");
  }
  await ctx.env.DB.prepare(
    `INSERT INTO aci_improvement_audit (id, owner_id, proposal_id, event_type, event_json, created_at)
     VALUES (?, ?, ?, 'created', ?, ?)`
  ).bind(crypto.randomUUID(), auth.owner.ownerId, id, JSON.stringify({ capability_id: capabilityId }), now).run();
  return jsonOk({ proposal: { id, capability_id: capabilityId, ...proposal, status: "proposed", created_at: now } }, 201);
}

export async function handleDecideImprovementProposal(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const id = ctx.params.proposalId?.trim() ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return jsonError(400, "INVALID_PROPOSAL_ID", "A valid proposal ID is required.");
  }
  const parsed = await readJsonBody<Record<string, unknown>>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);
  const decision = parsed.data.decision;
  if (decision !== "approve" && decision !== "reject") {
    return jsonError(400, "INVALID_DECISION", "decision must be approve or reject.");
  }
  const status = decision === "approve" ? "approved" : "rejected";
  const now = Date.now();
  const updated = await ctx.env.DB.prepare(
    `UPDATE aci_improvement_proposals SET status = ?, updated_at = ?, decided_at = ?
     WHERE id = ? AND owner_id = ? AND status = 'proposed'
     RETURNING id, capability_id, capability_name, priority, score, proposal_json, status, created_at, updated_at, decided_at`
  ).bind(status, now, now, id, auth.owner.ownerId).first<Record<string, unknown>>();
  if (!updated) {
    return jsonError(404, "PROPOSAL_NOT_FOUND_OR_DECIDED", "Proposal not found, not owned by this account, or already decided.");
  }
  await ctx.env.DB.prepare(
    `INSERT INTO aci_improvement_audit (id, owner_id, proposal_id, event_type, event_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).bind(crypto.randomUUID(), auth.owner.ownerId, id, decision === "approve" ? "approved" : "rejected", JSON.stringify({ status }), now).run();
  return jsonOk({
    proposal: {
      id: updated.id,
      capability_id: updated.capability_id,
      capability_name: updated.capability_name,
      priority: updated.priority,
      score: updated.score,
      proposal: JSON.parse(String(updated.proposal_json)),
      status: updated.status,
      created_at: updated.created_at,
      updated_at: updated.updated_at,
      decided_at: updated.decided_at,
    },
    execution_started: false,
    message: "This records your decision only. No code is executed, merged, or deployed.",
  });
}
