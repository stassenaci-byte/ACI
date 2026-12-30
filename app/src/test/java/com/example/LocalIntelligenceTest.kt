package com.example

import com.example.core.intelligence.LocalMathEngine
import com.example.core.intelligence.LocalReasoningEngine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.sqrt

class LocalIntelligenceTest {

    @Test
    fun localMathEngineEvaluatesExpressionsFunctionsAndRootsSafely() {
        assertEquals(46.0, LocalMathEngine.evaluate("2 + 3 * (4 ^ 2) - sqrt(16)"), 1e-9)
        assertEquals(1.0, LocalMathEngine.evaluate("sin(pi / 2)"), 1e-9)
        val root = LocalMathEngine.findRoot("x^2 - 2", 1.0, 2.0)
        assertEquals(sqrt(2.0), root, 1e-6)

        val freq = LocalMathEngine.analyzeFrequency(440.0, 4)
        assertTrue(freq.contains("440.000 Hz"))
        assertTrue(freq.contains("H4=1760.0Hz"))
    }

    @Test(expected = IllegalArgumentException::class)
    fun localMathEngineRejectsDivisionByZero() {
        LocalMathEngine.evaluate("10 / (5 - 5)")
    }

    @Test(expected = IllegalArgumentException::class)
    fun localMathEngineRejectsArbitraryCodeCharacters() {
        LocalMathEngine.evaluate("1 + 2; System.exit(0)")
    }

    @Test
    fun localReasoningEngineScansBiasesUpdatesBayesAndScoresDecisions() {
        val scan = LocalReasoningEngine.scanFallacies(
            "We already spent months so we can't quit now, and experts say it is guaranteed to win."
        )
        assertTrue(scan.contains("Sunk cost fallacy"))
        assertTrue(scan.contains("Hasty generalization"))

        val clean = LocalReasoningEngine.scanFallacies("Median latency dropped from 48 ms to 31 ms across 120 runs.")
        assertTrue(clean.contains("0/100"))

        val bayes = LocalReasoningEngine.bayesianUpdate(0.01, 0.99, 0.05)
        assertTrue(bayes.contains("16.67%"))
        assertTrue(bayes.contains("19.80"))

        val matrix = LocalReasoningEngine.scoreDecisionMatrix(
            optionA = "Zero-Cost",
            optionB = "Paid SaaS",
            weights = listOf("cost" to 60.0, "reliability" to 40.0),
            scoresA = listOf(100.0, 95.0),
            scoresB = listOf(20.0, 80.0)
        )
        assertTrue(matrix.contains("Winner: Zero-Cost"))
        assertTrue(matrix.contains("Robust"))

        val dec = LocalReasoningEngine.decomposeGoal("Build offline-first ACI intelligence module")
        assertTrue(dec.contains("Falsification Test"))
    }
}
