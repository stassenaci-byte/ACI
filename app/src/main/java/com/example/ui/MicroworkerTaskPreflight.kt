package com.example.ui

import java.net.URI
import java.util.Locale

data class MicroworkerPreflightFinding(
    val title: String,
    val detail: String,
    val isStop: Boolean
)

/**
 * Deterministic, on-device checks for common high-impact worker-task risks.
 * This is a caution layer, not a guarantee that a listing is legitimate or compliant.
 */
object MicroworkerTaskPreflight {
    fun evaluate(
        title: String,
        instructions: String,
        rewardUsd: Double?,
        sourceUrl: String
    ): List<MicroworkerPreflightFinding> {
        val text = "$title\n$instructions".lowercase(Locale.ROOT)
        val findings = mutableListOf<MicroworkerPreflightFinding>()

        val credentialPatterns = listOf(
            Regex("\\b(password|passphrase|login credentials|one[- ]time password|otp|2fa code|verification code|seed phrase|private key)\\b")
        )
        if (credentialPatterns.any { it.containsMatchIn(text) }) {
            findings += MicroworkerPreflightFinding(
                "Credential or security-code request",
                "Do not share passwords, OTPs, recovery phrases, private keys, or account access. Stop and report the task.",
                true
            )
        }

        val paymentPatterns = listOf(
            Regex("\\b(pay (a |the )?(fee|deposit)|deposit (money|funds)|pay to unlock|purchase required|buy (this|the) product)\\b")
        )
        if (paymentPatterns.any { it.containsMatchIn(text) }) {
            findings += MicroworkerPreflightFinding(
                "Upfront payment or purchase",
                "A worker task should not require you to pay money or buy something to unlock earnings. Do not proceed without independently verifying the terms.",
                true
            )
        }

        if (Regex("\\b(fake|fabricate|write|post|leave)\\b.{0,45}\\b(review|rating|testimonial)\\b|\\b(5[- ]star|five[- ]star)\\b.{0,35}\\b(review|rating)\\b")
                .containsMatchIn(text)
        ) {
            findings += MicroworkerPreflightFinding(
                "Potentially deceptive review activity",
                "Do not submit fabricated or misleading reviews, ratings, testimonials, or claims about experiences you did not have.",
                true
            )
        }

        if (Regex("\\b(passport|national id|identity document|bank account|card number|cvv|selfie with id)\\b")
                .containsMatchIn(text)
        ) {
            findings += MicroworkerPreflightFinding(
                "Sensitive personal or financial data",
                "The task may request sensitive information. Do not upload identity or financial details unless you have independently verified the recipient and necessity.",
                false
            )
        }

        val url = sourceUrl.trim()
        if (url.isNotEmpty()) {
            val parsed = runCatching { URI(url) }.getOrNull()
            val host = parsed?.host?.lowercase(Locale.ROOT)
            if (parsed == null || parsed.scheme != "https" || host.isNullOrBlank()) {
                findings += MicroworkerPreflightFinding(
                    "Task link cannot be verified",
                    "The supplied link is not a valid HTTPS URL. Open Microworker directly and locate the task from your signed-in account.",
                    false
                )
            } else if (host != "microworker.app" && !host.endsWith(".microworker.app")) {
                findings += MicroworkerPreflightFinding(
                    "External task link",
                    "This link is outside microworker.app. Check the destination carefully and never enter your Microworker credentials there.",
                    false
                )
            }
        } else {
            findings += MicroworkerPreflightFinding(
                "Original listing link missing",
                "Keep the task URL so you can return to the exact listing and verify its current instructions.",
                false
            )
        }

        if (title.isBlank() || instructions.isBlank()) {
            findings += MicroworkerPreflightFinding(
                "Task details incomplete",
                "Paste both the task title and full instructions before relying on an analysis.",
                false
            )
        }
        if (rewardUsd == null) {
            findings += MicroworkerPreflightFinding(
                "Reward not confirmed",
                "Check the exact reward shown on the live listing. A pay-rate estimate is unreliable without it.",
                false
            )
        } else if (!rewardUsd.isFinite() || rewardUsd < 0.0) {
            findings += MicroworkerPreflightFinding(
                "Reward amount invalid",
                "Enter the non-negative USD reward shown on the listing.",
                false
            )
        }

        return findings.distinctBy { it.title }
    }
}
