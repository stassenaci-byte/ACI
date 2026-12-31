package com.example

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.core.data.AciDatabase
import com.example.core.data.StagedFileEntity
import com.example.core.data.TaskTracker
import com.example.core.model.TaskStatus
import com.example.core.model.BackendConnectionState
import com.example.core.model.FileSyncState
import com.example.core.network.BackendGateway
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class AciFoundationTest {

    private lateinit var database: AciDatabase

    @Before
    fun setupDb() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        database = Room.inMemoryDatabaseBuilder(context, AciDatabase::class.java)
            .allowMainThreadQueries()
            .build()
    }

    @After
    fun tearDownDb() {
        database.close()
    }

    @Test
    fun `app name resource is ACI`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        assertEquals("ACI", context.getString(R.string.app_name))
    }

    @Test
    fun `gateway rejects non-https worker urls`() {
        val gateway = BackendGateway()
        val result = gateway.validateWorkerUrl("http://insecure-worker.example.com")
        assertTrue(result.isFailure)
    }

    @Test
    fun `gateway returns NotConfigured for blank url probe`() = runTest {
        val gateway = BackendGateway()
        val state = gateway.probeHealth("   ", timeoutSeconds = 10)
        assertEquals(BackendConnectionState.NotConfigured, state)
    }

    @Test
    fun `local file staging copies selected content into app-private archive`() = runTest {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val repository = com.example.core.data.LocalFileRepository(context)
        repository.clearAll()
        val source = java.io.File(context.cacheDir, "aci-stage-source.txt")
        val payload = "ACI private archive round-trip"
        source.writeText(payload)

        val staged = repository.stageUris(listOf(android.net.Uri.fromFile(source))).getOrThrow().single()
        val archivedUri = android.net.Uri.parse(staged.uriString)
        val archivedFile = java.io.File(requireNotNull(archivedUri.path))

        assertTrue(archivedFile.exists())
        assertEquals(payload, archivedFile.readText())
        assertTrue(archivedFile.canonicalPath.startsWith(context.filesDir.canonicalPath))
        assertEquals(payload.toByteArray().size.toLong(), staged.sizeBytes)
        val localMatches = repository.searchLocalKnowledge("private archive round-trip")
        assertTrue(localMatches.any { it.fileName == staged.displayName && it.snippet.contains("private archive") })

        repository.clearAll()
        archivedFile.delete()
        source.delete()
    }

    @Test
    fun `room staged files dao inserts queries deduplicates and deletes`() = runTest {
        val dao = database.stagedFileDao()
        val entity = StagedFileEntity(
            id = "file-1",
            uriString = "content://com.example.provider/doc/1",
            displayName = "architecture.md",
            mimeType = "text/markdown",
            sizeBytes = 2048L,
            addedAtMillis = 1_700_000_000_000L,
            syncState = FileSyncState.StagedLocally.name
        )

        dao.upsertAll(listOf(entity))
        val afterInsert = dao.observeAll().first()
        assertEquals(1, afterInsert.size)
        assertEquals("architecture.md", afterInsert.first().displayName)

        val found = dao.findByUri("content://com.example.provider/doc/1")
        assertNotNull(found)
        assertEquals("file-1", found?.id)

        dao.deleteById("file-1")
        assertEquals(0, dao.observeAll().first().size)
    }
    @Test
    fun `local text extractor removes active HTML content and keeps readable text`() {
        val file = java.io.File.createTempFile("aci-extract-", ".html")
        try {
            file.writeText("<html><style>hidden-style</style><body><h1>ACI knowledge</h1><script>secret-code</script><p>Local search works.</p></body></html>")
            val extracted = com.example.core.data.LocalFileTextExtractor.extract(file, "text/html")
            assertTrue(extracted.text.contains("ACI knowledge"))
            assertTrue(extracted.text.contains("Local search works."))
            assertTrue(!extracted.text.contains("secret-code"))
            assertTrue(!extracted.text.contains("hidden-style"))
        } finally {
            file.delete()
        }
    }

    @Test
    fun `local text extractor reads document text from DOCX package`() {
        val file = java.io.File.createTempFile("aci-extract-", ".docx")
        try {
            java.util.zip.ZipOutputStream(file.outputStream()).use { zip ->
                zip.putNextEntry(java.util.zip.ZipEntry("word/document.xml"))
                zip.write("<w:document><w:t>ACI office document content</w:t></w:document>".toByteArray())
                zip.closeEntry()
            }
            val extracted = com.example.core.data.LocalFileTextExtractor.extract(file, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
            assertTrue(extracted.text.contains("ACI office document content"))
            assertEquals("docx", extracted.format)
        } finally {
            file.delete()
        }
    }


    @Test
    fun localTextExtractorReadsSafeZipEntriesWithoutExtractingPaths() {
        val file = java.io.File.createTempFile("aci-archive-", ".zip")
        try {
            java.util.zip.ZipOutputStream(file.outputStream()).use { zip ->
                zip.putNextEntry(java.util.zip.ZipEntry("notes/research.md"))
                zip.write("Research notes from ACI archive".toByteArray())
                zip.closeEntry()
                zip.putNextEntry(java.util.zip.ZipEntry("pages/index.html"))
                zip.write("<html><script>hidden-token</script><p>Visible archive page</p></html>".toByteArray())
                zip.closeEntry()
                zip.putNextEntry(java.util.zip.ZipEntry("../outside.txt"))
                zip.write("must-not-be-indexed".toByteArray())
                zip.closeEntry()
                zip.putNextEntry(java.util.zip.ZipEntry("binary/image.bin"))
                zip.write(byteArrayOf(0, 1, 2, 3))
                zip.closeEntry()
            }

            val extracted = com.example.core.data.LocalFileTextExtractor.extract(file, "application/zip")

            assertEquals("zip", extracted.format)
            assertTrue(extracted.text.contains("Research notes from ACI archive"))
            assertTrue(extracted.text.contains("Visible archive page"))
            assertTrue(!extracted.text.contains("hidden-token"))
            assertTrue(!extracted.text.contains("must-not-be-indexed"))
            assertTrue(!extracted.text.contains("binary/image.bin"))
        } finally {
            file.delete()
        }
    }


    @Test
    fun localArchiveStagingIndexesZipAndRemovalDeletesPrivateSidecars() = runTest {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val repository = com.example.core.data.LocalFileRepository(context)
        repository.clearAll()
        val source = java.io.File(context.cacheDir, "aci-archive-source.zip")
        java.util.zip.ZipOutputStream(source.outputStream()).use { zip ->
            zip.putNextEntry(java.util.zip.ZipEntry("docs/plan.md"))
            zip.write("A unique quantum garden project plan".toByteArray())
            zip.closeEntry()
        }

        val staged = repository.stageUris(listOf(android.net.Uri.fromFile(source))).getOrThrow().single()
        val archived = java.io.File(requireNotNull(android.net.Uri.parse(staged.uriString).path))
        val textSidecar = java.io.File(archived.parentFile, archived.name + ".acitext")
        val signalSidecar = java.io.File(archived.parentFile, archived.name + ".acisig")

        assertTrue(archived.exists())
        assertTrue(textSidecar.exists())
        assertTrue(signalSidecar.exists())
        assertTrue(repository.searchLocalKnowledge("quantum garden").any { it.fileName == staged.displayName })

        repository.removeFile(staged.id)
        assertTrue(!archived.exists())
        assertTrue(!textSidecar.exists())
        assertTrue(!signalSidecar.exists())
        source.delete()
    }


    @Test
    fun zipExtractionReportsTextTruncationInsteadOfSilentlyClaimingCompleteness() {
        val file = java.io.File.createTempFile("aci-large-archive-", ".zip")
        try {
            java.util.zip.ZipOutputStream(file.outputStream()).use { zip ->
                zip.putNextEntry(java.util.zip.ZipEntry("large-notes.txt"))
                zip.write("x".repeat(250_000).toByteArray())
                zip.closeEntry()
            }

            val extracted = com.example.core.data.LocalFileTextExtractor.extract(file, "application/zip")

            assertTrue(extracted.truncated)
            assertEquals(240_000, extracted.text.length)
        } finally {
            file.delete()
        }
    }


    @Test
    fun localSearchReturnsSeveralDistantRelevantPassagesFromOneFile() = runTest {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val repository = com.example.core.data.LocalFileRepository(context)
        repository.clearAll()
        val source = java.io.File(context.cacheDir, "aci-multi-passage.txt")
        source.writeText(
            "Nebula observations describe a new star field. " +
                "background details ".repeat(180) +
                "The orchard survey records seasonal fruit yields."
        )

        val staged = repository.stageUris(listOf(android.net.Uri.fromFile(source))).getOrThrow().single()
        val match = repository.searchLocalKnowledge("nebula orchard", onlyFileNames = setOf(staged.displayName)).single()

        assertTrue(match.snippet.contains("Nebula observations"))
        assertTrue(match.snippet.contains("orchard survey"))
        assertTrue(match.snippet.contains("…"))

        repository.removeFile(staged.id)
        source.delete()
    }


    @Test
    fun downloadedFileStagingCreatesAndCleansBothLocalSidecars() = runTest {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val repository = com.example.core.data.LocalFileRepository(context)
        repository.clearAll()

        val staged = repository.stageDownloadedFile(
            displayName = "downloaded-notes.txt",
            mimeType = "text/plain",
            bytes = "Downloaded ACI knowledge artifact".toByteArray()
        ).getOrThrow()
        val archived = java.io.File(requireNotNull(android.net.Uri.parse(staged.uriString).path))
        val textSidecar = java.io.File(archived.parentFile, archived.name + ".acitext")
        val signalSidecar = java.io.File(archived.parentFile, archived.name + ".acisig")

        assertTrue(archived.exists())
        assertTrue(textSidecar.exists())
        assertTrue(signalSidecar.exists())

        repository.removeFile(staged.id)
        assertTrue(!archived.exists())
        assertTrue(!textSidecar.exists())
        assertTrue(!signalSidecar.exists())
    }


    @Test
    fun localTextExtractorReadsOpenDocumentContentXml() {
        val file = java.io.File.createTempFile("aci-open-document-", ".odt")
        try {
            java.util.zip.ZipOutputStream(file.outputStream()).use { zip ->
                zip.putNextEntry(java.util.zip.ZipEntry("mimetype"))
                zip.write("application/vnd.oasis.opendocument.text".toByteArray())
                zip.closeEntry()
                zip.putNextEntry(java.util.zip.ZipEntry("content.xml"))
                zip.write("<office:document><text:p>OpenDocument knowledge text</text:p></office:document>".toByteArray())
                zip.closeEntry()
            }

            val extracted = com.example.core.data.LocalFileTextExtractor.extract(file, "application/vnd.oasis.opendocument.text")

            assertEquals("odt", extracted.format)
            assertTrue(extracted.text.contains("OpenDocument knowledge text"))
        } finally {
            file.delete()
        }
    }

    @Test
    fun localTextExtractorReadsEpubChapterTextAndRemovesActiveMarkup() {
        val file = java.io.File.createTempFile("aci-ebook-", ".epub")
        try {
            java.util.zip.ZipOutputStream(file.outputStream()).use { zip ->
                zip.putNextEntry(java.util.zip.ZipEntry("OEBPS/chapter.xhtml"))
                zip.write("<html><script>private-script</script><body><p>EPUB chapter knowledge</p></body></html>".toByteArray())
                zip.closeEntry()
            }

            val extracted = com.example.core.data.LocalFileTextExtractor.extract(file, "application/epub+zip")

            assertEquals("epub", extracted.format)
            assertTrue(extracted.text.contains("EPUB chapter knowledge"))
            assertTrue(!extracted.text.contains("private-script"))
        } finally {
            file.delete()
        }
    }


    @Test
    fun zipExtractionBoundsExpandedBinaryEntriesEvenWhenTheyAreNotIndexed() {
        val file = java.io.File.createTempFile("aci-zip-bomb-guard-", ".zip")
        try {
            java.util.zip.ZipOutputStream(file.outputStream()).use { zip ->
                zip.putNextEntry(java.util.zip.ZipEntry("assets/large-image.bin"))
                zip.write(ByteArray(9 * 1024 * 1024))
                zip.closeEntry()
            }

            var rejected = false
            try {
                com.example.core.data.LocalFileTextExtractor.extract(file, "application/zip")
            } catch (_: IllegalArgumentException) {
                rejected = true
            }
            assertTrue(rejected)
        } finally {
            file.delete()
        }
    }

    @Test
    fun localTextExtractorRejectsEmptyOrMalformedArchiveBounds() {
        val file = java.io.File.createTempFile("aci-malformed-", ".zip")
        try {
            file.writeBytes(byteArrayOf(0x50, 0x4b, 0x03, 0x04))
            var rejected = false
            try {
                com.example.core.data.LocalFileTextExtractor.extract(file, "application/zip")
            } catch (_: IllegalArgumentException) {
                rejected = true
            }
            assertTrue(rejected)
        } finally {
            file.delete()
        }
    }


    @Test
    fun taskJournalPersistsProgressAndMarksInterruptedWorkAfterRestart() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        context.getSharedPreferences("aci_task_journal_v1", Context.MODE_PRIVATE).edit().clear().commit()

        val firstProcess = TaskTracker(context)
        val id = firstProcess.startTask("Index files", "Reading local documents")
        firstProcess.updateProgress(id, 0.42f, "Indexed 12 of 28 files")

        val afterRestart = TaskTracker(context)
        val recovered = afterRestart.tasks.value.single()

        assertEquals(id, recovered.id)
        assertEquals(TaskStatus.Failed, recovered.status)
        assertEquals(0.42f, recovered.progress!!, 0.001f)
        assertTrue(recovered.detail.contains("Interrupted when ACI stopped."))
        assertTrue(recovered.detail.contains("Indexed 12 of 28 files"))
    }

    @Test
    fun taskJournalPersistsCompletionAndKeepsOnlyTwentyRecentTasks() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        context.getSharedPreferences("aci_task_journal_v1", Context.MODE_PRIVATE).edit().clear().commit()

        val tracker = TaskTracker(context)
        val completedId = tracker.startTask("Completed task", "Starting")
        tracker.completeTask(completedId, "Finished successfully")
        repeat(24) { tracker.startTask("Task $it", "Queued") }

        val restored = TaskTracker(context).tasks.value
        assertEquals(20, restored.size)
        assertTrue(restored.none { it.id == completedId })
        assertTrue(restored.all { it.status == TaskStatus.Failed || it.status == TaskStatus.Running })
    }



    @Test
    fun localTextExtractorReadsRtfFormattingUnicodeAndWindows1252Text() {
        val file = java.io.File.createTempFile("aci-rich-text-", ".rtf")
        try {
            file.writeText(
                """{\rtf1\ansi{\fonttbl{\f0 Arial;}}\b ACI knowledge\b0\par Caf\'e9 and \u9731? snowman\emdash done{\pict\pngblip ignored-binary-content}\bin4 JUNKafter-binary}""",
                Charsets.UTF_8
            )

            val extracted = com.example.core.data.LocalFileTextExtractor.extract(file, "application/rtf")

            assertEquals("rtf", extracted.format)
            assertTrue(extracted.text.contains("ACI knowledge"))
            assertTrue(extracted.text.contains("Café"))
            assertTrue(extracted.text.contains("☃ snowman—done"))
            assertTrue(!extracted.text.contains("Arial"))
            assertTrue(!extracted.text.contains("ignored-binary-content"))
            assertTrue(!extracted.text.contains("JUNK"))
            assertTrue(extracted.text.contains("after-binary"))
        } finally {
            file.delete()
        }
    }



    @Test
    fun taskJournalClearCompletedPreservesFailedTasks() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        context.getSharedPreferences("aci_task_journal_v1", Context.MODE_PRIVATE).edit().clear().commit()
        val tracker = TaskTracker(context)
        val completedId = tracker.startTask("Completed", "working")
        tracker.completeTask(completedId, "done")
        val failedId = tracker.startTask("Failed", "working")
        tracker.failTask(failedId, "interrupted")
        tracker.clearCompleted()
        val remaining = tracker.tasks.value
        assertTrue(remaining.none { it.id == completedId })
        assertTrue(remaining.any { it.id == failedId && it.status == TaskStatus.Failed })
    }
}
