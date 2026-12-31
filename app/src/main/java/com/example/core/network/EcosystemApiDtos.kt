package com.example.core.network

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

@JsonClass(generateAdapter = true)
data class OpenSourceDescriptorDto(
    val id: String = "",
    val name: String = "",
    val categories: List<String> = emptyList(),
    @Json(name = "zero_cost") val zeroCost: Boolean = true,
    @Json(name = "requires_key") val requiresKey: Boolean = false,
    val host: String = "",
    @Json(name = "reliability_score") val reliabilityScore: Int = 0,
    @Json(name = "evidence_class") val evidenceClass: String = ""
)

@JsonClass(generateAdapter = true)
data class ResearchSourcesResponseDto(
    @Json(name = "zero_cost_only") val zeroCostOnly: Boolean = true,
    @Json(name = "total_sources") val totalSources: Int = 0,
    val sources: List<OpenSourceDescriptorDto> = emptyList()
)

@JsonClass(generateAdapter = true)
data class ResearchQueryRequestDto(
    val query: String,
    @Json(name = "max_items") val maxItems: Int = 10,
    @Json(name = "bypass_cache") val bypassCache: Boolean = false
)

@JsonClass(generateAdapter = true)
data class ResearchFindingDto(
    val id: String = "",
    val title: String = "",
    val summary: String = "",
    @Json(name = "source_id") val sourceId: String = "",
    @Json(name = "source_name") val sourceName: String = "",
    @Json(name = "source_url") val sourceUrl: String = "",
    @Json(name = "evidence_class") val evidenceClass: String = "",
    @Json(name = "reliability_score") val reliabilityScore: Int = 0,
    @Json(name = "freshness_status") val freshnessStatus: String = ""
)

@JsonClass(generateAdapter = true)
data class ResearchQueryResponseDto(
    val query: String = "",
    @Json(name = "generated_at") val generatedAt: String = "",
    val cached: Boolean = false,
    val findings: List<ResearchFindingDto> = emptyList(),
    @Json(name = "knowledge_gaps") val knowledgeGaps: List<String> = emptyList(),
    val disclosure: String = ""
)

@JsonClass(generateAdapter = true)
data class ScienceEvaluateRequestDto(
    val operation: String,
    val expression: String? = null,
    @Json(name = "frequency_hz") val frequencyHz: Double? = null,
    @Json(name = "harmonics_count") val harmonicsCount: Int? = null,
    val value: Double? = null,
    @Json(name = "from_unit") val fromUnit: String? = null,
    @Json(name = "to_unit") val toUnit: String? = null
)

@JsonClass(generateAdapter = true)
data class MediaPlanRequestDto(
    val mode: String,
    val title: String? = null,
    val concept: String? = null,
    @Json(name = "scene_count") val sceneCount: Int? = null,
    val root: String? = null,
    val scale: String? = null,
    val bpm: Int? = null,
    val bars: Int? = null,
    val script: String? = null,
    @Json(name = "duration_seconds") val durationSeconds: Int? = null,
    @Json(name = "scene_length_seconds") val sceneLengthSeconds: Int? = null,
    @Json(name = "frame_rate") val frameRate: Int? = null,
    @Json(name = "voice_mode") val voiceMode: String? = null,
    @Json(name = "speech_rate_wpm") val speechRateWpm: Int? = null
)

@JsonClass(generateAdapter = true)
data class EngineeringSpecialistDto(
    val id: String = "",
    val domain: String = "",
    @Json(name = "execution_mode") val executionMode: String = "",
    @Json(name = "backed_by_modules") val backedByModules: List<String> = emptyList(),
    val description: String = ""
)

@JsonClass(generateAdapter = true)
data class EngineeringSpecialistsListResponseDto(
    val count: Int = 0,
    val specialists: List<EngineeringSpecialistDto> = emptyList(),
    @Json(name = "honest_disclosure") val honestDisclosure: String = ""
)

@JsonClass(generateAdapter = true)
data class EngineeringSpecialistsRunRequestDto(
    val goal: String
)

@JsonClass(generateAdapter = true)
data class SpecialistFindingDto(
    val specialistId: String = "",
    val domain: String = "",
    @Json(name = "execution_mode") val executionMode: String = "",
    val status: String = "ok",
    val summary: String = ""
)

@JsonClass(generateAdapter = true)
data class EngineeringSpecialistsRunResponseDto(
    val goal: String = "",
    val complexity: String = "",
    val selectedSpecialistIds: List<String> = emptyList(),
    val findings: List<SpecialistFindingDto> = emptyList(),
    @Json(name = "honest_disclosure") val honestDisclosure: String = ""
)

@JsonClass(generateAdapter = true)
data class ProjectScaffoldRequestDto(
    val name: String,
    val goal: String,
    val template: String
)

@JsonClass(generateAdapter = true)
data class ScaffoldedFileDto(
    val path: String = "",
    val role: String = "",
    val bytes: Int = 0
)

@JsonClass(generateAdapter = true)
data class ProjectScaffoldResponseDto(
    val projectName: String = "",
    val slug: String = "",
    val template: String = "",
    val version: String = "",
    val requirements: List<String> = emptyList(),
    val files: List<ScaffoldedFileDto> = emptyList(),
    val totalBytes: Int = 0,
    val verificationSteps: List<String> = emptyList(),
    @Json(name = "publication_requires_approval") val publicationRequiresApproval: Boolean = true,
    @Json(name = "honest_disclosure") val honestDisclosure: String = ""
)

@JsonClass(generateAdapter = true)
data class ReasoningAnalyzeRequestDto(
    val operation: String,
    val goal: String? = null,
    val text: String? = null,
    val plan: String? = null,
    val prior: Double? = null,
    val sensitivity: Double? = null,
    @Json(name = "false_positive_rate") val falsePositiveRate: Double? = null
)
