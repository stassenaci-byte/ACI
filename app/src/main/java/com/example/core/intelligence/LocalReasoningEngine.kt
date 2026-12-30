package com.example.core.intelligence

import kotlin.math.roundToInt

/**
 * Pure Kotlin on-device structured reasoning, Bayesian updating, fallacy/bias detection,
 * and problem decomposition engine. Works 100% offline with zero cost and zero API keys.
 */
object LocalReasoningEngine {

    data class FallacyHit(
        val name: String,
        val severity: String,
        val excerpt: String,
        val debiasPrompt: String
    )

    private data class Rule(
        val name: String,
        val severity: String,
        val regex: Regex,
        val debiasPrompt: String
    )

    private val fallacyRules = listOf(
        Rule(
            "False dichotomy",
            "medium",
            Regex("""\b(?:either\b.{3,60}\bor\b.{3,60}\b(?:nothing|fail|die|lose)|only two choices|black and white|with us or against us|no other option)\b""", RegexOption.IGNORE_CASE),
            "List at least two hybrid, phased, or alternative options outside this binary."
        ),
        Rule(
            "Hasty generalization",
            "medium",
            Regex("""\b(?:everyone knows|always fails|never works|all \w+ are|nobody uses|proved once and for all|guaranteed to|100% certain)\b""", RegexOption.IGNORE_CASE),
            "What exact sample size and counter-examples would narrow this claim?"
        ),
        Rule(
            "Sunk cost fallacy",
            "high",
            Regex("""\b(?:already spent|too much invested|came this far|can'?t quit now|waste all the work)\b""", RegexOption.IGNORE_CASE),
            "If you started fresh today with zero prior investment, would you pick this path?"
        ),
        Rule(
            "Unverified appeal to authority",
            "low",
            Regex("""\b(?:experts say|studies show|scientists agree|research proves|gurus recommend)\b""", RegexOption.IGNORE_CASE),
            "Which specific primary source, year, and dataset backs this claim?"
        ),
        Rule(
            "Survivorship bias",
            "high",
            Regex("""\b(?:just copy|dropped out and succeeded|billionaires all|successful companies always|winners always)\b""", RegexOption.IGNORE_CASE),
            "How many tried the same tactic and failed, and what differed?"
        ),
        Rule(
            "Circular reasoning",
            "high",
            Regex("""\b(?:true because it'?s true|works because it works|best because (?:it is|it'?s) the best)\b""", RegexOption.IGNORE_CASE),
            "What independent, externally measurable fact could falsify this premise?"
        ),
        Rule(
            "Confirmation bias cue",
            "medium",
            Regex("""\b(?:just as i thought|proves i was right|ignore the haters|obviously supports)\b""", RegexOption.IGNORE_CASE),
            "What single observation would force you to revise or abandon this hypothesis?"
        ),
        Rule(
            "Potential cherry-picking",
            "medium",
            Regex("""\b(?:if you exclude the bad|best month ever|on our peak day|ignoring the outage|only counting)\b""", RegexOption.IGNORE_CASE),
            "Include median, worst quartile, and excluded periods."
        ),
        Rule(
            "Ad hominem",
            "medium",
            Regex("""\b(?:they'?re just (?:lazy|biased|stupid|jealous|corrupt)|can'?t trust him because|you only say that because)\b""", RegexOption.IGNORE_CASE),
            "Evaluate the core claim independently of the speaker."
        ),
        Rule(
            "Slippery slope",
            "medium",
            Regex("""\b(?:if we allow .{1,40}(?:inevitably|soon|next thing|will destroy|complete collapse))\b""", RegexOption.IGNORE_CASE),
            "Estimate each intermediate probability separately; add a guardrail."
        ),
        Rule(
            "Post hoc causation",
            "medium",
            Regex("""\b(?:right after .{1,35}(?:caused|triggered|broke|made)|happened after.{1,25}therefore)\b""", RegexOption.IGNORE_CASE),
            "What confounding variables or simultaneous changes could explain both?"
        ),
        Rule(
            "Potential strawman",
            "low",
            Regex("""\b(?:so you'?re saying we should|basically wants to destroy|claims nothing matters)\b""", RegexOption.IGNORE_CASE),
            "Steelman the strongest version of the opposing view first."
        )
    )

    fun scanFallacies(text: String): String {
        val clean = text.trim()
        require(clean.isNotEmpty()) { "Enter a claim or argument to scan." }
        val hits = fallacyRules.mapNotNull { rule ->
            val m = rule.regex.find(clean)
            m?.let { FallacyHit(rule.name, rule.severity, it.value.take(120), rule.debiasPrompt) }
        }
        val score = hits.sumOf {
            when (it.severity) {
                "high" -> 42
                "medium" -> 28
                else -> 15
            }
        }.coerceAtMost(100)
        if (hits.isEmpty()) {
            return "Fallacy & Bias Check (on-device)\nNo common heuristic fallacy patterns detected (risk 0/100).\nStill verify factual claims against primary sources."
        }
        return buildString {
            appendLine("Fallacy & Bias Check (on-device) · Risk $score/100")
            hits.forEach { hit ->
                appendLine("• [${hit.severity.uppercase()}] ${hit.name}: \"${hit.excerpt}\"")
                appendLine("  Debias: ${hit.debiasPrompt}")
            }
        }.trimEnd()
    }

    fun bayesianUpdate(prior: Double, sensitivity: Double, falsePositiveRate: Double): String {
        require(prior > 0.0 && prior < 1.0) { "Prior must be between 0 and 1 (exclusive)." }
        require(sensitivity > 0.0 && sensitivity < 1.0) { "Sensitivity must be between 0 and 1 (exclusive)." }
        require(falsePositiveRate > 0.0 && falsePositiveRate < 1.0) { "False positive rate must be between 0 and 1 (exclusive)." }
        val marginal = sensitivity * prior + falsePositiveRate * (1.0 - prior)
        val posterior = (sensitivity * prior) / marginal
        val bayesFactor = sensitivity / falsePositiveRate
        val shift = (posterior - prior) * 100.0
        val strength = when {
            bayesFactor >= 10.0 -> "strong supporting evidence"
            bayesFactor >= 3.0 -> "moderate supporting evidence"
            bayesFactor >= 1.0 -> "weak supporting evidence"
            bayesFactor <= 0.1 -> "strong evidence against"
            bayesFactor <= 0.33 -> "moderate evidence against"
            else -> "weak evidence against"
        }
        return buildString {
            appendLine("Bayesian Belief Update (on-device, exact)")
            appendLine("Prior: ${"%.1f".format(prior * 100)}% → Posterior: ${"%.2f".format(posterior * 100)}% (${if (shift >= 0) "+" else ""}${"%.2f".format(shift)} pp)")
            appendLine("Likelihood ratio (Bayes factor): ${"%.2f".format(bayesFactor)} ($strength)")
            append("Prior odds: ${"%.3f".format(prior / (1.0 - prior))} → Posterior odds: ${"%.3f".format(posterior / (1.0 - posterior))}")
        }
    }

    fun decomposeGoal(goal: String): String {
        val clean = goal.trim()
        require(clean.length >= 4) { "Enter a goal of at least 4 characters." }
        return buildString {
            appendLine("Structured Decomposition (on-device)")
            appendLine("Goal: $clean")
            appendLine("1. Constraints & Success Metric: Define measurable target and zero-cost boundary.")
            appendLine("2. Riskiest Unknown: Isolate the single assumption most likely to break first.")
            appendLine("3. Evidence Check: Verify baseline facts using 2+ independent primary sources.")
            appendLine("4. Falsification Test: State what concrete result would make you pivot or stop.")
            appendLine("5. Reversible Execution: Ship the smallest testable slice with rollback ready.")
            append("Socratic Challenge: What is the strongest argument against this plan right now?")
        }
    }

    fun scoreDecisionMatrix(
        optionA: String,
        optionB: String,
        weights: List<Pair<String, Double>>,
        scoresA: List<Double>,
        scoresB: List<Double>
    ): String {
        require(weights.isNotEmpty() && weights.size == scoresA.size && weights.size == scoresB.size) {
            "Weights and option score lists must match."
        }
        val totalW = weights.sumOf { it.second.coerceAtLeast(0.0) }
        require(totalW > 0.0) { "Total criterion weight must be positive." }

        fun utility(wList: List<Double>, sList: List<Double>): Double {
            val wSum = wList.sum()
            return sList.indices.sumOf { i -> (sList[i] * wList[i]) / wSum }
        }

        val baseW = weights.map { it.second.coerceAtLeast(0.0) }
        val uA = utility(baseW, scoresA)
        val uB = utility(baseW, scoresB)
        val winner = if (uA >= uB) optionA else optionB
        val margin = kotlin.math.abs(uA - uB)
        val flips = mutableListOf<String>()
        for (i in weights.indices) {
            for (delta in listOf(-0.2, 0.2)) {
                val modW = baseW.toMutableList()
                modW[i] = (modW[i] * (1.0 + delta)).coerceAtLeast(0.01)
                val newWinner = if (utility(modW, scoresA) >= utility(modW, scoresB)) optionA else optionB
                if (newWinner != winner) {
                    flips += "${weights[i].first} ${(delta * 100).roundToInt()}% → $newWinner"
                }
            }
        }
        return buildString {
            appendLine("Decision Matrix (on-device, exact + ±20% sensitivity)")
            appendLine("$optionA: ${"%.2f".format(uA)} | $optionB: ${"%.2f".format(uB)}")
            appendLine("Winner: $winner (margin ${"%.2f".format(margin)})")
            if (flips.isEmpty()) {
                append("Robust: stays #1 across all ±20% criterion weight swings.")
            } else {
                append("Sensitive: ${flips.joinToString("; ")}")
            }
        }
    }
}
