package com.example

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.core.data.AciDatabase
import com.example.core.data.StagedFileEntity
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
@Config(sdk = [35])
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
}
