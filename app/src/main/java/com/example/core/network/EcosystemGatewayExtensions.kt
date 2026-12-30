package com.example.core.network

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import retrofit2.Response

private suspend inline fun <T> BackendGateway.executeEcosystemProtected(
    rawUrl: String,
    timeoutSeconds: Int = 35,
    crossinline block: suspend (AciBackendApi) -> Response<T>
): Result<T> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
    }
    sessionStore?.hydrateCacheIfNeeded()
    try {
        val response = block(createApi(validation.getOrThrow(), timeoutSeconds.coerceAtLeast(30)))
        val body = response.body()
        if (response.isSuccessful && body != null) {
            Result.success(body)
        } else {
            Result.failure(handleProtectedFailure(response))
        }
    } catch (ce: CancellationException) {
        throw ce
    } catch (ex: Exception) {
        Result.failure(ex)
    }
}

suspend fun BackendGateway.fetchResearchSources(rawUrl: String): Result<ResearchSourcesResponseDto> =
    executeEcosystemProtected(rawUrl) { it.getResearchSources() }

suspend fun BackendGateway.runDeepResearch(
    rawUrl: String,
    query: String,
    maxItems: Int = 10
): Result<ResearchQueryResponseDto> =
    executeEcosystemProtected(rawUrl, timeoutSeconds = 45) {
        it.runResearchQuery(ResearchQueryRequestDto(query = query, maxItems = maxItems))
    }

suspend fun BackendGateway.runScienceAnalysisRaw(
    rawUrl: String,
    request: ScienceEvaluateRequestDto
): Result<String> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
    }
    sessionStore?.hydrateCacheIfNeeded()
    try {
        val response = createApi(validation.getOrThrow(), 30).runScienceAnalyze(request)
        val body = response.body()?.string()
        if (response.isSuccessful && body != null) {
            Result.success(body)
        } else {
            Result.failure(handleProtectedFailure(response))
        }
    } catch (ce: CancellationException) {
        throw ce
    } catch (ex: Exception) {
        Result.failure(ex)
    }
}

suspend fun BackendGateway.runMediaPlanRaw(
    rawUrl: String,
    request: MediaPlanRequestDto
): Result<String> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
    }
    sessionStore?.hydrateCacheIfNeeded()
    try {
        val response = createApi(validation.getOrThrow(), 30).runMediaPlan(request)
        val body = response.body()?.string()
        if (response.isSuccessful && body != null) {
            Result.success(body)
        } else {
            Result.failure(handleProtectedFailure(response))
        }
    } catch (ce: CancellationException) {
        throw ce
    } catch (ex: Exception) {
        Result.failure(ex)
    }
}

suspend fun BackendGateway.fetchEngineeringSpecialists(
    rawUrl: String
): Result<EngineeringSpecialistsListResponseDto> =
    executeEcosystemProtected(rawUrl) { it.getEngineeringSpecialists() }

suspend fun BackendGateway.runEngineeringSpecialists(
    rawUrl: String,
    goal: String
): Result<EngineeringSpecialistsRunResponseDto> =
    executeEcosystemProtected(rawUrl) {
        it.runEngineeringSpecialists(EngineeringSpecialistsRunRequestDto(goal = goal))
    }

suspend fun BackendGateway.scaffoldProject(
    rawUrl: String,
    name: String,
    goal: String,
    template: String
): Result<ProjectScaffoldResponseDto> =
    executeEcosystemProtected(rawUrl) {
        it.scaffoldProject(ProjectScaffoldRequestDto(name = name, goal = goal, template = template))
    }

suspend fun BackendGateway.runReasoningAnalysisRaw(
    rawUrl: String,
    request: ReasoningAnalyzeRequestDto
): Result<String> = withContext(ioDispatcher) {
    val validation = validateWorkerUrl(rawUrl)
    if (validation.isFailure) {
        return@withContext Result.failure(
            validation.exceptionOrNull() ?: IllegalStateException("Backend not configured")
        )
    }
    sessionStore?.hydrateCacheIfNeeded()
    try {
        val response = createApi(validation.getOrThrow(), 30).runReasoningAnalyze(request)
        val body = response.body()?.string()
        if (response.isSuccessful && body != null) {
            Result.success(body)
        } else {
            Result.failure(handleProtectedFailure(response))
        }
    } catch (ce: CancellationException) {
        throw ce
    } catch (ex: Exception) {
        Result.failure(ex)
    }
}
