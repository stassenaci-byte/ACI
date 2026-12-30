package com.example

import com.example.core.network.EngineeringSpecialistsListResponseDto
import com.example.core.network.ProjectScaffoldResponseDto
import com.example.core.network.ResearchSourcesResponseDto
import com.example.ui.IntelligenceHubState
import com.example.ui.IntelligenceHubTab
import com.squareup.moshi.Moshi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class IntelligenceHubTest {

    private val moshi = Moshi.Builder().build()

    @Test
    fun intelligenceHubTabsHaveUniqueLabelsAndTags() {
        val tabs = IntelligenceHubTab.entries
        assertEquals(7, tabs.size)
        assertEquals(7, tabs.map { it.label }.toSet().size)
        assertEquals(7, tabs.map { it.testTag }.toSet().size)
    }

    @Test
    fun intelligenceHubDefaultStateIsSafeAndUsable() {
        val state = IntelligenceHubState()
        assertEquals(IntelligenceHubTab.SOURCES, state.selectedTab)
        assertTrue(state.scienceExpression.isNotBlank())
        assertEquals("440", state.scienceFrequencyHz)
        assertEquals("cloudflare_worker_api", state.scaffoldTemplate)
    }

    @Test
    fun researchSourcesDtoParsesZeroCostKeylessList() {
        val itemsJson = (1..27).joinToString(",") { idx ->
            """{"id":"src_$idx","name":"Source $idx","categories":["general"],"zero_cost":true,"requires_key":false,"host":"example$idx.org","reliability_score":80,"evidence_class":"reference"}"""
        }
        val json = """{"zero_cost_only":true,"total_sources":27,"sources":[$itemsJson]}"""
        val adapter = moshi.adapter(ResearchSourcesResponseDto::class.java)
        val parsed = adapter.fromJson(json)
        assertNotNull(parsed)
        assertTrue(parsed!!.zeroCostOnly)
        assertEquals(27, parsed.totalSources)
        assertEquals(27, parsed.sources.size)
        assertTrue(parsed.sources.all { it.zeroCost && !it.requiresKey })
    }

    @Test
    fun specialistsDtoParsesHonestExecutionMode() {
        val itemsJson = (1..15).joinToString(",") { idx ->
            """{"id":"spec_$idx","domain":"Domain $idx","execution_mode":"deterministic_module","backed_by_modules":["mod.ts"],"description":"Checks $idx"}"""
        }
        val json = """{"count":15,"specialists":[$itemsJson],"honest_disclosure":"Coordinated modules"}"""
        val adapter = moshi.adapter(EngineeringSpecialistsListResponseDto::class.java)
        val parsed = adapter.fromJson(json)
        assertNotNull(parsed)
        assertEquals(15, parsed!!.count)
        assertEquals(15, parsed.specialists.size)
        assertEquals("Coordinated modules", parsed.honestDisclosure)
    }

    @Test
    fun scaffoldResponseDtoRequiresOwnerApprovalForPublication() {
        val json = """
            {
              "projectName": "Task Pulse",
              "slug": "task-pulse",
              "template": "cloudflare_worker_api",
              "version": "1.0.0",
              "requirements": ["Req 1"],
              "files": [{"path": "src/index.ts", "role": "source", "bytes": 512}],
              "totalBytes": 512,
              "verificationSteps": ["npm test"],
              "publication_requires_approval": true,
              "honest_disclosure": "Starter scaffold only."
            }
        """.trimIndent()
        val adapter = moshi.adapter(ProjectScaffoldResponseDto::class.java)
        val parsed = adapter.fromJson(json)
        assertNotNull(parsed)
        assertTrue(parsed!!.publicationRequiresApproval)
        assertEquals(1, parsed.files.size)
        assertEquals("task-pulse", parsed.slug)
    }
}
