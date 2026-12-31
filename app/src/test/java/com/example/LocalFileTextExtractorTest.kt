package com.example

import com.example.core.data.LocalFileTextExtractor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class LocalFileTextExtractorTest {

    @Test
    fun extractsPlainTextAndNormalizesWhitespace() {
        val file = File.createTempFile("aci-text-", ".txt")
        try {
            file.writeText("  ACI\\n\\n\\n local intelligence  ", Charsets.UTF_8)
            val result = LocalFileTextExtractor.extract(file, "text/plain")
            assertEquals("text", result.format)
            assertEquals("ACI\\n\\nlocal intelligence", result.text)
            assertFalse(result.truncated)
        } finally {
            file.delete()
        }
    }

    @Test
    fun extractsDocxDocumentXmlAndDecodesEntities() {
        val file = File.createTempFile("aci-doc-", ".docx")
        try {
            ZipOutputStream(file.outputStream()).use { zip ->
                zip.putNextEntry(ZipEntry("word/document.xml"))
                zip.write("<w:document><w:p><w:t>ACI &amp; local knowledge</w:t></w:p></w:document>".toByteArray())
                zip.closeEntry()
                zip.putNextEntry(ZipEntry("word/styles.xml"))
                zip.write("ignored style metadata".toByteArray())
                zip.closeEntry()
            }
            val result = LocalFileTextExtractor.extract(file, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
            assertEquals("docx", result.format)
            assertTrue(result.text.contains("ACI & local knowledge"))
            assertFalse(result.text.contains("ignored style metadata"))
        } finally {
            file.delete()
        }
    }

    @Test
    fun unsupportedBinaryFilesReturnEmptyWithoutPretendingToUnderstandThem() {
        val file = File.createTempFile("aci-binary-", ".bin")
        try {
            file.writeBytes(byteArrayOf(0, 1, 2, 3, 4))
            val result = LocalFileTextExtractor.extract(file, "application/octet-stream")
            assertEquals("unsupported", result.format)
            assertEquals("", result.text)
            assertFalse(result.truncated)
        } finally {
            file.delete()
        }
    }

    @Test
    fun oversizedExtractedTextIsExplicitlyMarkedTruncated() {
        val file = File.createTempFile("aci-large-", ".txt")
        try {
            file.writeText("x".repeat(250_000), Charsets.UTF_8)
            val result = LocalFileTextExtractor.extract(file, "text/plain")
            assertEquals(240_000, result.text.length)
            assertTrue(result.truncated)
        } finally {
            file.delete()
        }
    }
}
