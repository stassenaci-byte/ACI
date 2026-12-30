/**
 * Structured Reasoning, Verification & Decision Intelligence Engine for ACI.
 *
 * Pure, deterministic, zero-cost analytical reasoning toolkit:
 * - Problem decomposition into assumptions, constraints, evidence needs, falsification tests, and plan.
 * - Logical fallacy & cognitive bias scanner (12 concrete linguistic/reasoning patterns).
 * - Exact Bayesian belief updating with Bayes factor, odds, and sensitivity sweep.
 * - Multi-Criteria Decision Matrix (MCDA) with normalized utility and +/-20% weight sensitivity test.
 * - Fermi order-of-magnitude estimator with log-scale bounds and dominant variance driver.
 * - Premortem failure mode analysis & Socratic devil's-advocate challenge prompts.
 *
 * Zero paid APIs, zero eval(), strictly honest about heuristic vs formal mathematical outputs.
 */
import type { CognitiveEngine } from "./cognitive-core.js";

export type ReasoningOperation =
  | "decompose"
  | "fallacies"
  | "bayes"
  | "decision_matrix"
  | "fermi"
  | "premortem";

export interface FallacyDetection {
  id: string;
  name: string;
  severity: "low" | "medium" | "high";
  excerpt: string;
  explanation: string;
  debiasing_prompt: string;
}

export interface BayesUpdateResult {
  prior: number;
  sensitivity_tp: number;
  false_positive_rate: number;
  marginal_likelihood: number;
  posterior: number;
  prior_odds: number;
  posterior_odds: number;
  bayes_factor: number;
  confidence_shift_pct: number;
  interpretation: string;
  sensitivity_sweep: Array<{ assumed_prior: number; posterior: number }>;
}

export interface DecisionOptionInput {
  name: string;
  scores: Record<string, number>;
}

export interface DecisionCriterionInput {
  name: string;
  weight: number;
  higherIsBetter?: boolean;
}

export interface DecisionMatrixResult {
  ranked: Array<{
    rank: number;
    name: string;
    total_utility: number;
    normalized_share_pct: number;
    contributions: Record<string, number>;
  }>;
  winner: string;
  margin_over_runner_up: number;
  sensitivity_flips: Array<{
    criterion: string;
    delta_pct: number;
    new_winner: string;
    original_winner: string;
  }>;
  robust: boolean;
  interpretation: string;
}

export interface FermiFactorInput {
  name: string;
  low: number;
  expected: number;
  high: number;
  unit?: string;
}

export interface FermiEstimateResult {
  low_bound: number;
  expected_value: number;
  high_bound: number;
  geometric_mean: number;
  order_of_magnitude_low: number;
  order_of_magnitude_high: number;
  uncertainty_span_decades: number;
  dominant_uncertainty_driver: string;
  factors: Array<FermiFactorInput & { relative_log_spread: number }>;
}

export interface ProblemDecompositionResult {
  goal: string;
  goal_type: "engineering" | "research" | "strategy" | "troubleshooting" | "general";
  sub_problems: string[];
  explicit_assumptions: string[];
  falsification_tests: string[];
  evidence_requirements: string[];
  socratic_challenges: string[];
  execution_checklist: Array<{ step: number; action: string; verification: string }>;
}

export interface PremortemResult {
  plan_summary: string;
  failure_modes: Array<{
    category: string;
    scenario: string;
    likelihood: "low" | "medium" | "high";
    mitigation: string;
    early_warning_signal: string;
  }>;
  adversarial_questions: string[];
}

interface FallacyRule {
  id: string;
  name: string;
  severity: "low" | "medium" | "high";
  pattern: RegExp;
  explanation: string;
  debiasing_prompt: string;
}

const FALLACY_RULES: ReadonlyArray<FallacyRule> = [
  {
    id: "false_dichotomy",
    name: "False dichotomy",
    severity: "medium",
    pattern: /\b(?:either\b.{3,60}\bor\b.{3,60}\b(?:nothing|fail|die|lose)|only two choices|black and white|with us or against us|no other option)\b/i,
    explanation: "Frames a situation as having only two mutually exclusive options when middle grounds or hybrids may exist.",
    debiasing_prompt: "List at least two hybrid, phased, or entirely alternative options outside this binary.",
  },
  {
    id: "hasty_generalization",
    name: "Hasty generalization",
    severity: "medium",
    pattern: /\b(?:everyone knows|always fails|never works|all \w+ are|nobody uses|proved once and for all|guaranteed to|100% certain)\b/i,
    explanation: "Draws a universal conclusion from limited, anecdotal, or unstated evidence.",
    debiasing_prompt: "What exact sample size, denominator, and counter-examples would narrow this claim?",
  },
  {
    id: "sunk_cost",
    name: "Sunk cost fallacy",
    severity: "high",
    pattern: /\b(?:already spent|too much invested|came this far|can'?t quit now|waste all the work|already put .{1,20} into)\b/i,
    explanation: "Weights past unrecoverable effort instead of future expected value and opportunity cost.",
    debiasing_prompt: "If you started from scratch today with zero prior investment, would you still choose this path?",
  },
  {
    id: "post_hoc",
    name: "Post hoc ergo propter hoc",
    severity: "medium",
    pattern: /\b(?:right after .{1,35} (?:it|they|we) (?:caused|triggered|broke|made)|since we \w+ed.{1,30}must be why|happened after.{1,25}therefore)\b/i,
    explanation: "Assumes that temporal sequence alone proves direct causation.",
    debiasing_prompt: "What confounding variables, seasonal effects, or simultaneous changes could explain both events?",
  },
  {
    id: "appeal_to_authority",
    name: "Unverified appeal to authority",
    severity: "low",
    pattern: /\b(?:experts say|studies show|scientists agree|research proves|gurus recommend|top founders all)\b/i,
    explanation: "Cites generic authority without naming the source, methodology, date, or reproducible evidence.",
    debiasing_prompt: "Which specific study, dataset, or primary source supports this claim, and what are its limitations?",
  },
  {
    id: "survivorship_bias",
    name: "Survivorship bias",
    severity: "high",
    pattern: /\b(?:just copy|dropped out and succeeded|billionaires all|successful companies always|winners always)\b/i,
    explanation: "Studies only visible winners while ignoring the larger denominator of failures using the same behavior.",
    debiasing_prompt: "How many attempts tried the exact same tactic and failed, and what differed between survivors and failures?",
  },
  {
    id: "circular_reasoning",
    name: "Circular reasoning",
    severity: "high",
    pattern: /\b(?:true because it'?s true|works because it works|best because (?:it is|it'?s) the best|trustworthy because .{1,20} reliable)\b/i,
    explanation: "Uses the conclusion itself as the supporting premise.",
    debiasing_prompt: "What independent, externally measurable fact could verify or falsify this premise?",
  },
  {
    id: "slippery_slope",
    name: "Slippery slope",
    severity: "medium",
    pattern: /\b(?:if we allow .{1,40}(?:inevitably|soon|next thing|will destroy|complete collapse)|one small .{1,25} leads directly to)\b/i,
    explanation: "Asserts an extreme chain reaction without estimating the probability of each intermediate step.",
    debiasing_prompt: "Estimate the probability of each step separately; which guardrail breaks the chain?",
  },
  {
    id: "ad_hominem",
    name: "Ad hominem",
    severity: "medium",
    pattern: /\b(?:they'?re just (?:lazy|biased|stupid|jealous|corrupt)|can'?t trust him because|you only say that because)\b/i,
    explanation: "Attacks a speaker's character or motive instead of evaluating the underlying claim or evidence.",
    debiasing_prompt: "Restate the core argument neutrally and test its facts independently of who said it.",
  },
  {
    id: "strawman",
    name: "Potential strawman framing",
    severity: "low",
    pattern: /\b(?:so you'?re saying we should|basically wants to destroy|claims nothing matters)\b/i,
    explanation: "Rewrites an opposing view into an extreme, easier-to-attack caricature.",
    debiasing_prompt: "Steelman the strongest, most reasonable version of the opposing position before responding.",
  },
  {
    id: "confirmation_bias",
    name: "Confirmation bias cue",
    severity: "medium",
    pattern: /\b(?:just as i thought|proves i was right|ignore the haters|only looking for evidence that|obviously supports)\b/i,
    explanation: "Signals selective preference for evidence confirming a prior belief.",
    debiasing_prompt: "What single observation would force you to revise or abandon this hypothesis?",
  },
  {
    id: "cherry_picking",
    name: "Potential cherry-picking",
    severity: "medium",
    pattern: /\b(?:if you exclude the bad|best month ever|on our peak day|ignoring the outage|only counting)\b/i,
    explanation: "Selects a favorable subset of data while excluding relevant counter-cases.",
    debiasing_prompt: "Show the full time series including median, worst quartile, and excluded periods.",
  },
];

export function detectFallaciesAndBiases(text: string): {
  text_length: number;
  detections: FallacyDetection[];
  risk_score: number;
  summary: string;
} {
  const input = text.trim();
  if (!input) {
    throw new Error("text is required for fallacy analysis.");
  }
  const detections: FallacyDetection[] = [];
  for (const rule of FALLACY_RULES) {
    const match = input.match(rule.pattern);
    if (match?.[0]) {
      detections.push({
        id: rule.id,
        name: rule.name,
        severity: rule.severity,
        excerpt: match[0].slice(0, 120),
        explanation: rule.explanation,
        debiasing_prompt: rule.debiasing_prompt,
      });
    }
  }
  const weightMap = { low: 15, medium: 28, high: 42 } as const;
  const riskScore = Math.min(
    100,
    detections.reduce((sum, d) => sum + weightMap[d.severity], 0)
  );
  const summary =
    detections.length === 0
      ? "No common heuristic fallacy patterns detected. Still verify factual claims against primary sources."
      : `Detected ${detections.length} potential reasoning bias/fallacy pattern(s) (risk score ${riskScore}/100).`;
  return {
    text_length: input.length,
    detections,
    risk_score: riskScore,
    summary,
  };
}

function clampProb(p: number, name: string): number {
  if (!Number.isFinite(p) || p <= 0 || p >= 1) {
    throw new Error(`${name} must be strictly between 0 and 1 (received ${p}).`);
  }
  return p;
}

function round(v: number, digits = 6): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

export function computeBayesianUpdate(input: {
  prior: number;
  sensitivity: number;
  falsePositiveRate: number;
}): BayesUpdateResult {
  const prior = clampProb(input.prior, "prior");
  const tp = clampProb(input.sensitivity, "sensitivity");
  const fp = clampProb(input.falsePositiveRate, "falsePositiveRate");

  const calc = (p: number) => {
    const marginal = tp * p + fp * (1 - p);
    return (tp * p) / marginal;
  };

  const marginal = tp * prior + fp * (1 - prior);
  const posterior = (tp * prior) / marginal;
  const priorOdds = prior / (1 - prior);
  const posteriorOdds = posterior / (1 - posterior);
  const bayesFactor = tp / fp;
  const shiftPct = (posterior - prior) * 100;

  const strength =
    bayesFactor >= 10
      ? "strong supporting evidence"
      : bayesFactor >= 3
        ? "moderate supporting evidence"
        : bayesFactor >= 1
          ? "weak supporting evidence"
          : bayesFactor <= 0.1
            ? "strong evidence against"
            : bayesFactor <= 0.33
              ? "moderate evidence against"
              : "weak evidence against";

  const sweepPriors = [0.01, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9];
  return {
    prior: round(prior, 4),
    sensitivity_tp: round(tp, 4),
    false_positive_rate: round(fp, 4),
    marginal_likelihood: round(marginal, 6),
    posterior: round(posterior, 6),
    prior_odds: round(priorOdds, 4),
    posterior_odds: round(posteriorOdds, 4),
    bayes_factor: round(bayesFactor, 4),
    confidence_shift_pct: round(shiftPct, 2),
    interpretation: `Belief shifts from ${(prior * 100).toFixed(1)}% to ${(posterior * 100).toFixed(1)}% (${shiftPct >= 0 ? "+" : ""}${shiftPct.toFixed(1)} pp). Likelihood ratio ${bayesFactor.toFixed(2)} represents ${strength}.`,
    sensitivity_sweep: sweepPriors.map((ap) => ({
      assumed_prior: ap,
      posterior: round(calc(ap), 4),
    })),
  };
}

export function evaluateDecisionMatrix(input: {
  criteria: DecisionCriterionInput[];
  options: DecisionOptionInput[];
}): DecisionMatrixResult {
  const criteria = input.criteria.filter((c) => c.name.trim() && Number.isFinite(c.weight) && c.weight > 0);
  const options = input.options.filter((o) => o.name.trim());
  if (criteria.length < 1) throw new Error("At least 1 criterion with positive weight is required.");
  if (options.length < 2) throw new Error("At least 2 options are required for comparison.");

  const scoreWithWeights = (weightMap: Map<string, number>) => {
    const totalWeight = Array.from(weightMap.values()).reduce((a, b) => a + b, 0);
    const bounds = new Map<string, { min: number; max: number }>();
    for (const c of criteria) {
      const vals = options.map((o) => Number(o.scores[c.name] ?? 0));
      bounds.set(c.name, { min: Math.min(...vals), max: Math.max(...vals) });
    }

    const rows = options.map((o) => {
      let total = 0;
      const contributions: Record<string, number> = {};
      for (const c of criteria) {
        const raw = Number(o.scores[c.name] ?? 0);
        const { min, max } = bounds.get(c.name)!;
        const norm =
          max === min
            ? 0.5
            : c.higherIsBetter === false
              ? (max - raw) / (max - min)
              : (raw - min) / (max - min);
        const w = (weightMap.get(c.name) ?? 0) / totalWeight;
        const contrib = norm * w * 100;
        contributions[c.name] = round(contrib, 2);
        total += contrib;
      }
      return {
        name: o.name.trim(),
        total_utility: round(total, 2),
        contributions,
      };
    });

    rows.sort((a, b) => b.total_utility - a.total_utility);
    return rows;
  };

  const baseWeights = new Map(criteria.map((c) => [c.name, c.weight]));
  const baseRows = scoreWithWeights(baseWeights);
  const sumUtility = baseRows.reduce((s, r) => s + r.total_utility, 0) || 1;
  const winner = baseRows[0]!.name;
  const runnerUp = baseRows[1]!;
  const margin = round(baseRows[0]!.total_utility - runnerUp.total_utility, 2);

  // +/-20% sensitivity check on every criterion weight
  const flips: DecisionMatrixResult["sensitivity_flips"] = [];
  for (const c of criteria) {
    for (const deltaPct of [-20, 20]) {
      const perturbed = new Map(baseWeights);
      perturbed.set(c.name, c.weight * (1 + deltaPct / 100));
      const newTop = scoreWithWeights(perturbed)[0]!.name;
      if (newTop !== winner) {
        flips.push({
          criterion: c.name,
          delta_pct: deltaPct,
          new_winner: newTop,
          original_winner: winner,
        });
      }
    }
  }

  return {
    ranked: baseRows.map((r, idx) => ({
      rank: idx + 1,
      name: r.name,
      total_utility: r.total_utility,
      normalized_share_pct: round((r.total_utility / sumUtility) * 100, 1),
      contributions: r.contributions,
    })),
    winner,
    margin_over_runner_up: margin,
    sensitivity_flips: flips,
    robust: flips.length === 0,
    interpretation:
      flips.length === 0
        ? `${winner} leads ${runnerUp.name} by ${margin} utility points and stays #1 under +/-20% swings across every criterion weight.`
        : `${winner} leads ${runnerUp.name} by ${margin} points, but ${flips.length} weight swing(s) (+/-20%) flip the ranking — inspect criteria sensitivity closely.`,
  };
}

export function estimateFermi(factors: FermiFactorInput[]): FermiEstimateResult {
  if (!Array.isArray(factors) || factors.length === 0) {
    throw new Error("At least 1 positive Fermi factor is required.");
  }
  let low = 1;
  let expected = 1;
  let high = 1;
  let dominantDriver = factors[0]!.name;
  let maxSpread = -1;

  const annotated = factors.map((f) => {
    if (f.low <= 0 || f.expected <= 0 || f.high <= 0 || f.low > f.high) {
      throw new Error(`Invalid bounds for Fermi factor "${f.name}". Require 0 < low <= high and expected > 0.`);
    }
    low *= f.low;
    expected *= f.expected;
    high *= f.high;
    const spread = Math.log10(f.high / f.low);
    if (spread > maxSpread) {
      maxSpread = spread;
      dominantDriver = f.name;
    }
    return { ...f, relative_log_spread: round(spread, 3) };
  });

  const geometricMean = Math.sqrt(low * high);
  const oomLow = Math.floor(Math.log10(low));
  const oomHigh = Math.ceil(Math.log10(high));
  return {
    low_bound: round(low, 4),
    expected_value: round(expected, 4),
    high_bound: round(high, 4),
    geometric_mean: round(geometricMean, 4),
    order_of_magnitude_low: oomLow,
    order_of_magnitude_high: oomHigh,
    uncertainty_span_decades: round(Math.log10(high / low), 2),
    dominant_uncertainty_driver: dominantDriver,
    factors: annotated,
  };
}

export function decomposeProblem(goal: string): ProblemDecompositionResult {
  const clean = goal.trim();
  if (clean.length < 4) throw new Error("goal must be at least 4 characters.");
  const lower = clean.toLowerCase();
  const goalType: ProblemDecompositionResult["goal_type"] =
    /\b(bug|fix|error|crash|fail|debug|slow|broken)\b/.test(lower)
      ? "troubleshooting"
      : /\b(build|code|api|app|android|backend|database|deploy|refactor|architecture)\b/.test(lower)
        ? "engineering"
        : /\b(research|study|compare|analyze|paper|evidence|science|market)\b/.test(lower)
          ? "research"
          : /\b(plan|strategy|launch|revenue|grow|budget|decide|roadmap)\b/.test(lower)
            ? "strategy"
            : "general";

  return {
    goal: clean,
    goal_type: goalType,
    sub_problems: [
      `Define measurable success criteria and hard constraints (cost=$0, scope, deadline) for: ${clean.slice(0, 80)}`,
      "Identify the highest-risk unknown or bottleneck before investing implementation effort",
      "Gather verified primary evidence or reproduce the exact baseline state",
      "Design the smallest testable intervention with explicit rollback/exit criteria",
      "Verify outcomes objectively with automated checks or measurable metrics",
    ],
    explicit_assumptions: [
      "Zero-cost/free-tier constraints apply unless explicitly overridden by the owner.",
      "Existing working functionality must be preserved without silent regressions.",
      "Unverified claims or third-party outputs require cross-checking before high-impact action.",
    ],
    falsification_tests: [
      "What concrete evidence would prove the chosen approach is worse than doing nothing?",
      "Which single edge case (empty input, offline state, auth expiry, quota hit) breaks this first?",
      "Can a smaller 10% pilot test the riskiest assumption within one iteration?",
    ],
    evidence_requirements:
      goalType === "engineering"
        ? ["Reproducible failing test or benchmark", "Typecheck + unit test pass", "Security & secret scan clean"]
        : goalType === "research"
          ? ["At least 2 independent primary/peer-reviewed sources", "Explicit conflict & recency check", "Clear gap disclosure"]
          : ["Baseline metric", "Explicit decision weights", "Post-action review signal"],
    socratic_challenges: [
      "What are we optimizing for that we haven't written down yet?",
      "Who disagrees with this plan, and what is the strongest version of their objection?",
      "Which step is irreversible, and can we convert it into a reversible experiment?",
    ],
    execution_checklist: [
      { step: 1, action: "Baseline & constraints capture", verification: "Written metric + zero-cost check" },
      { step: 2, action: "Isolate riskiest assumption", verification: "Falsification test defined" },
      { step: 3, action: "Implement minimal complete solution", verification: "Diff scoped & reviewed" },
      { step: 4, action: "Verify & monitor edge cases", verification: "Tests passing + rollback path known" },
    ],
  };
}

export function runPremortemAnalysis(plan: string): PremortemResult {
  const clean = plan.trim();
  if (clean.length < 4) throw new Error("plan must be at least 4 characters.");
  return {
    plan_summary: clean.slice(0, 220),
    failure_modes: [
      {
        category: "Scope & Complexity",
        scenario: "Too many moving parts shipped together before verifying the smallest working loop.",
        likelihood: "high",
        mitigation: "Slice into independently testable vertical milestones with automated checks per slice.",
        early_warning_signal: "Multiple files edited without passing a single focused test.",
      },
      {
        category: "External Dependency / Quota",
        scenario: "A free API rate-limits, changes schema, or goes offline under real traffic.",
        likelihood: "medium",
        mitigation: "Use caching, graceful timeouts, offline fallbacks, and multi-source redundancy.",
        early_warning_signal: "Spike in HTTP 429/503 responses or empty payload shapes.",
      },
      {
        category: "Hidden Assumption",
        scenario: "Core assumption about user input, permissions, or environment turns out false in production.",
        likelihood: "high",
        mitigation: "Verify assumptions with explicit boundary checks and fail-closed validation.",
        early_warning_signal: "Works on happy-path fixtures only; unexpected nulls or auth failures appear.",
      },
      {
        category: "Security / Trust Boundary",
        scenario: "Untrusted external content triggers injection, secret leakage, or unintended action.",
        likelihood: "medium",
        mitigation: "Enforce allowlists, input bounds, prompt-injection quarantine, and owner approval gates.",
        early_warning_signal: "Unvalidated URLs, raw dynamic eval, or missing auth checks on new endpoints.",
      },
    ],
    adversarial_questions: [
      "Imagine it is 6 months later and this plan failed completely — what was the single most boring root cause?",
      "Which safeguard are we tempted to skip for speed that would hurt most if tripped?",
      "What observable metric will tell us within 24 hours that we should pause or roll back?",
    ],
  };
}

export function runReasoningOperation(
  operation: ReasoningOperation,
  payload: Record<string, unknown>
): Record<string, unknown> {
  switch (operation) {
    case "fallacies":
      return {
        operation,
        mode: "deterministic_heuristic",
        ...detectFallaciesAndBiases(String(payload.text ?? "")),
      };
    case "bayes":
      return {
        operation,
        mode: "exact_mathematics",
        ...computeBayesianUpdate({
          prior: Number(payload.prior ?? 0.5),
          sensitivity: Number(payload.sensitivity ?? 0.8),
          falsePositiveRate: Number(payload.false_positive_rate ?? payload.falsePositiveRate ?? 0.1),
        }),
      };
    case "decision_matrix":
      return {
        operation,
        mode: "exact_mcda_with_sensitivity",
        ...evaluateDecisionMatrix({
          criteria: Array.isArray(payload.criteria) ? (payload.criteria as DecisionCriterionInput[]) : [],
          options: Array.isArray(payload.options) ? (payload.options as DecisionOptionInput[]) : [],
        }),
      };
    case "fermi":
      return {
        operation,
        mode: "exact_log_bound_estimation",
        ...estimateFermi(Array.isArray(payload.factors) ? (payload.factors as FermiFactorInput[]) : []),
      };
    case "decompose":
      return {
        operation,
        mode: "structured_framework",
        ...decomposeProblem(String(payload.goal ?? payload.text ?? "")),
      };
    case "premortem":
      return {
        operation,
        mode: "structured_risk_framework",
        ...runPremortemAnalysis(String(payload.plan ?? payload.goal ?? payload.text ?? "")),
      };
    default:
      throw new Error(`Unsupported reasoning operation: ${operation}`);
  }
}

export function createReasoningCognitiveEngine(): CognitiveEngine {
  return {
    descriptor: {
      id: "reasoning.structured_analysis",
      version: "1.0.0",
      capabilities: [
        "problem_decomposition",
        "fallacy_bias_detection",
        "bayesian_inference",
        "decision_matrix_sensitivity",
        "fermi_estimation",
        "premortem_analysis",
      ],
      status: "ready",
    },
    async execute(input) {
      const op = String(input.operation ?? "decompose").trim().toLowerCase() as ReasoningOperation;
      return runReasoningOperation(op, input);
    },
  };
}
