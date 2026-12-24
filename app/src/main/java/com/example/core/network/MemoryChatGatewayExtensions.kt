package com.example.core.network

import com.example.core.model.ChatSourceCitation
import com.example.core.model.ChatUsageMetrics
import com.example.core.model.ConversationSummary
import com.example.core.model.ConversationTurn
import com.example.core.model.KnowledgeFreshnessState
import com.example.core.model.MemoryVerificationState
import com.example.core.model.PersistentMemoryItem
import com.example.core.model.PersistentMemoryType
import com.example.core.model.TurnEvalSummary
import com.example.core.model.TurnRole
import com.example.core.model.TurnStatus
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import retrofit2.Response

private suspend inline fun <T> BackendGateway.executeMemoryProtected(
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
        val response = block(createApi(validation.getOrThrow(), timeoutSeconds))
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

private fun ConversationSummaryDto.toModel(): ConversationSummary = ConversationSummary(
    id = id,
    title = title?.takeIf { it.isNotBlank() } ?: "Conversation",
    defaultModel = defaultModel,
    turnCount = turnCount,
    lastMessagePreview = lastMessagePreview,
    archived = archivedAt != null,
    updatedAtMillis = updatedAt
)

private fun SelfEvaluationDto.toModel(): TurnEvalSummary = TurnEvalSummary(
    overallScore = overallScore,
    verdict = verdict,
    flags = flags,
    issues = issues,
    linkedProposalId = linkedProposalId
)

private fun MemoryItemDto.toModel(): PersistentMemoryItem = PersistentMemoryItem(
    id = id,
    memoryType = PersistentMemoryType.entries.firstOrNull { it.apiValue == memoryType }
        ?: PersistentMemoryType.ProjectKnowledge,
    title = title,
    content = content,
    sourceType = sourceType,
    sourceRef = sourceRef,
    sourceUrl = sourceUrl,
    confidence = confidence.coerceIn(0, 100),
    verificationStatus = MemoryVerificationState.entries.firstOrNull { it.apiValue == verificationStatus }
        ?: MemoryVerificationState.Unverified,
    freshnessStatus = KnowledgeFreshnessState.fromApi(freshnessStatus),
    publishedAtMillis = publishedAt,
    retrievedAtMillis = retrievedAt,
    lastVerifiedAtMillis = lastVerifiedAt,
    expiresAtMillis = expiresAt,
    revisionNumber = revisionNumber.coerceAtLeast(1),
    lastRefreshError = lastRefreshError,
    tags = tags,
    updatedAtMillis = updatedAt,
    syncedWithCloud = true
)

suspend fun BackendGateway.listConversations(
    rawUrl: String,
    timeoutSeconds: Int,
    query: String? = null,
    includeArchived: Boolean = false
): Result<List<ConversationSummary>> = executeMemoryProtected(rawUrl, timeoutSeconds) { api ->
    api.listConversations(
        query = query?.trim()?.takeIf { it.isNotEmpty() },
        includeArchived = if (includeArchived) true else null
    )
}.map { resp ->
    resp.conversations.map { it.toModel() }
}

data class ConversationTurnsPayload(
    val conversation: ConversationSummary,
    val turns: List<ConversationTurn>
)

suspend fun BackendGateway.fetchConversationTurns(
    rawUrl: String,
    timeoutSeconds: Int,
    conversationId: String
): Result<ConversationTurnsPayload> = executeMemoryProtected(rawUrl, timeoutSeconds) { api ->
    api.getConversationTurns(conversationId)
}.map { resp ->
    val conv = resp.conversation.toModel()
    val turns = resp.turns.map { dto ->
        val role = when (dto.role.lowercase()) {
            "user" -> TurnRole.User
            "model", "assistant" -> TurnRole.Assistant
            else -> TurnRole.SystemNotice
        }
        ConversationTurn(
            id = dto.id,
            role = role,
            content = dto.content,
            timestampMillis = dto.createdAt,
            status = TurnStatus.Delivered,
            conversationId = conv.id,
            clientMessageId = dto.clientMessageId,
            model = dto.model,
            usage = dto.usage?.let {
                ChatUsageMetrics(
                    promptTokens = it.promptTokens,
                    candidatesTokens = it.candidatesTokens,
                    totalTokens = it.totalTokens
                )
            },
            latencyMs = dto.latencyMs,
            sources = dto.sources.map { s ->
                ChatSourceCitation(
                    sourceType = s.sourceType,
                    driveSlotIndex = s.driveSlotIndex,
                    driveFileId = s.driveFileId,
                    fileName = s.fileName,
                    mimeType = s.mimeType,
                    groundingMode = s.groundingMode,
                    excerptPreview = s.excerptPreview
                )
            },
            evaluation = dto.selfEvaluation?.toModel()
        )
    }
    ConversationTurnsPayload(conversation = conv, turns = turns)
}

suspend fun BackendGateway.updateConversationMeta(
    rawUrl: String,
    timeoutSeconds: Int,
    conversationId: String,
    title: String? = null,
    archived: Boolean? = null
): Result<ConversationSummary> = executeMemoryProtected(rawUrl, timeoutSeconds) { api ->
    api.updateConversation(
        conversationId = conversationId,
        request = UpdateConversationRequest(title = title, archived = archived)
    )
}.map { it.conversation.toModel() }

suspend fun BackendGateway.deleteRemoteConversation(
    rawUrl: String,
    timeoutSeconds: Int,
    conversationId: String
): Result<Boolean> = executeMemoryProtected(rawUrl, timeoutSeconds) { api ->
    api.deleteConversation(conversationId)
}.map { it.deleted }

suspend fun BackendGateway.listRemoteMemoryItems(
    rawUrl: String,
    timeoutSeconds: Int,
    memoryType: PersistentMemoryType? = null,
    query: String? = null
): Result<List<PersistentMemoryItem>> = executeMemoryProtected(rawUrl, timeoutSeconds) { api ->
    api.listMemoryItems(
        type = memoryType?.apiValue,
        query = query?.trim()?.takeIf { it.isNotEmpty() }
    )
}.map { resp -> resp.items.map { it.toModel() } }

suspend fun BackendGateway.createRemoteMemoryItem(
    rawUrl: String,
    timeoutSeconds: Int,
    memoryType: PersistentMemoryType,
    title: String,
    content: String,
    sourceRef: String? = null,
    confidence: Int = 70,
    verificationStatus: MemoryVerificationState = MemoryVerificationState.Unverified,
    tags: List<String> = emptyList()
): Result<PersistentMemoryItem> = executeMemoryProtected(rawUrl, timeoutSeconds) { api ->
    api.createMemoryItem(
        CreateMemoryItemRequest(
            memoryType = memoryType.apiValue,
            title = title.trim(),
            content = content.trim(),
            sourceType = "owner_input",
            sourceRef = sourceRef?.trim()?.takeIf { it.isNotEmpty() },
            confidence = confidence.coerceIn(0, 100),
            verificationStatus = verificationStatus.apiValue,
            tags = tags
        )
    )
}.map { it.item.toModel() }

suspend fun BackendGateway.updateRemoteMemoryItem(
    rawUrl: String,
    timeoutSeconds: Int,
    itemId: String,
    title: String? = null,
    content: String? = null,
    confidence: Int? = null,
    verificationStatus: MemoryVerificationState? = null,
    tags: List<String>? = null
): Result<PersistentMemoryItem> = executeMemoryProtected(rawUrl, timeoutSeconds) { api ->
    api.updateMemoryItem(
        itemId = itemId,
        request = UpdateMemoryItemRequest(
            title = title,
            content = content,
            confidence = confidence,
            verificationStatus = verificationStatus?.apiValue,
            tags = tags
        )
    )
}.map { it.item.toModel() }

suspend fun BackendGateway.archiveRemoteMemoryItem(
    rawUrl: String,
    timeoutSeconds: Int,
    itemId: String
): Result<Boolean> = executeMemoryProtected(rawUrl, timeoutSeconds) { api ->
    api.archiveMemoryItem(itemId)
}.map { it.archived }
