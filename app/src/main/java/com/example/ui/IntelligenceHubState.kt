package com.example.ui

import com.example.core.network.EngineeringSpecialistDto
import com.example.core.network.EngineeringSpecialistsRunResponseDto
import com.example.core.network.OpenSourceDescriptorDto
import com.example.core.network.ProjectScaffoldResponseDto
import com.example.core.network.ResearchQueryResponseDto

enum class IntelligenceHubTab(val label: String, val testTag: String) {
    SOURCES("Sources", "hub_tab_sources"),
    RESEARCH("Research", "hub_tab_research"),
    REASON("Reason", "hub_tab_reason"),
    SCIENCE("Math & Freq", "hub_tab_science"),
    MEDIA("Media", "hub_tab_media"),
    SPECIALISTS("Specialists", "hub_tab_specialists"),
    SCAFFOLDER("Scaffolder", "hub_tab_scaffolder")
}

data class IntelligenceHubState(
    val selectedTab: IntelligenceHubTab = IntelligenceHubTab.SOURCES,
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
    val sources: List<OpenSourceDescriptorDto> = emptyList(),
    val sourcesCount: Int = 0,
    val researchQuery: String = "",
    val researchResult: ResearchQueryResponseDto? = null,
    val reasoningInput: String = "We already spent weeks on this, so we can't quit now — experts say it is guaranteed to win.",
    val bayesPrior: String = "0.10",
    val bayesSensitivity: String = "0.90",
    val bayesFalsePositive: String = "0.08",
    val reasoningOutput: String? = null,
    val scienceExpression: String = "2 + 3 * (4 ^ 2) - sqrt(16)",
    val scienceFrequencyHz: String = "440",
    val scienceOutput: String? = null,
    val mediaTitle: String = "ACI Short Film Concept",
    val mediaConcept: String = "An engineer builds a zero-cost research workstation.",
    val mediaOutput: String? = null,
    val specialists: List<EngineeringSpecialistDto> = emptyList(),
    val specialistsDisclosure: String = "",
    val specialistGoal: String = "Audit Android Retrofit security and backend test coverage",
    val specialistRunResult: EngineeringSpecialistsRunResponseDto? = null,
    val scaffoldName: String = "Task Pulse",
    val scaffoldGoal: String = "Track engineering tasks cleanly with automated tests",
    val scaffoldTemplate: String = "cloudflare_worker_api",
    val scaffoldResult: ProjectScaffoldResponseDto? = null
)
