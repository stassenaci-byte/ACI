/**
 * Deterministic response-quality self-evaluator for ACI.
 * Never allows ACI to self-mark outputs as "verified" without concrete evidence;
 * detects truncation, incomplete placeholders, uncertainty/refusals, missing grounding
 * evidence, repeated low-quality patterns, and potential secret echoes.
 */

import { upsertProposalDeduplicated } from "../db/improvements.js";
import { sanitizeSecretText } from "./improvement-safety.js";
import { shouldRetrieveLiveKnowledgeForChat } from "./knowledge-freshness.js";

export type EvalVerdict = "strong" | "acceptable" | "needs_review" | "weak";

export interface ResponseEvaluationResult {
  id: string;
  turn_id: string;
  conversation_id: string;
  overall_score: number;
  completeness_score: number;
  evidence_score: number;
  risk_score: number;
  verdict: EvalVerdict;
  flags: string[];
  issues: string[];
  linked_proposal_id: string | null;
  created_at: number;
}

const PLACEHOLDER_RE = /\b(?:TODO|TBD|FIXME|INSERT[_\s](?:HERE|VALUE|TEXT)|PLACEHOLDER)\b|\[insert\s+[^\]]+\]/i;
const UNCERTAINTY_RE =
  /\b(?:i\s+(?:cannot|can't|do\s+not|don't)\s+(?:access|verify|know|confirm|see)|as\s+an\s+ai|unable\s+to\s+verify|not\s+enough\s+information)\b/i;
const SELF_VERIFY_CLAIM_RE =
  /\b(?:100%\s+guaranteed|guaranteed\s+production[-\s]ready|fully\s+tested\s+and\s+verified\s+in\s+production|zero\s+bugs)\b/i;
const SOURCE_ASKED_RE =
  /\b(?:file|document|drive|source|cite|citation|from\s+my|uploaded|pdf|sheet|report)\b/i;
const SECRET_LEAK_RE =
  /\b(?:AIza[0-9A-Za-z_-]{32,}|gh[pousr]_[0-9A-Za-z]{30,}|github_pat_[0-9A-Za-z_]{30,}|sk-[0-9A-Za-z_-]{24,}|AKIA[0-9A-Z]{16})\b/;

export function evaluateResponseQuality(input: {
  prompt: string;
  reply: string;
  finishReason?: string | null;
  sourceCount: number;
  retrievedMemoryCount: number;
  recentWeakCountInConversation?: number;
}): {
  overallScore: number;
  completenessScore: number;
  evidenceScore: number;
  riskScore: number;
  verdict: EvalVerdict;
  flags: string[];
  issues: string[];
} {
  const prompt = input.prompt.trim();
  const reply = input.reply.trim();
  const flags: string[] = [];
  const issues: string[] = [];

  let completenessScore = 90;
  let evidenceScore = input.sourceCount > 0 || input.retrievedMemoryCount > 0 ? 92 : 74;
  let riskScore = 5;

  if (!reply || reply.length < 15) {
    completenessScore -= 65;
    riskScore += 30;
    flags.push("empty_or_too_short");
    issues.push("Reply is empty or unusually short to satisfy the prompt.");
  } else if (prompt.length >= 100 && reply.length < 50) {
    completenessScore -= 30;
    riskScore += 15;
    flags.push("brief_for_complex_prompt");
    issues.push("Detailed prompt received an unusually brief response.");
  }

  if (input.finishReason && input.finishReason.toUpperCase() === "MAX_TOKENS") {
    completenessScore -= 35;
    riskScore += 20;
    flags.push("truncated_output");
    issues.push("Response was cut off by token limit (MAX_TOKENS).");
  }

  if (PLACEHOLDER_RE.test(reply)) {
    completenessScore -= 25;
    riskScore += 20;
    flags.push("unresolved_placeholder");
    issues.push("Response contains unresolved placeholder markers (TODO/TBD/placeholder).");
  }

  if (
    shouldRetrieveLiveKnowledgeForChat(prompt) &&
    input.sourceCount === 0 &&
    input.retrievedMemoryCount === 0
  ) {
    evidenceScore -= 30;
    riskScore += 20;
    flags.push("missing_factual_grounding");
    issues.push(
      "Factual or research-style prompt received no retrieved source or relevant memory; the answer must be framed as general model knowledge, not source-backed research."
    );
  }

  if (SOURCE_ASKED_RE.test(prompt) && input.sourceCount === 0 && input.retrievedMemoryCount === 0) {
    evidenceScore -= 28;
    riskScore += 18;
    flags.push("missing_requested_evidence");
    issues.push("Prompt appears to reference external files or sources, but no grounded source or memory item was attached.");
  }

  if (UNCERTAINTY_RE.test(reply)) {
    evidenceScore -= 12;
    flags.push("acknowledged_uncertainty");
    issues.push("Response explicitly noted missing access or unverifiable details.");
  }

  if (SELF_VERIFY_CLAIM_RE.test(reply) && input.sourceCount === 0) {
    evidenceScore -= 35;
    riskScore += 35;
    flags.push("unbacked_verification_claim");
    issues.push("Response made an absolute production/verification claim without attached test or source evidence.");
  }

  if (SECRET_LEAK_RE.test(reply)) {
    evidenceScore = 0;
    riskScore = 100;
    flags.push("possible_secret_echo");
    issues.push("Response pattern resembles a credential or API token and requires immediate review.");
  }

  if ((input.recentWeakCountInConversation ?? 0) >= 2) {
    riskScore += 15;
    flags.push("repeated_weak_responses");
    issues.push("Multiple weak responses detected in the same conversation; consider reviewing context or prompting.");
  }

  completenessScore = Math.min(100, Math.max(0, Math.round(completenessScore)));
  evidenceScore = Math.min(100, Math.max(0, Math.round(evidenceScore)));
  riskScore = Math.min(100, Math.max(0, Math.round(riskScore)));

  const overallScore = Math.min(
    100,
    Math.max(
      0,
      Math.round(completenessScore * 0.4 + evidenceScore * 0.4 + (100 - riskScore) * 0.2)
    )
  );

  let verdict: EvalVerdict;
  if (flags.includes("possible_secret_echo") || overallScore < 50) {
    verdict = "weak";
  } else if (overallScore < 72 || flags.includes("truncated_output") || flags.includes("unbacked_verification_claim")) {
    verdict = "needs_review";
  } else if (overallScore >= 85 && issues.length === 0) {
    verdict = "strong";
  } else {
    verdict = "acceptable";
  }

  return {
    overallScore,
    completenessScore,
    evidenceScore,
    riskScore,
    verdict,
    flags,
    issues,
  };
}

export async function recordAndLinkResponseEvaluation(
  db: D1Database,
  params: {
    ownerId: string;
    conversationId: string;
    turnId: string;
    prompt: string;
    reply: string;
    finishReason?: string | null;
    sourceCount: number;
    retrievedMemoryCount: number;
    autoCreateProposal?: boolean;
    now?: number;
  }
): Promise<ResponseEvaluationResult> {
  const now = params.now ?? Date.now();

  const recentWeakRow = await db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM chat_response_evaluations
       WHERE owner_id = ? AND conversation_id = ? AND verdict IN ('weak', 'needs_review')`
    )
    .bind(params.ownerId, params.conversationId)
    .first<{ cnt: number }>();
  const recentWeakCount = Number(recentWeakRow?.cnt ?? 0);

  const evalData = evaluateResponseQuality({
    prompt: params.prompt,
    reply: params.reply,
    finishReason: params.finishReason,
    sourceCount: params.sourceCount,
    retrievedMemoryCount: params.retrievedMemoryCount,
    recentWeakCountInConversation: recentWeakCount,
  });

  let linkedProposalId: string | null = null;
  const shouldPropose =
    params.autoCreateProposal !== false &&
    (evalData.verdict === "weak" || evalData.flags.includes("repeated_weak_responses") || evalData.flags.includes("possible_secret_echo"));

  if (shouldPropose) {
    try {
      const primaryFlag = evalData.flags[0] ?? "low_quality_response";
      const safePromptExcerpt = sanitizeSecretText(params.prompt).slice(0, 180);
      const result = await upsertProposalDeduplicated(db, {
        ownerId: params.ownerId,
        fingerprint: `chat-eval:${primaryFlag}`,
        title: `Improve chat quality: ${primaryFlag.replaceAll("_", " ")}`,
        category: evalData.flags.includes("possible_secret_echo") ? "security" : "reliability",
        severity: evalData.flags.includes("possible_secret_echo") ? "critical" : "medium",
        problemDescription: `Automated self-evaluator flagged response quality issue (${primaryFlag}, score ${evalData.overallScore}/100): ${evalData.issues.join(" ")}`,
        evidence: [
          {
            source: "chat_response_evaluator",
            conversation_id: params.conversationId,
            turn_id: params.turnId,
            verdict: evalData.verdict,
            overall_score: evalData.overallScore,
            flags: evalData.flags,
            prompt_excerpt: safePromptExcerpt,
          },
        ],
        proposedSolution:
          "Inspect grounding, output limits, or prompt framing for this recurring failure pattern and add regression test coverage.",
        expectedBenefits: "Higher answer accuracy, completeness, and evidence grounding across sessions.",
        riskLevel: evalData.flags.includes("possible_secret_echo") ? "high" : "low",
        riskAssessment: "Requires owner review and automated tests before any code or prompt change is applied.",
        effortEstimate: "small",
        acceptanceCriteria: "Regression test covers this failure mode and response evaluation score remains >= 80.",
        verificationMethod: "Run backend unit tests and persistent_memory_and_eval benchmark suite.",
        priorityScore: evalData.flags.includes("possible_secret_echo") ? 95 : 65,
        impactScore: evalData.flags.includes("possible_secret_echo") ? 95 : 70,
        targetFiles: ["backend/src/routes/chat.ts", "backend/src/ai/self-evaluator.ts"],
        requiresOwnerApproval: true,
        sourceRef: `turn:${params.turnId}`,
        now,
      });
      linkedProposalId = result.proposal.id;
    } catch {
      // Never break live chat delivery if proposal logging encounters a transient error
      linkedProposalId = null;
    }
  }

  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT OR REPLACE INTO chat_response_evaluations (
         id, owner_id, conversation_id, turn_id, overall_score, completeness_score,
         evidence_score, risk_score, verdict, flags_json, issues_json,
         linked_proposal_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      params.ownerId,
      params.conversationId,
      params.turnId,
      evalData.overallScore,
      evalData.completenessScore,
      evalData.evidenceScore,
      evalData.riskScore,
      evalData.verdict,
      JSON.stringify(evalData.flags),
      JSON.stringify(evalData.issues),
      linkedProposalId,
      now
    )
    .run();

  return {
    id,
    turn_id: params.turnId,
    conversation_id: params.conversationId,
    overall_score: evalData.overallScore,
    completeness_score: evalData.completenessScore,
    evidence_score: evalData.evidenceScore,
    risk_score: evalData.riskScore,
    verdict: evalData.verdict,
    flags: evalData.flags,
    issues: evalData.issues,
    linked_proposal_id: linkedProposalId,
    created_at: now,
  };
}

export async function listEvaluationsForConversation(
  db: D1Database,
  ownerId: string,
  conversationId: string
): Promise<Map<string, ResponseEvaluationResult>> {
  const res = await db
    .prepare(
      `SELECT id, turn_id, conversation_id, overall_score, completeness_score,
              evidence_score, risk_score, verdict, flags_json, issues_json,
              linked_proposal_id, created_at
       FROM chat_response_evaluations
       WHERE owner_id = ? AND conversation_id = ?`
    )
    .bind(ownerId, conversationId)
    .all<{
      id: string;
      turn_id: string;
      conversation_id: string;
      overall_score: number;
      completeness_score: number;
      evidence_score: number;
      risk_score: number;
      verdict: EvalVerdict;
      flags_json: string;
      issues_json: string;
      linked_proposal_id: string | null;
      created_at: number;
    }>();

  const map = new Map<string, ResponseEvaluationResult>();
  for (const row of res.results) {
    let flags: string[] = [];
    let issues: string[] = [];
    try {
      flags = JSON.parse(row.flags_json);
    } catch {
      flags = [];
    }
    try {
      issues = JSON.parse(row.issues_json);
    } catch {
      issues = [];
    }
    map.set(row.turn_id, {
      id: row.id,
      turn_id: row.turn_id,
      conversation_id: row.conversation_id,
      overall_score: Number(row.overall_score),
      completeness_score: Number(row.completeness_score),
      evidence_score: Number(row.evidence_score),
      risk_score: Number(row.risk_score),
      verdict: row.verdict,
      flags: Array.isArray(flags) ? flags : [],
      issues: Array.isArray(issues) ? issues : [],
      linked_proposal_id: row.linked_proposal_id ?? null,
      created_at: Number(row.created_at),
    });
  }
  return map;
}
