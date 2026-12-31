package com.example

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.core.data.AciDatabase
import com.example.core.data.StagedFileEntity
import com.example.core.data.TaskTracker
import com.example.core.model.BackendConnectionState
import com.example.core.model.FileSyncState
import com.example.core.model.TaskStatus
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

}
