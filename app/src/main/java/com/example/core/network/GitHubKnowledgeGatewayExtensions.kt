package com.example.core.network

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import retrofit2.Response

private suspend inline fun <T> BackendGateway.executeGitHubKnowledgeProtected(
    rawUrl: String,
    timeoutSeconds: Int,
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
        val response = block(createApi(validation.getOrThrow(), timeoutSeconds.coerceAtLeast(15)))
        val body = response.body()
        if (response.isSuccessful && body != null) Result.success(body)
        else Result.failure(handleProtectedFailure(response))
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        Result.failure(error)
    }
}

suspend fun BackendGateway.listGitHubKnowledge(
    rawUrl: String,
    timeoutSeconds: Int
): Result<GitHubKnowledgeListResponse> =
    executeGitHubKnowledgeProtected(rawUrl, timeoutSeconds) { it.listGitHubKnowledge() }

suspend fun BackendGateway.readGitHubKnowledge(
    rawUrl: String,
    timeoutSeconds: Int,
    path: String
): Result<GitHubKnowledgeReadResponse> =
    executeGitHubKnowledgeProtected(rawUrl, timeoutSeconds) { it.readGitHubKnowledge(path) }

suspend fun BackendGateway.writeGitHubKnowledge(
    rawUrl: String,
    timeoutSeconds: Int,
    path: String,
    content: String,
    expectedSha: String? = null
): Result<GitHubKnowledgeWriteResponse> =
    executeGitHubKnowledgeProtected(rawUrl, timeoutSeconds) {
        it.writeGitHubKnowledge(GitHubKnowledgeWriteRequest(path, content, expectedSha))
    }
