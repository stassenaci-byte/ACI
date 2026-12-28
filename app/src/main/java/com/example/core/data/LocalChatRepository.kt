package com.example.core.data

import android.content.Context
import com.example.core.model.ChatRetrievedImage
import com.example.core.model.ChatSourceCitation
import com.example.core.model.ChatToolInvocation
import com.example.core.model.ChatUsageMetrics
import com.example.core.model.ConversationSummary
import com.example.core.model.ConversationTurn
import com.example.core.model.MemoryVerificationState
import com.example.core.model.PersistentMemoryItem
import com.example.core.model.PersistentMemoryType
import com.example.core.model.TurnEvalSummary
import com.example.core.model.TurnRole
import com.example.core.model.TurnStatus
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

class LocalChatRepository(context: Context) {
    private val db = AciDatabase.getInstance(context)
    private val chatDao = db.cachedChatDao()
    private val memoryDao = db.cachedMemoryDao()

    val conversationsFlow: Flow<List<ConversationSummary>> =
        chatDao.observeActiveConversations().map { rows ->
            rows.map { it.toModel() }
        }

    val memoryItemsFlow: Flow<List<PersistentMemoryItem>> =
        memoryDao.observeAll().map { rows ->
            rows.map { it.toModel() }
        }

    suspend fun getMostRecentConversationId(): String? = withContext(Dispatchers.IO) {
        chatDao.getMostRecentConversation()?.id
    }

    suspend fun getTurnsForConversation(conversationId: String): List<ConversationTurn> =
        withContext(Dispatchers.IO) {
            chatDao.getTurnsForConversation(conversationId).map { it.toModel() }
        }

    suspend fun upsertConversationSummary(summary: ConversationSummary) =
        withContext(Dispatchers.IO) {
            chatDao.upsertConversations(listOf(summary.toEntity()))
        }

    suspend fun replaceConversations(summaries: List<ConversationSummary>) =
        withContext(Dispatchers.IO) {
            if (summaries.isNotEmpty()) {
                chatDao.upsertConversations(summaries.map { it.toEntity() })
            }
        }

    suspend fun deleteConversation(conversationId: String) = withContext(Dispatchers.IO) {
        chatDao.deleteTurnsForConversation(conversationId)
        chatDao.deleteConversation(conversationId)
    }

    suspend fun saveLocalTurn(conversationId: String, turn: ConversationTurn) =
        withContext(Dispatchers.IO) {
            chatDao.upsertTurn(turn.toEntity(conversationId))
            val existing = chatDao.getConversation(conversationId)
            val count = chatDao.countTurns(conversationId)
            val preview = turn.content.take(140)
            val title = existing?.title?.takeIf { it.isNotBlank() }
                ?: if (turn.role == TurnRole.User) turn.content.take(80) else "Conversation"
            chatDao.upsertConversations(
                listOf(
                    CachedConversationEntity(
                        id = conversationId,
                        title = title,
                        defaultModel = turn.model ?: existing?.defaultModel,
                        turnCount = count,
                        lastMessagePreview = preview,
                        archived = existing?.archived ?: false,
                        updatedAtMillis = maxOf(existing?.updatedAtMillis ?: 0L, turn.timestampMillis)
                    )
                )
            )
        }

    suspend fun markTurnFailed(
        localId: String,
        errorDetail: String
    ) = withContext(Dispatchers.IO) {
        val allFailed = chatDao.getFailedTurns()
        val already = allFailed.firstOrNull { it.localId == localId }
        if (already != null) {
            chatDao.upsertTurn(already.copy(status = TurnStatus.Failed.name, errorDetail = errorDetail))
        }
    }

    suspend fun promoteConversationId(oldConversationId: String, newConversationId: String) =
        withContext(Dispatchers.IO) {
            if (oldConversationId == newConversationId) return@withContext
            val oldConv = chatDao.getConversation(oldConversationId)
            chatDao.rekeyConversationTurns(oldConversationId, newConversationId)
            if (oldConv != null) {
                chatDao.upsertConversations(listOf(oldConv.copy(id = newConversationId)))
                chatDao.deleteConversation(oldConversationId)
            }
        }

    suspend fun deleteTurnByLocalId(localId: String) = withContext(Dispatchers.IO) {
        chatDao.deleteTurnByLocalId(localId)
    }

    /**
     * Reconciles server turns into the local Room cache without duplicating turns that share
     * a serverTurnId or clientMessageId, while preserving any unsent/failed local turns.
     */
    suspend fun reconcileRemoteTurns(
        conversationId: String,
        remoteTurns: List<ConversationTurn>
    ): List<ConversationTurn> = withContext(Dispatchers.IO) {
        val localExisting = chatDao.getTurnsForConversation(conversationId)
        val remoteServerIds = remoteTurns.mapNotNull { it.id.takeIf(String::isNotBlank) }.toSet()
        val remoteClientMsgIds = remoteTurns.mapNotNull { it.clientMessageId?.takeIf(String::isNotBlank) }.toSet()

        val preservedLocalOnly = localExisting.filter { local ->
            val matchedByServer = local.serverTurnId != null && local.serverTurnId in remoteServerIds
            val matchedByClient = local.clientMessageId != null && local.clientMessageId in remoteClientMsgIds
            val isUnresolvedLocal = local.status == TurnStatus.Failed.name || local.status == TurnStatus.Sending.name
            !matchedByServer && !matchedByClient && isUnresolvedLocal
        }

        val localByServerId = localExisting.mapNotNull { row ->
            row.serverTurnId?.let { it to row }
        }.toMap()
        val localByLocalId = localExisting.associateBy { it.localId }

        val remoteEntities = remoteTurns.map { turn ->
            val matchingLocal = localByServerId[turn.id] ?: localByLocalId[turn.id]
            val mergedImages = if (turn.retrievedImages.isNotEmpty()) {
                turn.retrievedImages
            } else {
                decodeRetrievedImages(matchingLocal?.retrievedImagesJson)
            }
            val mergedTools = if (turn.toolInvocations.isNotEmpty()) {
                turn.toolInvocations
            } else {
                decodeToolInvocations(matchingLocal?.toolInvocationsJson)
            }
            turn.copy(
                retrievedImages = mergedImages,
                toolInvocations = mergedTools
            ).toEntity(conversationId = conversationId, serverTurnId = turn.id)
        }
        chatDao.deleteTurnsForConversation(conversationId)
        chatDao.upsertTurns(remoteEntities + preservedLocalOnly)

        val merged = (remoteEntities + preservedLocalOnly)
            .sortedWith(compareBy<CachedTurnEntity> { it.timestampMillis }.thenBy { it.localId })
            .map { it.toModel() }

        val existingConv = chatDao.getConversation(conversationId)
        chatDao.upsertConversations(
            listOf(
                CachedConversationEntity(
                    id = conversationId,
                    title = existingConv?.title
                        ?: merged.firstOrNull { it.role == TurnRole.User }?.content?.take(80)
                        ?: "Conversation",
                    defaultModel = merged.lastOrNull { it.model != null }?.model ?: existingConv?.defaultModel,
                    turnCount = merged.size,
                    lastMessagePreview = merged.lastOrNull()?.content?.take(140),
                    archived = false,
                    updatedAtMillis = merged.maxOfOrNull { it.timestampMillis } ?: System.currentTimeMillis()
                )
            )
        )
        merged
    }

    suspend fun upsertMemoryItems(items: List<PersistentMemoryItem>) = withContext(Dispatchers.IO) {
        if (items.isNotEmpty()) {
            memoryDao.upsertAll(items.map { it.toEntity() })
        }
    }

    suspend fun upsertMemoryItem(item: PersistentMemoryItem) = withContext(Dispatchers.IO) {
        memoryDao.upsert(item.toEntity())
    }

    suspend fun deleteMemoryItem(id: String) = withContext(Dispatchers.IO) {
        memoryDao.deleteById(id)
    }

    suspend fun clearAllOnSignOut() = withContext(Dispatchers.IO) {
        chatDao.clearAllTurns()
        chatDao.clearAllConversations()
        memoryDao.clearAll()
    }

    private fun CachedConversationEntity.toModel(): ConversationSummary = ConversationSummary(
        id = id,
        title = title,
        defaultModel = defaultModel,
        turnCount = turnCount,
        lastMessagePreview = lastMessagePreview,
        archived = archived,
        updatedAtMillis = updatedAtMillis
    )

    private fun ConversationSummary.toEntity(): CachedConversationEntity = CachedConversationEntity(
        id = id,
        title = title,
        defaultModel = defaultModel,
        turnCount = turnCount,
        lastMessagePreview = lastMessagePreview,
        archived = archived,
        updatedAtMillis = updatedAtMillis
    )

    private fun CachedMemoryEntity.toModel(): PersistentMemoryItem = PersistentMemoryItem(
        id = id,
        memoryType = PersistentMemoryType.entries.firstOrNull { it.apiValue == memoryType }
            ?: PersistentMemoryType.ProjectKnowledge,
        title = title,
        content = content,
        sourceType = sourceType,
        sourceRef = sourceRef,
        confidence = confidence,
        verificationStatus = MemoryVerificationState.entries.firstOrNull { it.apiValue == verificationStatus }
            ?: MemoryVerificationState.Unverified,
        tags = decodeStringList(tagsJson),
        updatedAtMillis = updatedAtMillis,
        syncedWithCloud = syncedWithCloud
    )

    private fun PersistentMemoryItem.toEntity(): CachedMemoryEntity = CachedMemoryEntity(
        id = id,
        memoryType = memoryType.apiValue,
        title = title,
        content = content,
        sourceType = sourceType,
        sourceRef = sourceRef,
        confidence = confidence.coerceIn(0, 100),
        verificationStatus = verificationStatus.apiValue,
        tagsJson = encodeStringList(tags),
        updatedAtMillis = updatedAtMillis,
        syncedWithCloud = syncedWithCloud
    )

    private fun CachedTurnEntity.toModel(): ConversationTurn = ConversationTurn(
        id = localId,
        role = runCatching { TurnRole.valueOf(role) }.getOrDefault(TurnRole.Assistant),
        content = content,
        attachedFileNames = decodeStringList(attachedFileNamesJson),
        timestampMillis = timestampMillis,
        status = runCatching { TurnStatus.valueOf(status) }.getOrDefault(TurnStatus.Delivered),
        errorDetail = errorDetail,
        conversationId = conversationId,
        clientMessageId = clientMessageId,
        model = model,
        usage = totalTokens?.let {
            ChatUsageMetrics(
                promptTokens = promptTokens ?: 0,
                candidatesTokens = candidatesTokens ?: 0,
                totalTokens = it
            )
        },
        latencyMs = latencyMs,
        sources = decodeSources(sourcesJson),
        warnings = decodeStringList(warningsJson),
        savedToDriveFileName = savedToDriveFileName,
        evaluation = evalVerdict?.let { v ->
            TurnEvalSummary(
                overallScore = evalScore ?: 0,
                verdict = v,
                flags = decodeStringList(evalFlagsJson),
                issues = decodeStringList(evalIssuesJson),
                linkedProposalId = evalProposalId
            )
        },
        retrievedMemoryCount = retrievedMemoryCount,
        retrievedImages = decodeRetrievedImages(retrievedImagesJson),
        toolInvocations = decodeToolInvocations(toolInvocationsJson)
    )

    private fun ConversationTurn.toEntity(
        conversationId: String,
        serverTurnId: String? = null
    ): CachedTurnEntity = CachedTurnEntity(
        localId = id,
        serverTurnId = serverTurnId,
        clientMessageId = clientMessageId,
        conversationId = conversationId,
        role = role.name,
        content = content,
        attachedFileNamesJson = encodeStringList(attachedFileNames),
        timestampMillis = timestampMillis,
        status = status.name,
        errorDetail = errorDetail,
        model = model,
        promptTokens = usage?.promptTokens,
        candidatesTokens = usage?.candidatesTokens,
        totalTokens = usage?.totalTokens,
        latencyMs = latencyMs,
        sourcesJson = encodeSources(sources),
        warningsJson = encodeStringList(warnings),
        savedToDriveFileName = savedToDriveFileName,
        evalScore = evaluation?.overallScore,
        evalVerdict = evaluation?.verdict,
        evalFlagsJson = evaluation?.let { encodeStringList(it.flags) },
        evalIssuesJson = evaluation?.let { encodeStringList(it.issues) },
        evalProposalId = evaluation?.linkedProposalId,
        retrievedMemoryCount = retrievedMemoryCount,
        retrievedImagesJson = encodeRetrievedImages(retrievedImages),
        toolInvocationsJson = encodeToolInvocations(toolInvocations)
    )

    private fun encodeStringList(values: List<String>): String {
        val arr = JSONArray()
        values.forEach { arr.put(it) }
        return arr.toString()
    }

    private fun decodeStringList(raw: String?): List<String> {
        if (raw.isNullOrBlank()) return emptyList()
        return runCatching {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val item = arr.optString(i)
                    if (item.isNotEmpty()) add(item)
                }
            }
        }.getOrDefault(emptyList())
    }

    private fun encodeSources(sources: List<ChatSourceCitation>): String {
        val arr = JSONArray()
        sources.forEach { s ->
            val obj = JSONObject()
                .put("sourceType", s.sourceType)
                .put("fileName", s.fileName)
                .put("groundingMode", s.groundingMode)
            s.driveSlotIndex?.let { obj.put("driveSlotIndex", it) }
            s.driveFileId?.let { obj.put("driveFileId", it) }
            s.mimeType?.let { obj.put("mimeType", it) }
            s.excerptPreview?.let { obj.put("excerptPreview", it) }
            arr.put(obj)
        }
        return arr.toString()
    }

    private fun decodeSources(raw: String?): List<ChatSourceCitation> {
        if (raw.isNullOrBlank()) return emptyList()
        return runCatching {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    add(
                        ChatSourceCitation(
                            sourceType = obj.optString("sourceType", "google_drive"),
                            driveSlotIndex = if (obj.has("driveSlotIndex")) obj.optInt("driveSlotIndex") else null,
                            driveFileId = obj.optString("driveFileId").takeIf { it.isNotEmpty() },
                            fileName = obj.optString("fileName"),
                            mimeType = obj.optString("mimeType").takeIf { it.isNotEmpty() },
                            groundingMode = obj.optString("groundingMode"),
                            excerptPreview = obj.optString("excerptPreview").takeIf { it.isNotEmpty() }
                        )
                    )
                }
            }
        }.getOrDefault(emptyList())
    }

    private fun encodeRetrievedImages(images: List<ChatRetrievedImage>): String {
        val arr = JSONArray()
        images.forEach { img ->
            arr.put(
                JSONObject()
                    .put("id", img.id)
                    .put("title", img.title)
                    .put("thumbnailUrl", img.thumbnailUrl)
                    .put("originalUrl", img.originalUrl)
                    .put("sourcePageUrl", img.sourcePageUrl)
                    .put("provider", img.provider)
                    .put("license", img.license)
                    .put("attribution", img.attribution)
            )
        }
        return arr.toString()
    }

    private fun decodeRetrievedImages(raw: String?): List<ChatRetrievedImage> {
        if (raw.isNullOrBlank()) return emptyList()
        return runCatching {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val id = obj.optString("id")
                    val orig = obj.optString("originalUrl")
                    val thumb = obj.optString("thumbnailUrl")
                    if (id.isBlank() || (orig.isBlank() && thumb.isBlank())) continue
                    add(
                        ChatRetrievedImage(
                            id = id,
                            title = obj.optString("title"),
                            thumbnailUrl = thumb,
                            originalUrl = orig,
                            sourcePageUrl = obj.optString("sourcePageUrl"),
                            provider = obj.optString("provider"),
                            license = obj.optString("license"),
                            attribution = obj.optString("attribution")
                        )
                    )
                }
            }
        }.getOrDefault(emptyList())
    }

    private fun encodeToolInvocations(tools: List<ChatToolInvocation>): String {
        val arr = JSONArray()
        tools.forEach { tool ->
            val obj = JSONObject()
                .put("tool", tool.tool)
                .put("status", tool.status)
                .put("summary", tool.summary)
            tool.errorCode?.let { obj.put("errorCode", it) }
            arr.put(obj)
        }
        return arr.toString()
    }

    private fun decodeToolInvocations(raw: String?): List<ChatToolInvocation> {
        if (raw.isNullOrBlank()) return emptyList()
        return runCatching {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val name = obj.optString("tool")
                    if (name.isBlank()) continue
                    add(
                        ChatToolInvocation(
                            tool = name,
                            status = obj.optString("status"),
                            summary = obj.optString("summary"),
                            errorCode = obj.optString("errorCode").takeIf { it.isNotEmpty() }
                        )
                    )
                }
            }
        }.getOrDefault(emptyList())
    }
}
