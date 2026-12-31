package com.example.ui

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MicroworkerTaskPreflightTest {
    @Test
    fun flagsCredentialRequestsAsStop() {
        val findings = MicroworkerTaskPreflight.evaluate(
            title = "Verify account",
            instructions = "Send your password and OTP to complete this task.",
            rewardUsd = 1.0,
            sourceUrl = "https://microworker.app/tasks/123"
        )
        assertTrue(findings.any { it.isStop && it.title == "Credential or security-code request" })
    }

    @Test
    fun flagsUpfrontPaymentAsStop() {
        val findings = MicroworkerTaskPreflight.evaluate(
            title = "Unlock reward",
            instructions = "Pay a deposit to unlock the task.",
            rewardUsd = 2.0,
            sourceUrl = "https://microworker.app/tasks/123"
        )
        assertTrue(findings.any { it.isStop && it.title == "Upfront payment or purchase" })
    }

    @Test
    fun warnsAboutExternalLinksAndMissingReward() {
        val findings = MicroworkerTaskPreflight.evaluate(
            title = "Visit a page",
            instructions = "Open the page and read the content.",
            rewardUsd = null,
            sourceUrl = "https://example.com/task"
        )
        assertTrue(findings.any { it.title == "External task link" })
        assertTrue(findings.any { it.title == "Reward not confirmed" })
        assertFalse(findings.any { it.isStop })
    }

    @Test
    fun doesNotFlagOrdinaryTaskAsStop() {
        val findings = MicroworkerTaskPreflight.evaluate(
            title = "Classify a public image",
            instructions = "Choose whether the image contains a vehicle.",
            rewardUsd = 0.15,
            sourceUrl = "https://microworker.app/tasks/123"
        )
        assertFalse(findings.any { it.isStop })
    }

    @Test
    fun flagsFabricatedReviews() {
        val findings = MicroworkerTaskPreflight.evaluate(
            title = "Write a five-star review",
            instructions = "Post a five-star review even if you did not use the product.",
            rewardUsd = 0.5,
            sourceUrl = "https://microworker.app/tasks/123"
        )
        assertTrue(findings.any { it.isStop && it.title == "Potentially deceptive review activity" })
    }
}
