package com.example.core.data

import java.io.File
import java.util.Locale
import java.util.zip.ZipInputStream

/**
 * On-device text extraction for local-first file understanding.
 * Extracted text stays in app-private storage beside the original file.
 */
object LocalFileTextExtractor {
    data class Result(val text: String, val format: String, val truncated: Boolean)

    private const val MAX_SOURCE_BYTES = 8 * 1024 * 1024
    private const val MAX_ZIP_ENTRY_BYTES = 2 * 1024 * 1024
    private const val MAX_ARCHIVE_ENTRIES = 128
    private const val MAX_ARCHIVE_ENTRY_BYTES = 8 * 1024 * 1024
    private const val MAX_ARCHIVE_TEXT_ENTRY_BYTES = 1024 * 1024
    private const val MAX_ARCHIVE_EXPANDED_BYTES = 16L * 1024 * 1024
    private const val MAX_CONTAINER_SOURCE_BYTES = 128L * 1024 * 1024
    private const val MAX_EXTRACTED_CHARS = 240_000

    fun extract(file: File, mimeType: String): Result {
        require(file.isFile && file.length() > 0L) { "File is empty or unavailable." }
        val ext = file.extension.lowercase(Locale.ROOT)
        val isOffice = ext in setOf("docx", "xlsx", "pptx", "odt", "ods", "odp")
        val isEpub = ext == "epub" || mimeType == "application/epub+zip"
        val isArchive = ext == "zip" || isEpub || mimeType == "application/zip" || mimeType == "application/x-zip-compressed"
        val isText = ext in setOf("txt", "md", "csv", "json", "xml", "html", "htm", "kt", "java", "js", "ts", "py", "sql", "yaml", "yml", "log", "srt", "vtt", "xhtml") ||
            mimeType.startsWith("text/") || mimeType.contains("json") || mimeType.contains("xml")
        if (!isOffice && !isArchive && !isText) return Result("", "unsupported", false)
        if (isOffice || isArchive) {
            require(file.length() <= MAX_CONTAINER_SOURCE_BYTES) { "Archive exceeds local extraction source limit." }
        }

        val raw = if (isOffice) extractOfficeXml(file, ext) else if (isArchive) extractArchiveText(file) else {
            val bytes = file.inputStream().use { input ->
                val out = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(16 * 1024)
                var total = 0
                while (true) {
                    val n = input.read(buffer)
                    if (n < 0) break
                    total += n
                    require(total <= MAX_SOURCE_BYTES) { "Text file exceeds local extraction limit." }
                    out.write(buffer, 0, n)
                }
                out.toByteArray()
            }
            String(bytes, Charsets.UTF_8).let { text ->
                if (ext in setOf("html", "htm", "xhtml")) {
                    text.replace(Regex("(?is)<(script|style)\\b[^>]*>.*?</\\1>"), " ")
                        .replace(Regex("(?s)<[^>]+>"), " ")
                } else text
            }
        }
        val normalized = decodeEntities(raw)
            .replace(Regex("[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F]"), " ")
            .replace(Regex("[ \\t]+"), " ")
            .replace(Regex("\\n{3,}"), "\\n\\n")
            .trim()
        val truncated = normalized.length > MAX_EXTRACTED_CHARS
        return Result(normalized.take(MAX_EXTRACTED_CHARS), if (isOffice) ext else if (isEpub) "epub" else if (isArchive) "zip" else "text", truncated)
    }

    /**
     * Reads only bounded, plain-text entries from ZIP archives. Entries are never
     * written to disk, so archive paths cannot escape the app-private directory.
     */
    private fun extractArchiveText(file: File): String {
        val acceptedExtensions = setOf(
            "txt", "md", "csv", "json", "xml", "html", "htm",
            "kt", "java", "js", "ts", "py", "sql", "yaml", "yml",
            "log", "srt", "vtt", "xhtml", "opf", "ncx"
        )
        val chunks = mutableListOf<String>()
        var entriesSeen = 0
        var totalExpandedBytes = 0L
        ZipInputStream(file.inputStream().buffered()).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                entriesSeen++
                if (entriesSeen > MAX_ARCHIVE_ENTRIES) break

                val name = entry.name.replace('\\', '/')
                val safePath = !name.startsWith("/") &&
                    !name.split('/').any { it == ".." || it == "." } &&
                    !name.contains(':') &&
                    !name.startsWith("__MACOSX/")
                val extension = name.substringAfterLast('.', "").lowercase(Locale.ROOT)
                val acceptedText = !entry.isDirectory && safePath && extension in acceptedExtensions
                val out = if (acceptedText) java.io.ByteArrayOutputStream() else null
                val buffer = ByteArray(8192)
                var entryBytes = 0
                while (true) {
                    val count = zip.read(buffer)
                    if (count < 0) break
                    entryBytes += count
                    totalExpandedBytes += count.toLong()
                    if (entryBytes > MAX_ARCHIVE_ENTRY_BYTES ||
                        totalExpandedBytes > MAX_ARCHIVE_EXPANDED_BYTES) {
                        throw IllegalArgumentException("ZIP expanded content exceeds local extraction limits.")
                    }
                    if (out != null) {
                        if (entryBytes > MAX_ARCHIVE_TEXT_ENTRY_BYTES) {
                            throw IllegalArgumentException("ZIP text entry exceeds local extraction limit.")
                        }
                        out.write(buffer, 0, count)
                    }
                }

                if (out != null) {
                    val text = String(out.toByteArray(), Charsets.UTF_8)
                    val readable = if (extension in setOf("html", "htm", "xhtml")) {
                        text.replace(Regex("(?is)<(script|style)\\b[^>]*>.*?</\\1>"), " ")
                            .replace(Regex("(?s)<[^>]+>"), " ")
                    } else text
                    if (readable.isNotBlank()) {
                        chunks += "[Archive entry: $name]\n$readable"
                    }
                    if (chunks.sumOf { it.length } >= MAX_EXTRACTED_CHARS) break
                }
                zip.closeEntry()
            }
        }
        return chunks.joinToString("\n\n").take(MAX_EXTRACTED_CHARS + 1)
    }

    private fun extractOfficeXml(file: File, extension: String): String {
        val allowed = when (extension) {
            "docx" -> setOf("word/document.xml", "word/footnotes.xml", "word/endnotes.xml")
            "pptx" -> Regex("ppt/slides/slide[0-9]+\\.xml")
            "xlsx" -> Regex("xl/(sharedStrings.xml|worksheets/sheet[0-9]+\\.xml)")
            else -> setOf("content.xml", "meta.xml")
        }
        val chunks = mutableListOf<String>()
        ZipInputStream(file.inputStream().buffered()).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                val name = entry.name
                val accepted = if (allowed is Set<*>) name in allowed else (allowed as Regex).matches(name)
                if (!entry.isDirectory && accepted) {
                    val out = java.io.ByteArrayOutputStream()
                    val buffer = ByteArray(8192)
                    var total = 0
                    while (true) {
                        val n = zip.read(buffer)
                        if (n < 0) break
                        total += n
                        require(total <= MAX_ZIP_ENTRY_BYTES) { "Office XML entry exceeds extraction limit." }
                        out.write(buffer, 0, n)
                    }
                    val xml = String(out.toByteArray(), Charsets.UTF_8)
                    chunks += xml.replace(Regex("(?s)<[^>]+>"), " ")
                    if (chunks.sumOf { it.length } >= MAX_EXTRACTED_CHARS) break
                }
                zip.closeEntry()
            }
        }
        return chunks.joinToString("\n")
    }

    private fun decodeEntities(value: String): String = value
        .replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
        .replace("&quot;", "\"").replace("&apos;", "'")
        .replace(Regex("&#(\\d+);")) { match ->
            match.groupValues[1].toIntOrNull()?.let { String(Character.toChars(it.coerceIn(0, 0x10ffff))) } ?: " "
        }
        .replace(Regex("&#x([0-9a-fA-F]+);")) { match ->
            match.groupValues[1].toIntOrNull(16)?.let { String(Character.toChars(it.coerceIn(0, 0x10ffff))) } ?: " "
        }
}
