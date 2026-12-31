package com.example.core.media

/**
 * Adds source metadata as a WebVTT NOTE block while preserving valid cue timing.
 * Caption text is imported only when it contains at least one WebVTT cue.
 */
fun formatYouTubeCaptionVtt(
    title: String,
    author: String,
    watchUrl: String,
    language: String,
    transcript: String
): String {
    fun safeLine(value: String, max: Int): String =
        value.replace(Regex("[\\r\\n]+"), " ").trim().take(max)

    val source = transcript.trimStart('\uFEFF').trim()
    val cueBody = if (source.startsWith("WEBVTT")) {
        val headerEnd = source.indexOf("\n\n")
        if (headerEnd >= 0) source.substring(headerEnd + 2).trimStart()
        else source.substringAfter('\n', "").trimStart()
    } else {
        source
    }
    require(cueBody.contains("-->")) { "The caption source does not contain valid WebVTT cue timing." }

    return buildString {
        append("WEBVTT\n\n")
        append("NOTE ACI source metadata\n")
        append("Title: ").append(safeLine(title, 200)).append('\n')
        append("Channel: ").append(safeLine(author, 160)).append('\n')
        append("Source: ").append(safeLine(watchUrl, 500)).append('\n')
        append("Language: ").append(safeLine(language, 20)).append('\n')
        append("Rights: captions do not grant rights to reuse the source video footage.").append("\n\n")
        append(cueBody)
    }
}
