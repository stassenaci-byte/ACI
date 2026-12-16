package com.example.core.model

data class OwnerProfile(
    val id: String,
    val email: String,
    val displayName: String
)

data class OwnerSessionRecord(
    val sessionToken: String,
    val expiresAtMillis: Long,
    val owner: OwnerProfile
) {
    fun isExpired(nowMillis: Long = System.currentTimeMillis()): Boolean =
        sessionToken.isBlank() || expiresAtMillis <= nowMillis
}

sealed interface OwnerAuthState {
    data object SignedOut : OwnerAuthState

    data object Authenticating : OwnerAuthState

    data class Authenticated(
        val owner: OwnerProfile,
        val expiresAtMillis: Long,
        val sessionId: String? = null,
        val lastVerifiedAtMillis: Long? = null
    ) : OwnerAuthState

    data class Error(
        val code: String?,
        val message: String,
        val retryAfterSeconds: Long? = null
    ) : OwnerAuthState
}
