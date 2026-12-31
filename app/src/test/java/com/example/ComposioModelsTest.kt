package com.example

import com.example.core.network.ComposioAccountsListResponseDto
import com.example.core.network.ComposioAuditListResponseDto
import com.example.core.network.ComposioDiscoverResponseDto
import com.example.core.network.ComposioStatusResponseDto
import com.example.core.network.ComposioSyncResponseDto
import com.example.core.network.ComposioToolkitDetailResponseDto
import com.example.core.network.ComposioToolkitsPageResponseDto
import com.squareup.moshi.Moshi
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ComposioModelsTest {
    private val moshi: Moshi = Moshi.Builder()
        .addLast(KotlinJsonAdapterFactory())
        .build()

    @Test
    fun parsesStatusAndPartialSyncResponse() {
        val statusJson = """
            {
              "configured": true,
              "api_version": "v3",
              "auto_connect_enabled": false,
              "google_drive_affected": false,
              "counts": {
                "toolkits_total": 120,
                "tools_total": 2400,
                "connected_accounts_total": 1,
                "active_accounts_total": 1
              }
            }
        """.trimIndent()
        val status = moshi.adapter(ComposioStatusResponseDto::class.java).fromJson(statusJson)
        assertNotNull(status)
        assertTrue(status!!.configured)
        assertFalse(status.autoConnectEnabled)
        assertFalse(status.googleDriveAffected)
        assertEquals(120, status.counts.toolkitsTotal)
        assertEquals(2400, status.counts.toolsTotal)

        val syncJson = """
            {
              "sync_run_id": "csync_1",
              "status": "partial",
              "complete": false,
              "next_cursor": "abc123",
              "toolkits_stored": 50,
              "actions_stored": 0,
              "pages_processed": 1,
              "error_count": 0
            }
        """.trimIndent()
        val sync = moshi.adapter(ComposioSyncResponseDto::class.java).fromJson(syncJson)
        assertNotNull(sync)
        assertEquals("partial", sync!!.status)
        assertFalse(sync.complete)
        assertEquals("abc123", sync.nextCursor)
    }

    @Test
    fun parsesToolkitsDetailDiscoverAccountsAndAudit() {
        val pageJson = """
            {
              "items": [
                {
                  "slug": "googlesheets",
                  "name": "Google Sheets",
                  "tools_count": 42,
                  "account_status": "not_connected"
                }
              ],
              "total": 2000,
              "limit": 30,
              "offset": 0,
              "has_more": true
            }
        """.trimIndent()
        val page = moshi.adapter(ComposioToolkitsPageResponseDto::class.java).fromJson(pageJson)
        assertNotNull(page)
        assertTrue(page!!.hasMore)
        assertEquals("googlesheets", page.items.first().slug)

        val detailJson = """
            {
              "toolkit": { "slug": "slack", "name": "Slack", "tools_count": 2 },
              "tools": [
                {
                  "slug": "SLACK_SEND_MESSAGE",
                  "toolkit_slug": "slack",
                  "name": "Send Message",
                  "required_params": ["channel", "text"],
                  "risk_level": "financial_or_external_send"
                }
              ],
              "tools_total": 2,
              "has_more": false
            }
        """.trimIndent()
        val detail = moshi.adapter(ComposioToolkitDetailResponseDto::class.java).fromJson(detailJson)
        assertNotNull(detail)
        assertEquals("financial_or_external_send", detail!!.tools.first().riskLevel)

        val discoverJson = """
            {
              "query": "update a spreadsheet",
              "matching_actions": [
                {
                  "slug": "GOOGLESHEETS_APPEND_VALUES",
                  "toolkit_slug": "googlesheets",
                  "name": "Append Rows",
                  "risk_level": "write",
                  "authorization_required": true,
                  "approval_required": true,
                  "required_params": ["spreadsheet_id", "range", "values"]
                }
              ]
            }
        """.trimIndent()
        val discover = moshi.adapter(ComposioDiscoverResponseDto::class.java).fromJson(discoverJson)
        assertNotNull(discover)
        assertTrue(discover!!.matchingActions.first().approvalRequired)

        val accounts = moshi.adapter(ComposioAccountsListResponseDto::class.java)
            .fromJson("""{"items":[{"id":"cacc_1","toolkit_slug":"slack","status":"connected"}],"total":1}""")
        assertEquals("connected", accounts?.items?.first()?.status)

        val audit = moshi.adapter(ComposioAuditListResponseDto::class.java)
            .fromJson("""{"items":[{"id":"caud_1","tool_slug":"SLACK_SEND_MESSAGE","toolkit_slug":"slack","status":"blocked_approval","risk_level":"financial_or_external_send"}],"total":1}""")
        assertEquals("blocked_approval", audit?.items?.first()?.status)
    }
}
