import { getJobById, listExecutionsForJob, listJobsForOwner } from "../db/jobs.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { requireOwnerSession } from "../security/auth.js";

export async function handleListJobs(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const jobs = await listJobsForOwner(ctx.env.DB, auth.owner.ownerId);
  return jsonOk({ jobs });
}

export async function handleGetJobDetail(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const jobId = ctx.params.jobId;
  if (!jobId) {
    return jsonError(400, "INVALID_JOB_ID", "Missing jobId parameter.");
  }

  const job = await getJobById(ctx.env.DB, auth.owner.ownerId, jobId);
  if (!job) {
    return jsonError(404, "JOB_NOT_FOUND", "Background job not found.");
  }

  const executions = await listExecutionsForJob(ctx.env.DB, job.id);
  return jsonOk({ job, executions });
}
