package com.example.core.data

import java.io.File
import java.util.Locale
import java.util.zip.ZipInputStream
import java.util.zip.ZipEntry
import java.io.ByteArrayOutputStream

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
        val isText = ext in setOf("txt", "md", "csv", "json", "xml", "html", "htm", "kt", "java", "js", "ts", "py", "sql", "yaml", "yml", "log", "srt", "vtt", "xhtml", "rtf") ||
            mimeType.startsWith("text/") || mimeType.contains("json") || mimeType.contains("xml") || mimeType.contains("rtf")
        if (!isOffice && !isArchive && !isText) return Result("", "unsupported", false)
        if (isOffice || isArchive) {
            require(file.length() in 1L..MAX_CONTAINER_SOURCE_BYTES) { "Archive exceeds local extraction source limit or has invalid length." }
        }

        val raw = if (isOffice) extractOfficeXml(file, ext) else if (isArchive) extractArchiveText(file) else {
            val bytes = file.inputStream().use { input ->
                val out = ByteArrayOutputStream()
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
                if (ext == "rtf" || mimeType.contains("rtf")) extractRtfText(text)
                else if (ext in setOf("html", "htm", "xhtml")) {
                    text.replace(Regex("(?is)<(script|style)\\b[^>]*>.*?</\\1>"), " ")
                        .replace(Regex("(?s)<[^>]+>"), " ")
                } else text
            }
        }
        val format = if (isOffice) ext else if (isArchive) "archive" else ext.ifEmpty { "text" }
        val truncated = raw.length > MAX_EXTRACTED_CHARS
        val finalText = if (truncated) raw.take(MAX_EXTRACTED_CHARS) else raw
        return Result(finalText, format, truncated)
    }

    private fun extractArchiveText(file: File):
        String {
        val sb = StringBuilder()
        var entryCount = 0
        var totalExpandedBytes = 0L
        
        file.inputStream().buffered().use { fis ->
            ZipInputStream(fis).use { zis ->
                while (true) {
                    val entry = zis.nextEntry ?: break
                    if (entry.isDirectory) {
                        zis.closeEntry()
                        continue
                    }
                    entryCount++
                    require(entryCount <= MAX_ARCHIVE_ENTRIES) {
                        "Archive entry count exceeds safety threshold: $MAX_ARCHIVE_ENTRIES"
                    }
                    
                    val entrySize = entry.size
                    if (entrySize >= 0L) {
                        require(entrySize <= MAX_ARCHIVE_ENTRY_BYTES) {
                            "Archive entry declared size exceeds limit"
                        }
                    }
                    
                    val entryBytes = ByteArrayOutputStream()
                    val buffer = ByteArray(8 * 1024)
                    var entryTotal = 0L
                    
                    while (true) {
                        val read = zis.read(buffer)
                        if (read < 0) break
                        if (read > 0) {
                            entryTotal += read
                            totalExpandedBytes += read
                            require(entryTotal <= MAX_ARCHIVE_ENTRY_BYTES) {
                                "Archive entry expanded size exceeds limit"
                            }
                            require(totalExpandedBytes <= MAX_ARCHIVE_EXPANDED_BYTES) {
                                "Total archive expanded size exceeds limit"
                            }
                            entryBytes.write(buffer, 0, read)
                        }
                    }
                    
                    val content = String(entryBytes.toByteArray(), Charsets.UTF_8)
                    if (content.isNotBlank()) {
                        if (sb.isNotEmpty()) sb.append("\n\n")
                        sb.append("=== ").append(entry.name).append(" ===\n")
                        sb.append(content.take(MAX_ARCHIVE_TEXT_ENTRY_BYTES))
                    }
                    zis.closeEntry()
                }
            }
        }
        return sb.toString()
    }

    private fun extractOfficeXml(file: File, ext: String): String {
        val sb = StringBuilder()
        var entryCount = 0
        var totalExpandedBytes = 0L
        file.inputStream().buffered().use { fis ->
            ZipInputStream(fis).use { zis ->
                while (true) {
                    val entry = zis.nextEntry ?: break
                    if (entry.isDirectory) {
                        zis.closeEntry()
                        continue
                    }
                    entryCount++
                    require(entryCount <= MAX_ARCHIVE_ENTRIES) { "Office container entry count exceeds limit." }
                    val name = entry.name.lowercase(Locale.ROOT)
                    val isInteresting = when (ext) {
                        "docx" -> name.startsWith("word/") && name.endsWith(".xml")
                        "xlsx" -> name.startsWith("xl/") && name.endsWith(".xml")
                        "pptx" -> name.startsWith("ppt/") && name.endsWith(".xml")
                        "odt", "ods", "odp" -> name == "content.xml" || name == "styles.xml"
                        else -> false
                    }
                    if (!isInteresting) {
                        zis.closeEntry()
                        continue
                    }
                    val entryBytes = ByteArrayOutputStream()
                    val buffer = ByteArray(8 * 1024)
                    var entryTotal = 0L
                    while (true) {
                        val n = zis.read(buffer)
                        if (n < 0) break
                        if (n > 0) {
                            entryTotal += n
                            totalExpandedBytes += n
                            require(entryTotal <= MAX_ARCHIVE_ENTRY_BYTES) { "Office entry exceeds size limit." }
                            require(totalExpandedBytes <= MAX_ARCHIVE_EXPANDED_BYTES) { "Office expanded archive exceeds limit." }
                            entryBytes.write(buffer, 0, n)
                        }
                    }
                    val xmlText = String(entryBytes.toByteArray(), Charsets.UTF_8)
                    val cleanText = xmlText.replace(Regex("(?s)<[^>]+>"), " ")
                        .replace(Regex("\\s+"), " ")
                        .trim()
                    if (cleanText.isNotEmpty()) {
                        if (sb.isNotEmpty()) sb.append("\n")
                        sb.append(cleanText)
                    }
                    zis.closeEntry()
                }
            }
        }
        return sb.toString()
    }

    private fun extractRtfText(rtf: String): String {
        val sb = StringBuilder()
        var i = 0
        val len = rtf.length
        while (i < len) {
            val c = rtf[i]
            if (c == '\\') {
                if (i + 1 < len && rtf[i + 1] == '\\') {
                    sb.append('\\')
                    i += 2
                    continue
                }
                if (i + 1 < len && rtf[i + 1] == '{') {
                    sb.append('{')
                    i += 2
                    continue
                }
                if (i + 1 < len && rtf[i + 1] == '}') {
                    sb.append('}')
                    i += 2
                    continue
                }
                var j = i + 1
                while (j < len && (rtf[j].isLetter() || rtf[j] == '-')) {
                    j++
                }
                val controlWord = rtf.substring(i + 1, j)
                if (j < len && rtf[j] == ' ') {
                    j++
                }
                if (controlWord == "par" || controlWord == "line") {
                    sb.append('\n')
                }
                i = j
            } else if (c == '{' || c == '}') {
                i++
            } else {
                sb.append(c)
                i++
            }
        }
        return sb.toString().replace(Regex("\\s+"), " ").trim()
    }
}
