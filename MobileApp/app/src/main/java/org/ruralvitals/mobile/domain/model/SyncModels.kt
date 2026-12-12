package org.ruralvitals.mobile.domain.model

import kotlinx.serialization.Serializable

/** Result of a single sync push item. */
@Serializable
data class SyncPushResult(
    val accepted: Int = 0,
    val duplicate: Int = 0,
    val retry: Int = 0,
    val rejected: Int = 0,
    val batchId: String? = null
)

/** Per-item outcome from /sync/push. */
@Serializable
data class SyncItemResult(
    val uuid: String,
    val encounterId: String?,
    val status: String, // ACCEPTED | DUPLICATE | RETRY | REJECTED
    val reason: String?,
    val message: String?,
    val tier: String?,
    val referralId: String?,
    val duplicateOf: String?
)

/** Delta-pull response. */
@Serializable
data class SyncPullDelta(
    val cursor: String,
    val nextCursor: String,
    val hasMore: Boolean,
    val latestRuleset: LatestRuleset?,
    val revokedDevices: List<RevokedDevice> = emptyList()
)

@Serializable
data class LatestRuleset(
    val rulesetId: String?,
    val versionTag: String?,
    val sha256Digest: String?,
    val publishedAt: String?
)

@Serializable
data class RevokedDevice(
    val deviceId: String?,
    val hardwareSerial: String?,
    val status: String?,
    val revokedAt: String?
)
