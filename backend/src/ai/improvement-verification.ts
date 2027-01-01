/**
 * Targeted verification planning and CI failure-origin classification
 * for ACI's autonomous self-development engine.
 */
import type { GitHubClient } from "../integrations/github.js";
import { classifyCheckConclusion } from "./improvement-repair.js";

export type FailureOrigin =
  | "introduced_by_change"
  | "pre_existing_on_base"
  | "unknown";

export interface VerificationCheckItem {
  id: string;
  label: string;
  command: string;
  reason: string;
  required: boolean;
}

export interface VerificationPlan {
  affectedLayers: string[];
  checks: VerificationCheckItem[];
  summary: string;
}

const BACKEND_TEST_HINTS: ReadonlyArray<{ pattern: RegExp; testFile: string }> = [
  { pattern: /auth/i, testFile: "backend/test/security_auth.test.ts" },
  { pattern: /improvement|github/i, testFile: "backend/test/self_improvement.test.ts" },
  { pattern: /improvement-repair|improvement-test-guard|improvement-engine|improvement-pipeline|improvement-analyzer/i, testFile: "backend/test/self_improvement_hardening.test.ts" },
  { pattern: /improvement-benchmarks/i, testFile: "backend/test/self_improvement_benchmarks.test.ts" },
  { pattern: /knowledge-freshness/i, testFile: "backend/test/knowledge_freshness.test.ts" },
  { pattern: /memory|knowledge\.ts/i, testFile: "backend/test/memory_retrieval_intelligence.test.ts" },
  { pattern: /chat|gemini/i, testFile: "backend/test/gemini_chat.test.ts" },
  { pattern: /model-router|routed-inference|openai|workers-ai/i, testFile: "backend/test/model_router_and_adapters.test.ts" },
  { pattern: /microworker|mcp/i, testFile: "backend/test/microworker_mcp.test.ts" },
  { pattern: /opportunit/i, testFile: "backend/test/opportunities_intelligence.test.ts" },
  { pattern: /drive/i, testFile: "backend/test/drive_reliability.test.ts" },
  { pattern: /composio/i, testFile: "backend/test/composio_integration.test.ts" },
  { pattern: /task-executor|scheduler-lease/i, testFile: "backend/test/scheduler_lease.test.ts" },
  { pattern: /image-search|image/i, testFile: "backend/test/image_pipeline_repair.test.ts" },
  { pattern: /update/i, testFile: "backend/test/self_update.test.ts" },
  { pattern: /capability-registry|chat-tool-router/i, testFile: "backend/test/capability_and_tool_routing.test.ts" },
];

export function selectVerificationPlan(targetFiles: string[]): VerificationPlan {
  const normalized = Array.from(
    new Set(targetFiles.map((f) => f.trim().replace(/\\/g, "/")).filter(Boolean))
  );
  const layers = new Set<string>();
  const checks: VerificationCheckItem[] = [];
  const seenIds = new Set<string>();

  const pushCheck = (item: VerificationCheckItem) => {
    if (seenIds.has(item.id)) return;
    seenIds.add(item.id);
    checks.push(item);
  };

  const touchesBackendSrc = normalized.some((f) => f.startsWith("backend/src/"));
  const touchesBackendTests = normalized.some((f) => f.startsWith("backend/test/"));
  const touchesMigrations = normalized.some((f) => f.startsWith("backend/migrations/"));
  const touchesAndroid = normalized.some((f) => f.startsWith("app/src/"));
  const touchesWorkflows = normalized.some((f) => f.startsWith(".github/workflows/"));
  const touchesDocs = normalized.some((f) => /\.md$/i.test(f));

  if (touchesBackendSrc || touchesBackendTests) {
    layers.add("backend");
    pushCheck({
      id: "backend_typecheck",
      label: "Backend TypeScript typecheck",
      command: "npm --prefix backend run typecheck",
      reason: "Verifies strict TypeScript types across backend source and tests.",
      required: true,
    });

    const targetedTests = new Set<string>();
    for (const file of normalized) {
      if (file.startsWith("backend/test/") && file.endsWith(".test.ts")) {
        targetedTests.add(file);
        continue;
      }
      for (const hint of BACKEND_TEST_HINTS) {
        if (hint.pattern.test(file)) {
          targetedTests.add(hint.testFile);
        }
      }
    }

    if (targetedTests.size > 0) {
      const sorted = Array.from(targetedTests).sort();
      const compiled = sorted.map((p) =>
        p.replace(/^backend\/test\//, "dist-test/test/").replace(/\.ts$/, ".js")
      );
      pushCheck({
        id: "backend_targeted_tests",
        label: `Targeted backend test suite (${sorted.length} file${sorted.length === 1 ? "" : "s"})`,
        command: `npm --prefix backend run build && node --test ${compiled.join(" ")} # sources: ${sorted.join(", ")}`,
        reason: "Compiles TypeScript tests to dist-test and runs directly affected suites with Node's test runner.",
        required: true,
      });
    }

    pushCheck({
      id: "backend_full_test",
      label: "Full backend regression suite",
      command: "npm --prefix backend test",
      reason: "Ensures no cross-module regressions in routes, safety checks, or D1 helpers.",
      required: true,
    });
  }

  if (touchesBackendSrc || touchesMigrations) {
    if (touchesMigrations) layers.add("database");
    pushCheck({
      id: "backend_env_validate",
      label: "Worker config and migration validation",
      command: "npm --prefix backend run test:env:validate",
      reason: "Validates wrangler configuration, bindings, and migration compatibility.",
      required: true,
    });
    pushCheck({
      id: "backend_dry_run",
      label: "Cloudflare Worker bundle dry-run",
      command: "npm --prefix backend run test:env:dry-run",
      reason: "Confirms the Worker compiles and bundles cleanly without deploying.",
      required: touchesBackendSrc,
    });
  }

  if (touchesAndroid) {
    layers.add("android");
    pushCheck({
      id: "android_unit_tests",
      label: "Android unit and Robolectric tests",
      command: "./gradlew :app:testDebugUnitTest --no-daemon",
      reason: "Verifies Compose UI, controllers, DTO parsing, and Android regression tests.",
      required: true,
    });
    pushCheck({
      id: "android_debug_build",
      label: "Android debug APK compile",
      command: "./gradlew :app:assembleDebug --no-daemon",
      reason: "Verifies Kotlin compilation, resources, and packaging.",
      required: true,
    });
  }

  if (touchesWorkflows) {
    layers.add("ci");
    pushCheck({
      id: "workflow_safety_review",
      label: "GitHub workflow validation",
      command: "npm --prefix backend test",
      reason: "Workflow edits require manual owner review and regression verification.",
      required: true,
    });
  }

  if (touchesDocs && layers.size === 0) {
    layers.add("docs");
    pushCheck({
      id: "docs_link_review",
      label: "Documentation accuracy check",
      command: "Review changed markdown files against actual routes and tests",
      reason: "Documentation-only change; verify claims match implemented code.",
      required: false,
    });
  }

  if (checks.length === 0) {
    layers.add("general");
    pushCheck({
      id: "backend_typecheck",
      label: "Backend TypeScript typecheck",
      command: "npm --prefix backend run typecheck",
      reason: "Baseline sanity check when affected paths are empty or unclassified.",
      required: true,
    });
    pushCheck({
      id: "backend_full_test",
      label: "Full backend regression suite",
      command: "npm --prefix backend test",
      reason: "Baseline regression check.",
      required: true,
    });
  }

  // Always include secret hygiene scan for source/config changes
  if (touchesBackendSrc || touchesAndroid || touchesMigrations || touchesWorkflows) {
    pushCheck({
      id: "secret_scan",
      label: "Secret exposure scan",
      command: "Verify zero tokens/keys/credentials appear in changed files or logs",
      reason: "Prevents credential leakage into git, APKs, or logs.",
      required: true,
    });
  }

  const affectedLayers = Array.from(layers);
  return {
    affectedLayers,
    checks,
    summary: `Selected ${checks.length} verification check(s) for layers [${affectedLayers.join(", ")}].`,
  };
}

export interface FailureOriginClassification {
  origin: FailureOrigin;
  reason: string;
  baseBranch: string;
  baseCommitSha: string | null;
  matchingFailedJobsOnBase: string[];
  changedFilesMentionedInLogs: string[];
}

export async function classifyCiFailureOrigin(params: {
  client: GitHubClient;
  failedJobNames: string[];
  failureLogText: string;
  targetFiles: string[];
  baseBranchRunCheck?: boolean;
}): Promise<FailureOriginClassification> {
  const baseBranch = params.client.baseBranch;
  const changedFilesMentionedInLogs = params.targetFiles.filter((filePath) => {
    const fileName = filePath.split("/").pop() ?? filePath;
    return (
      params.failureLogText.includes(filePath) ||
      (fileName.length >= 6 && params.failureLogText.includes(fileName))
    );
  });

  if (params.baseBranchRunCheck === false) {
    return {
      origin: changedFilesMentionedInLogs.length > 0 ? "introduced_by_change" : "unknown",
      reason:
        changedFilesMentionedInLogs.length > 0
          ? `Failure logs directly reference changed file(s): ${changedFilesMentionedInLogs.join(", ")}.`
          : "Base-branch CI status was not queried and failure logs did not explicitly reference changed files.",
      baseBranch,
      baseCommitSha: null,
      matchingFailedJobsOnBase: [],
      changedFilesMentionedInLogs,
    };
  }

  let baseCommitSha: string | null = null;
  const matchingFailedJobsOnBase: string[] = [];

  try {
    baseCommitSha = await params.client.getBranchHeadSha(baseBranch);
    const baseRuns = await params.client.listWorkflowRunsForRef(baseBranch);
    const latestBaseRun = baseRuns.find((r) => r.headSha === baseCommitSha) ?? baseRuns[0];
    if (!latestBaseRun) {
      return {
        origin: changedFilesMentionedInLogs.length > 0 ? "introduced_by_change" : "unknown",
        reason:
          changedFilesMentionedInLogs.length > 0
            ? `No base-branch workflow runs found on "${baseBranch}", but logs reference changed file(s): ${changedFilesMentionedInLogs.join(", ")}.`
            : `No workflow runs found on base branch "${baseBranch}" to compare against.`,
        baseBranch,
        baseCommitSha,
        matchingFailedJobsOnBase,
        changedFilesMentionedInLogs,
      };
    }

    const baseStatus = classifyCheckConclusion(latestBaseRun.status, latestBaseRun.conclusion);
    if (baseStatus === "passed") {
      return {
        origin: "introduced_by_change",
        reason: `Base branch "${baseBranch}" (${baseCommitSha.slice(0, 7)}) is passing while this change branch failed.`,
        baseBranch,
        baseCommitSha,
        matchingFailedJobsOnBase,
        changedFilesMentionedInLogs,
      };
    }

    if (baseStatus === "failed") {
      try {
        const jobs = await params.client.listJobsForRun(latestBaseRun.id);
        const failedBaseJobNames = new Set(
          jobs
            .filter((j) => classifyCheckConclusion(j.status, j.conclusion) === "failed")
            .map((j) => j.name.toLowerCase())
        );
        for (const name of params.failedJobNames) {
          if (failedBaseJobNames.has(name.toLowerCase())) {
            matchingFailedJobsOnBase.push(name);
          }
        }
      } catch {
        // Fallback to overall base run status below
      }

      if (matchingFailedJobsOnBase.length > 0 && changedFilesMentionedInLogs.length === 0) {
        return {
          origin: "pre_existing_on_base",
          reason: `Base branch "${baseBranch}" (${baseCommitSha.slice(0, 7)}) is also failing in the same job(s): ${matchingFailedJobsOnBase.join(", ")}, and logs do not reference changed files.`,
          baseBranch,
          baseCommitSha,
          matchingFailedJobsOnBase,
          changedFilesMentionedInLogs,
        };
      }
      if (changedFilesMentionedInLogs.length > 0) {
        return {
          origin: "introduced_by_change",
          reason: `Base branch "${baseBranch}" has a failure, but logs explicitly reference changed file(s): ${changedFilesMentionedInLogs.join(", ")}.`,
          baseBranch,
          baseCommitSha,
          matchingFailedJobsOnBase,
          changedFilesMentionedInLogs,
        };
      }
      return {
        origin: "pre_existing_on_base",
        reason: `Base branch "${baseBranch}" (${baseCommitSha.slice(0, 7)}) is currently failing as well.`,
        baseBranch,
        baseCommitSha,
        matchingFailedJobsOnBase,
        changedFilesMentionedInLogs,
      };
    }

    return {
      origin: changedFilesMentionedInLogs.length > 0 ? "introduced_by_change" : "unknown",
      reason: `Base branch "${baseBranch}" latest run status is "${baseStatus}".`,
      baseBranch,
      baseCommitSha,
      matchingFailedJobsOnBase,
      changedFilesMentionedInLogs,
    };
  } catch (err) {
    return {
      origin: changedFilesMentionedInLogs.length > 0 ? "introduced_by_change" : "unknown",
      reason: `Could not compare against base branch "${baseBranch}": ${err instanceof Error ? err.message : "unknown error"}.`,
      baseBranch,
      baseCommitSha,
      matchingFailedJobsOnBase,
      changedFilesMentionedInLogs,
    };
  }
}
