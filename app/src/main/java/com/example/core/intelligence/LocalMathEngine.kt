package com.example.core.intelligence

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.asin
import kotlin.math.atan
import kotlin.math.cbrt
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.log10
import kotlin.math.log2
import kotlin.math.pow
import kotlin.math.round
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

/**
 * Pure Kotlin safe recursive-descent math, frequency, and numerical engine.
 * Runs 100% locally on Android with zero network latency, zero cost, and NO eval().
 */
object LocalMathEngine {
    private const val SPEED_OF_SOUND_MS = 343.0
    private const val SPEED_OF_LIGHT_MS = 299_792_458.0
    private const val MAX_EXPR_LENGTH = 256
    private const val MAX_TOKENS = 128

    private val constants = mapOf(
        "pi" to PI,
        "e" to Math.E,
        "c" to SPEED_OF_LIGHT_MS,
        "g" to 9.80665,
        "phi" to (1.0 + sqrt(5.0)) / 2.0
    )

    private val functions: Map<String, (Double) -> Double> = mapOf(
        "sin" to ::sin,
        "cos" to ::cos,
        "tan" to ::tan,
        "asin" to ::asin,
        "acos" to ::acos,
        "atan" to ::atan,
        "sqrt" to ::sqrt,
        "cbrt" to ::cbrt,
        "abs" to ::abs,
        "ln" to ::ln,
        "log10" to ::log10,
        "log2" to ::log2,
        "exp" to ::exp,
        "floor" to ::floor,
        "ceil" to ::ceil,
        "round" to ::round
    )

    private sealed interface Token {
        data class NumberLit(val value: Double) : Token
        data class Ident(val value: String) : Token
        data class Op(val value: Char) : Token
        data object LParen : Token
        data object RParen : Token
    }

    private fun tokenize(expr: String): List<Token> {
        require(expr.isNotEmpty() && expr.length <= MAX_EXPR_LENGTH) {
            "Expression length must be between 1 and $MAX_EXPR_LENGTH characters."
        }
        val tokens = mutableListOf<Token>()
        var i = 0
        while (i < expr.length) {
            val ch = expr[i]
            when {
                ch.isWhitespace() -> i++
                ch.isDigit() || ch == '.' -> {
                    var j = i
                    while (j < expr.length && (expr[j].isDigit() || expr[j] == '.' || expr[j] == 'e' || expr[j] == 'E')) {
                        if ((expr[j] == 'e' || expr[j] == 'E') && j + 1 < expr.length &&
                            (expr[j + 1] == '+' || expr[j + 1] == '-')
                        ) {
                            j += 2
                        } else {
                            j++
                        }
                    }
                    val raw = expr.substring(i, j)
                    val num = raw.toDoubleOrNull()
                    require(num != null && num.isFinite()) { "Invalid number literal: \"$raw\"." }
                    tokens += Token.NumberLit(num)
                    i = j
                }
                ch.isLetter() || ch == '_' -> {
                    var j = i
                    while (j < expr.length && (expr[j].isLetterOrDigit() || expr[j] == '_')) j++
                    tokens += Token.Ident(expr.substring(i, j).lowercase())
                    i = j
                }
                ch == '(' -> { tokens += Token.LParen; i++ }
                ch == ')' -> { tokens += Token.RParen; i++ }
                ch in "+-*/^%" -> { tokens += Token.Op(ch); i++ }
                else -> throw IllegalArgumentException("Unsupported character \"$ch\" in expression.")
            }
            require(tokens.size <= MAX_TOKENS) { "Expression exceeds maximum token limit." }
        }
        return tokens
    }

    fun evaluate(expression: String, variables: Map<String, Double> = emptyMap()): Double {
        val tokens = tokenize(expression.trim())
        var pos = 0

        fun peek(): Token? = tokens.getOrNull(pos)
        fun consume(): Token = tokens[pos++]

        lateinit var parseExpr: () -> Double
        lateinit var parseTerm: () -> Double
        lateinit var parsePower: () -> Double
        lateinit var parseUnary: () -> Double
        lateinit var parsePrimary: () -> Double

        parsePrimary = {
            when (val tok = peek()) {
                is Token.NumberLit -> { consume(); tok.value }
                is Token.Ident -> {
                    consume()
                    if (peek() is Token.LParen) {
                        val fn = functions[tok.value]
                            ?: throw IllegalArgumentException("Unknown function: ${tok.value}")
                        consume() // '('
                        val arg = parseExpr()
                        require(peek() is Token.RParen) { "Missing closing parenthesis for ${tok.value}()." }
                        consume() // ')'
                        val res = fn(arg)
                        require(res.isFinite()) { "Function ${tok.value}($arg) returned a non-finite value." }
                        res
                    } else {
                        variables[tok.value] ?: constants[tok.value]
                            ?: throw IllegalArgumentException("Unknown identifier: ${tok.value}")
                    }
                }
                is Token.LParen -> {
                    consume()
                    val value = parseExpr()
                    require(peek() is Token.RParen) { "Missing closing parenthesis." }
                    consume()
                    value
                }
                else -> throw IllegalArgumentException("Unexpected token in expression.")
            }
        }

        parseUnary = {
            val tok = peek()
            if (tok is Token.Op && (tok.value == '+' || tok.value == '-')) {
                consume()
                val v = parseUnary()
                if (tok.value == '-') -v else v
            } else {
                parsePrimary()
            }
        }

        parsePower = {
            val base = parseUnary()
            val tok = peek()
            if (tok is Token.Op && tok.value == '^') {
                consume()
                val exponent = parsePower()
                val res = base.pow(exponent)
                require(res.isFinite()) { "Exponentiation produced a non-finite result." }
                res
            } else {
                base
            }
        }

        parseTerm = {
            var left = parsePower()
            while (true) {
                val tok = peek()
                if (tok is Token.Op && (tok.value == '*' || tok.value == '/' || tok.value == '%')) {
                    consume()
                    val right = parsePower()
                    left = when (tok.value) {
                        '*' -> left * right
                        '/' -> {
                            require(abs(right) > 1e-15) { "Division by zero." }
                            left / right
                        }
                        else -> left % right
                    }
                } else {
                    break
                }
            }
            left
        }

        parseExpr = {
            var left = parseTerm()
            while (true) {
                val tok = peek()
                if (tok is Token.Op && (tok.value == '+' || tok.value == '-')) {
                    consume()
                    val right = parseTerm()
                    left = if (tok.value == '+') left + right else left - right
                } else {
                    break
                }
            }
            left
        }

        val result = parseExpr()
        require(pos == tokens.size) { "Unexpected trailing token in expression." }
        require(result.isFinite()) { "Result is not finite." }
        return result
    }

    fun analyzeFrequency(frequencyHz: Double, harmonicsCount: Int = 6): String {
        require(frequencyHz.isFinite() && frequencyHz > 0.0) { "Frequency must be a positive finite number." }
        val count = harmonicsCount.coerceIn(1, 12)
        val periodMs = 1000.0 / frequencyHz
        val acousticWavelengthM = SPEED_OF_SOUND_MS / frequencyHz
        val emWavelengthM = SPEED_OF_LIGHT_MS / frequencyHz
        val harmonics = (1..count).joinToString(", ") { n ->
            "H$n=${"%.1f".format(frequencyHz * n)}Hz"
        }
        return buildString {
            appendLine("Frequency Analysis (on-device, instant)")
            appendLine("Fundamental: ${"%.3f".format(frequencyHz)} Hz")
            appendLine("Period: ${"%.4f".format(periodMs)} ms")
            appendLine("Sound wavelength (air 20°C): ${"%.4f".format(acousticWavelengthM)} m")
            appendLine("EM wavelength (vacuum): ${"%.4e".format(emWavelengthM)} m")
            append("Harmonics: $harmonics")
        }
    }

    fun findRoot(expression: String, a: Double, b: Double, tol: Double = 1e-8): Double {
        require(a < b) { "Bracket must satisfy a < b." }
        var lo = a
        var hi = b
        var flo = evaluate(expression, mapOf("x" to lo))
        val fhi = evaluate(expression, mapOf("x" to hi))
        require(flo * fhi <= 0.0) { "f(a) and f(b) must have opposite signs." }
        repeat(100) {
            val mid = (lo + hi) / 2.0
            val fmid = evaluate(expression, mapOf("x" to mid))
            if (abs(fmid) <= tol || (hi - lo) / 2.0 <= tol) return mid
            if (flo * fmid < 0.0) {
                hi = mid
            } else {
                lo = mid
                flo = fmid
            }
        }
        return (lo + hi) / 2.0
    }
}
