package com.example.core.media

import java.net.URI
import java.util.Locale

/**
 * Validates that a remote image or source URL is safe HTTPS and does not target
 * loopback, private, link-local, metadata, or non-standard port endpoints.
 */
object ImageUrlSafety {
    private val PRIVATE_HOST_PATTERNS = listOf(
        Regex("^localhost$", RegexOption.IGNORE_CASE),
        Regex("\\.localhost$", RegexOption.IGNORE_CASE),
        Regex("\\.local$", RegexOption.IGNORE_CASE),
        Regex("\\.internal$", RegexOption.IGNORE_CASE),
        Regex("^127\\."),
        Regex("^10\\."),
        Regex("^192\\.168\\."),
        Regex("^169\\.254\\."),
        Regex("^172\\.(1[6-9]|2\\d|3[0-1])\\."),
        Regex("^100\\.(6[4-9]|[7-9]\\d|1[0-1]\\d|12[0-7])\\."),
        Regex("^0\\."),
        Regex("^\\[?::\\]?$"),
        Regex("^\\[?::1\\]?$"),
        Regex("^\\[?::ffff:", RegexOption.IGNORE_CASE),
        Regex("^\\[?fe80:", RegexOption.IGNORE_CASE),
        Regex("^\\[?fc00:", RegexOption.IGNORE_CASE),
        Regex("^\\[?fd", RegexOption.IGNORE_CASE)
    )

    private val NUMERIC_IPV4_LITERAL = Regex("^(0x[0-9a-f]+|[0-9]+)$", RegexOption.IGNORE_CASE)

    fun normalizeSafeHttpsUrl(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        val trimmed = raw.trim()
        if (trimmed.length > 2048) return null
        val uri = runCatching { URI(trimmed) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase(Locale.US) ?: return null
        if (scheme != "https") return null
        if (uri.userInfo != null) return null
        if (uri.port != -1 && uri.port != 443) return null
        val host = uri.host?.lowercase(Locale.US)?.trimEnd('.') ?: return null
        if (host.isEmpty()) return null
        if (!host.contains('.') && !host.contains(':')) return null
        if (NUMERIC_IPV4_LITERAL.matches(host)) return null
        if (host == "metadata.google.internal") return null
        if (PRIVATE_HOST_PATTERNS.any { it.containsMatchIn(host) }) return null
        return trimmed
    }

    fun isSafeHttpsUrl(raw: String?): Boolean = normalizeSafeHttpsUrl(raw) != null
}
