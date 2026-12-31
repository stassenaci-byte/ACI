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

        val format = if (isOffice) "office_$ext" else if (isArchive) "archive_$ext" else ext.ifEmpty { "text" }
        val truncated = raw.length > MAX_EXTRACTED_CHARS
        val finalStr = if (truncated) raw.substring(0, MAX_EXTRACTED_CHARS) else raw
        return Result(finalStr, format, truncated)
    }

    private fun extractOfficeXml(file: File, ext: String): String {
        return extractArchiveText(file)
    }

    private fun extractArchiveText(file: File): String {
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
                    require(entryCount <= MAX_ARCHIVE_ENTRIES) { "Archive exceeds maximum entry count." }

                    val entrySize = entry.size
                    if (entrySize >= 0) {
                        require(entrySize <= MAX_ARCHIVE_ENTRY_BYTES) { "Archive entry exceeds size limit." }
                    }

                    val entryBuffer = ByteArrayOutputStream()
                    val buffer = ByteArray(8 * 1024)
                    var bytesReadForEntry = 0L
                    while (true) {
                        val n = zis.read(buffer)
                        if (n < 0) break
                        if (n > 0) {
                            bytesReadForEntry += n
                            require(bytesReadForEntry <= MAX_ARCHIVE_ENTRY_BYTES) { "Archive entry exceeds size limit during read." }
                            totalExpandedBytes += n
                            require(totalExpandedBytes <= MAX_ARCHIVE_EXPANDED_BYTES) { "Archive total expanded size exceeds limit." }
                            entryBuffer.write(buffer, 0, n)
                        }
                    }
                    zis.closeEntry()

                    val entryBytes = entryBuffer.toByteArray()
                    val entryText = String(entryBytes, Charsets.UTF_8)
                    if (sb.isNotEmpty()) sb.append("\n")
                    sb.append(entryText)
                }
            }
        }
        return sb.toString()
    }

    private fun extractRtfText(rtf: String): String {
        return rtf
    }
}
