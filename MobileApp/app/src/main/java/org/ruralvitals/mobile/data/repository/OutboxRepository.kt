package org.ruralvitals.mobile.data.repository

import android.content.Context
import android.util.Base64
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.ruralvitals.mobile.data.crypto.EncounterCborSigner
import org.ruralvitals.mobile.data.local.AppDatabase
import org.ruralvitals.mobile.data.local.CachedJwksEntity
import org.ruralvitals.mobile.data.local.CachedRulesetEntity
import org.ruralvitals.mobile.data.local.EncounterEntity
import org.ruralvitals.mobile.data.local.EncounterSyncStatus
import org.ruralvitals.mobile.data.local.SyncCursorEntity
import org.ruralvitals.mobile.data.remote.EncounterSyncItemInput
import org.ruralvitals.mobile.data.remote.RuralVitalsApi
import org.ruralvitals.mobile.data.remote.SyncPushRequest
import org.ruralvitals.mobile.data.security.AndroidKeystoreDeviceSigner
import org.ruralvitals.mobile.data.security.SessionTokenStore
import org.ruralvitals.mobile.data.sync.OutboxSyncWorker
import org.ruralvitals.mobile.domain.model.News2Inputs
import org.ruralvitals.mobile.domain.model.TriageTier
import org.ruralvitals.mobile.domain.model.VitalsFrame
import org.ruralvitals.mobile.domain.triage.DeterministicNews2Engine
import org.ruralvitals.mobile.domain.triage.TriageEvaluation
import java.time.Instant
import java.util.UUID
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

data class EnqueuedEncounterResult(
    val entity: EncounterEntity,
    val evaluation: TriageEvaluation,
    val cborBytes: ByteArray
)

data class SyncPushOutcome(
    val accepted: Int = 0,
    val duplicate: Int = 0,
    val rejected: Int = 0,
    val retry: Int = 0,
    val networkError: Boolean = false,
    val httpErrorCode: Int? = null,
    val summary: String
) {
    val shouldRetryWork: Boolean
        get() = networkError ||
            retry > 0 ||
            httpErrorCode == 408 ||
            httpErrorCode == 429 ||
            (httpErrorCode != null && httpErrorCode >= 500)

    val isHardClientError: Boolean
        get() = !shouldRetryWork &&
            httpErrorCode != null &&
            httpErrorCode in 400..499 &&
            httpErrorCode != 408 &&
            httpErrorCode != 429
}

@Singleton
class OutboxRepository @Inject constructor(
    @ApplicationContext private val context: Context,
    private val db: AppDatabase,
    private val api: RuralVitalsApi,
    private val news2Engine: DeterministicNews2Engine,
    private val cborSigner: EncounterCborSigner,
    private val deviceSigner: AndroidKeystoreDeviceSigner,
    private val tokenStore: SessionTokenStore,
    private val authRepository: AuthRepository,
    private val json: Json
) {
    companion object {
        private const val UNIQUE_SYNC_WORK = "rural_vitals_outbox_sync"
        private const val CURSOR_PATIENTS = "patients"
        private const val CURSOR_CARDS = "cards"
        private const val CURSOR_ENCOUNTERS = "encounters"
        private const val CURSOR_REFERRALS = "referrals"
        private const val CURSOR_PRESCRIPTIONS = "prescriptions"

        internal fun isRecoverableSyncRejection(reason: String?, message: String?): Boolean {
            val text = "${reason.orEmpty()} ${message.orEmpty()}".lowercase()
            return "unknown edge device" in text ||
                "facility_id" in text ||
                "chw_user_id" in text ||
                "stale_ruleset" in text
        }

        internal fun isEsp32RelayedRow(vitalsJson: String, news2InputsJson: String): Boolean {
            return vitalsJson.contains("\"spo2_pct\"") ||
                news2InputsJson.contains("\"respiratory_rate_bpm\"")
        }

        private fun isTransientHttpStatus(code: Int): Boolean =
            code == 401 || code == 408 || code == 429 || code >= 500
    }

    private val syncMutex = Mutex()
    @Volatile private var lastPushOutcome: SyncPushOutcome? = null

    fun observeUnsyncedEncounters(): Flow<List<EncounterEntity>> =
        db.encounterDao().observeUnsynced()

    fun observePendingCount(): Flow<Int> =
        db.encounterDao().observeUnsynced().map { it.size }

    fun observeQuarantinedCount(): Flow<Int> =
        db.encounterDao().observeQuarantinedCount()

    suspend fun requeueQuarantined(): Int = withContext(Dispatchers.IO) {
        db.encounterDao().requeueQuarantined()
    }

    suspend fun clearQuarantined(): Int = withContext(Dispatchers.IO) {
        db.encounterDao().clearQuarantined()
    }

    suspend fun getPendingCount(): Int = db.encounterDao().pendingCount()

    suspend fun recordAndEnqueueEncounter(
        patientId: String?,
        cardId: String?,
        vitals: VitalsFrame,
        inputs: News2Inputs,
        patientName: String? = null,
        patientPhone: String? = null,
        patientSex: String? = null,
        patientAge: Int? = null,
        villageName: String? = null
    ): EnqueuedEncounterResult {
        val evaluation = news2Engine.evaluate(vitals, inputs)
        val session = tokenStore.getCurrentSession()
        val encounterId = UUID.randomUUID().toString()
        val recordedAt = Instant.now().toString()
        val resolvedPatientId = uuidOrNull(patientId) ?: UUID.randomUUID().toString()
        val resolvedCardId = uuidOrNull(cardId)
        val enrolledId = if (session != null && session.accessToken != "offline-local-session" &&
            uuidOrNull(session.enrolledDeviceId) == null
        ) {
            authRepository.ensureDeviceEnrolled(session)
        } else {
            session?.enrolledDeviceId
        }
        val resolvedDeviceId = uuidOrNull(enrolledId)
            ?: UUID.nameUUIDFromBytes(deviceSigner.getHardwareSerial().toByteArray(Charsets.UTF_8)).toString()
        val resolvedFacilityId = uuidOrNull(session?.facilityId)
        val resolvedChwId = uuidOrNull(session?.userId)
        val activeRulesetId = uuidOrNull(getActiveRulesetId())
            ?: uuidOrNull(
                runCatching { api.getRuleset().body()?.data?.rulesetId }.getOrNull()
            )

        val signed = cborSigner.encodeAndSign(
            encounterId = encounterId,
            patientId = resolvedPatientId,
            cardId = resolvedCardId,
            deviceId = resolvedDeviceId,
            facilityId = resolvedFacilityId,
            chwUserId = resolvedChwId,
            rulesetId = activeRulesetId,
            recordedAtRtc = recordedAt,
            vitals = vitals,
            inputs = inputs,
            news2TotalScore = evaluation.score.totalScore,
            triageTier = evaluation.tier,
            patientName = patientName,
            patientPhone = patientPhone,
            patientSex = patientSex,
            patientAge = patientAge,
            villageName = villageName
        )

        val entity = EncounterEntity(
            encounterId = encounterId,
            patientId = resolvedPatientId,
            cardId = resolvedCardId,
            deviceId = resolvedDeviceId,
            facilityId = resolvedFacilityId,
            chwUserId = resolvedChwId,
            rulesetId = activeRulesetId,
            recordedAtRtc = recordedAt,
            vitalsJson = json.encodeToString(vitals),
            news2InputsJson = json.encodeToString(inputs),
            news2TotalScore = evaluation.score.totalScore,
            triageTier = evaluation.tier.name,
            cborPayloadB64 = signed.cborPayloadB64,
            payloadSha256Hex = signed.payloadSha256Hex,
            ecdsaSigRawHex = signed.ecdsaSigRawHex,
            syncStatus = EncounterSyncStatus.PENDING
        )

        db.encounterDao().insertPending(entity)
        enqueueImmediateSync()

        return EnqueuedEncounterResult(
            entity = entity,
            evaluation = evaluation,
            cborBytes = signed.cborBytes
        )
    }

    /** Active ruleset UUID parsed from the cached LatestRuleset JSON (not its version tag). */
    suspend fun getActiveRulesetId(): String? {
        val jsonText = db.rulesetDao().getActive()?.rulesetJson ?: return null
        val match = Regex(""""rulesetId"\s*:\s*"([^"]+)"""").find(jsonText)
            ?: Regex(""""ruleset_id"\s*:\s*"([^"]+)"""").find(jsonText)
        return match?.groupValues?.get(1)
    }

    /**
     * Enqueues an ESP32-signed encounter relayed verbatim over BLE 0xFFE7.
     * The CBOR bytes and raw ECDSA signature are stored as received from the
     * ESP32 (device_id = ESP32 enrolled device); the phone does NOT re-sign.
     */
    suspend fun enqueueRelayedEsp32Encounter(
        encounterId: String,
        patientId: String?,
        cardId: String?,
        deviceId: String,
        facilityId: String?,
        chwUserId: String?,
        rulesetId: String?,
        recordedAtRtc: String,
        vitalsJson: String,
        news2InputsJson: String,
        news2TotalScore: Int,
        triageTier: String,
        cborBytes: ByteArray,
        sigRaw: ByteArray
    ): EncounterEntity {
        val entity = EncounterEntity(
            encounterId = encounterId,
            patientId = patientId,
            cardId = cardId,
            deviceId = deviceId,
            facilityId = facilityId,
            chwUserId = chwUserId,
            rulesetId = rulesetId,
            recordedAtRtc = recordedAtRtc,
            vitalsJson = vitalsJson,
            news2InputsJson = news2InputsJson,
            news2TotalScore = news2TotalScore,
            triageTier = triageTier,
            cborPayloadB64 = Base64.encodeToString(cborBytes, Base64.NO_WRAP),
            payloadSha256Hex = deviceSigner.sha256Hex(cborBytes),
            ecdsaSigRawHex = sigRaw.joinToString("") { "%02x".format(it) },
            syncStatus = EncounterSyncStatus.PENDING
        )
        db.encounterDao().insertPending(entity)
        enqueueImmediateSync()
        return entity
    }

    private fun uuidOrNull(value: String?): String? =
        value?.trim()?.takeIf { it.isNotEmpty() && runCatching { UUID.fromString(it) }.isSuccess }

    private fun toSyncItem(enc: EncounterEntity) = EncounterSyncItemInput(
        encounterId = enc.encounterId,
        uuid = enc.encounterId,
        deviceId = uuidOrNull(enc.deviceId),
        cborPayloadB64 = enc.cborPayloadB64,
        cborB64 = enc.cborPayloadB64,
        payloadSha256Hex = enc.payloadSha256Hex,
        ecdsaSigRawHex = enc.ecdsaSigRawHex,
        sigB64 = null,
        sigHex = enc.ecdsaSigRawHex,
        recordedAtRtc = enc.recordedAtRtc,
        rulesetId = uuidOrNull(enc.rulesetId)
    )

    suspend fun pushPendingEncountersNow(
        onAcceptedOrDuplicate: (String) -> Unit = {}
    ): SyncPushOutcome = withContext(Dispatchers.IO) {
        val waitedForInFlight = syncMutex.isLocked
        syncMutex.withLock {
            val pending = db.encounterDao().getPendingBatch(50)
            if (pending.isEmpty()) {
                return@withLock if (waitedForInFlight && lastPushOutcome != null) {
                    lastPushOutcome!!
                } else {
                    SyncPushOutcome(summary = "Outbox is empty (0 pending)")
                }
            }
            pushPendingEncountersLocked(pending, onAcceptedOrDuplicate).also {
                lastPushOutcome = it
            }
        }
    }

    private suspend fun pushPendingEncountersLocked(
        pending: List<EncounterEntity>,
        onAcceptedOrDuplicate: (String) -> Unit
    ): SyncPushOutcome {
        val session = tokenStore.getCurrentSession()
        if (session != null && session.accessToken != "offline-local-session" &&
            uuidOrNull(tokenStore.getEnrolledDeviceId()) == null
        ) {
            authRepository.ensureDeviceEnrolled(session)
        }
        val clientDeviceUuid = tokenStore.getEnrolledDeviceId() ?: deviceSigner.getHardwareSerial()
        val response = try {
            api.syncPush(
                SyncPushRequest(
                    clientDeviceUuid = clientDeviceUuid,
                    encounters = pending.map(::toSyncItem)
                )
            )
        } catch (e: Exception) {
            return SyncPushOutcome(
                retry = pending.size,
                networkError = true,
                summary = "Sync network error: ${e.message ?: e.javaClass.simpleName}"
            )
        }

        if (response.code() == 422) {
            val batchErr = runCatching { response.errorBody()?.string() }.getOrNull().orEmpty()
            var acc = 0
            var dup = 0
            var rej = 0
            var retry = 0
            var sawNetworkErr = false
            var lastTransientHttp: Int? = null
            val rejectedReasons = mutableListOf<String>()
            for (enc in pending) {
                val singleRes = runCatching {
                    api.syncPush(SyncPushRequest(clientDeviceUuid, listOf(toSyncItem(enc))))
                }.getOrNull()
                if (singleRes == null) {
                    sawNetworkErr = true
                    retry++
                    continue
                }
                if (singleRes.code() == 422) {
                    db.encounterDao().markRejected(enc.encounterId)
                    rej++
                    continue
                }
                if (!singleRes.isSuccessful) {
                    if (isTransientHttpStatus(singleRes.code())) {
                        lastTransientHttp = singleRes.code()
                        retry++
                    }
                    continue
                }
                val b = singleRes.body()?.data
                val singleResults = (b?.results?.takeIf { it.isNotEmpty() }
                    ?: listOfNotNull(b?.accepted, b?.duplicate, b?.retry, b?.rejected).flatten())
                    .distinctBy { it.uuid ?: it.encounterId }
                singleResults.forEach { result ->
                    val id = result.uuid ?: result.encounterId ?: return@forEach
                    when (result.status?.uppercase()) {
                        "ACCEPTED" -> { db.encounterDao().markSynced(id, null); onAcceptedOrDuplicate(id); acc++ }
                        "DUPLICATE" -> { db.encounterDao().markDuplicate(id); onAcceptedOrDuplicate(id); dup++ }
                        "REJECTED" -> {
                            db.encounterDao().markRejected(id)
                            rej++
                            val detail = listOfNotNull(result.reason, result.message).joinToString(": ").ifBlank { "unknown" }
                            rejectedReasons.add(detail)
                        }
                        "RETRY" -> retry++
                    }
                }
            }
            val hint = batchErr.take(120).ifBlank { "schema validation" }
            val rSuffix = rejectedReasons.distinct().take(2).joinToString("; ").let { if (it.isNotBlank()) " [$it]" else "" }
            return SyncPushOutcome(
                accepted = acc,
                duplicate = dup,
                rejected = rej,
                retry = retry,
                networkError = sawNetworkErr,
                httpErrorCode = lastTransientHttp,
                summary = "Sync recovered from 422 ($hint): $acc accepted, $dup dup, $rej quarantined, $retry retry$rSuffix"
            )
        }

        if (!response.isSuccessful) {
            val code = response.code()
            val errBody = runCatching { response.errorBody()?.string() }.getOrNull().orEmpty()
            val detail = Regex("\"message\"\\s*:\\s*\"([^\"]+)\"").findAll(errBody)
                .map { it.groupValues[1] }
                .distinct()
                .joinToString("; ")
                .ifBlank { errBody.take(180) }
            val hint = when {
                code == 401 -> " - sign in on Login screen"
                detail.isNotBlank() -> ": $detail"
                else -> ""
            }
            return SyncPushOutcome(
                retry = if (code == 408 || code == 429 || code >= 500) pending.size else 0,
                httpErrorCode = code,
                summary = "Sync failed: HTTP $code$hint"
            )
        }

        val body = response.body()?.data
        val allResults = (body?.results?.takeIf { it.isNotEmpty() }
            ?: listOfNotNull(body?.accepted, body?.duplicate, body?.retry, body?.rejected).flatten())
            .distinctBy { it.uuid ?: it.encounterId }

        var acceptedCount = 0
        var dupCount = 0
        var rejectedCount = 0
        var retryCount = 0
        var sawNetworkError = false
        var transientHttpCode: Int? = null
        val batchRejectedReasons = mutableListOf<String>()
        val pendingById = pending.associateBy { it.encounterId }
        val recoverable = mutableListOf<Pair<EncounterEntity, String>>()

        allResults.forEach { result ->
            val id = result.uuid ?: result.encounterId ?: return@forEach
            when (result.status?.uppercase()) {
                "ACCEPTED" -> {
                    db.encounterDao().markSynced(id, null)
                    onAcceptedOrDuplicate(id)
                    acceptedCount++
                }
                "DUPLICATE" -> {
                    db.encounterDao().markDuplicate(id)
                    onAcceptedOrDuplicate(id)
                    dupCount++
                }
                "REJECTED" -> {
                    val detail = listOfNotNull(result.reason, result.message).joinToString(": ").ifBlank { "unknown" }
                    if (isRecoverableSyncRejection(result.reason, result.message)) {
                        pendingById[id]?.let { recoverable.add(it to detail) }
                    } else {
                        db.encounterDao().markRejected(id)
                        rejectedCount++
                        batchRejectedReasons.add(detail)
                    }
                }
                "RETRY" -> retryCount++
            }
        }

        // One-time automatic recovery for stale device enrollment / facility / CHW / ruleset metadata
        if (recoverable.isNotEmpty()) {
            val freshSession = tokenStore.getCurrentSession()
            val refreshedDeviceId = if (freshSession != null && freshSession.accessToken != "offline-local-session") {
                pullServerDeltas()
                authRepository.ensureDeviceEnrolled(tokenStore.getCurrentSession())
            } else {
                null
            }
            val latestRulesetId = uuidOrNull(getActiveRulesetId())
                ?: uuidOrNull(
                    runCatching {
                        val res = api.getRuleset()
                        val rs = res.takeIf { it.isSuccessful }?.body()?.data
                        if (rs != null) {
                            db.rulesetDao().upsert(
                                CachedRulesetEntity(
                                    versionTag = rs.versionTag,
                                    rulesetJson = json.encodeToString(rs),
                                    sha256Digest = rs.sha256Digest,
                                    cachedAtMillis = System.currentTimeMillis()
                                )
                            )
                        }
                        rs?.rulesetId
                    }.getOrNull()
                )
            val updatedSession = tokenStore.getCurrentSession()
            val freshFacilityId = uuidOrNull(updatedSession?.facilityId)
            val freshChwId = uuidOrNull(updatedSession?.userId)

            val resigned = mutableListOf<EncounterEntity>()
            recoverable.forEach { (enc, originalReason) ->
                // Never attempt to decode or re-sign ESP32-relayed encounters; hardware signatures must stay verbatim.
                if (isEsp32RelayedRow(enc.vitalsJson, enc.news2InputsJson)) {
                    db.encounterDao().markRejected(enc.encounterId)
                    rejectedCount++
                    batchRejectedReasons.add("ESP32_RECOVERY_SKIPPED: $originalReason")
                    return@forEach
                }

                val targetDeviceId = uuidOrNull(refreshedDeviceId) ?: uuidOrNull(enc.deviceId)
                val vitals = runCatching { json.decodeFromString<VitalsFrame>(enc.vitalsJson) }.getOrNull()
                val inputs = runCatching { json.decodeFromString<News2Inputs>(enc.news2InputsJson) }.getOrNull()
                val tier = runCatching { TriageTier.valueOf(enc.triageTier) }.getOrNull()
                if (targetDeviceId == null || vitals == null || inputs == null || tier == null) {
                    db.encounterDao().markRejected(enc.encounterId)
                    rejectedCount++
                    batchRejectedReasons.add("RECOVERY_SKIPPED: missing local fields ($originalReason)")
                    return@forEach
                }
                val prior = cborSigner.decodeOrNull(enc.cborPayloadB64)
                val targetFacilityId = freshFacilityId ?: uuidOrNull(enc.facilityId)
                val targetChwId = freshChwId ?: uuidOrNull(enc.chwUserId)
                val targetRulesetId = latestRulesetId ?: uuidOrNull(enc.rulesetId)
                val reSigned = cborSigner.encodeAndSign(
                    encounterId = enc.encounterId,
                    patientId = enc.patientId,
                    cardId = enc.cardId,
                    deviceId = targetDeviceId,
                    facilityId = targetFacilityId,
                    chwUserId = targetChwId,
                    rulesetId = targetRulesetId,
                    recordedAtRtc = enc.recordedAtRtc,
                    vitals = vitals,
                    inputs = inputs,
                    news2TotalScore = enc.news2TotalScore,
                    triageTier = tier,
                    patientName = prior?.patientName,
                    patientPhone = prior?.patientPhone,
                    patientSex = prior?.patientSex,
                    patientAge = prior?.patientAge,
                    villageName = prior?.villageName
                )
                db.encounterDao().updateSignedArtifacts(
                    encounterId = enc.encounterId,
                    deviceId = targetDeviceId,
                    facilityId = targetFacilityId,
                    chwUserId = targetChwId,
                    rulesetId = targetRulesetId,
                    cborB64 = reSigned.cborPayloadB64,
                    sha256 = reSigned.payloadSha256Hex,
                    sigHex = reSigned.ecdsaSigRawHex
                )
                resigned.add(
                    enc.copy(
                        deviceId = targetDeviceId,
                        facilityId = targetFacilityId,
                        chwUserId = targetChwId,
                        rulesetId = targetRulesetId,
                        cborPayloadB64 = reSigned.cborPayloadB64,
                        payloadSha256Hex = reSigned.payloadSha256Hex,
                        ecdsaSigRawHex = reSigned.ecdsaSigRawHex,
                        syncStatus = EncounterSyncStatus.PENDING
                    )
                )
            }

            if (resigned.isNotEmpty()) {
                val retryClientUuid = uuidOrNull(refreshedDeviceId) ?: clientDeviceUuid
                val retryRes = runCatching {
                    api.syncPush(SyncPushRequest(retryClientUuid, resigned.map(::toSyncItem)))
                }.getOrNull()
                if (retryRes == null) {
                    // Keep valid encounters PENDING on transient network drops so WorkManager retries them.
                    sawNetworkError = true
                    retryCount += resigned.size
                    batchRejectedReasons.add("RECOVERY_DEFERRED: network error")
                } else if (retryRes.isSuccessful) {
                    val rb = retryRes.body()?.data
                    val retryResults = (rb?.results?.takeIf { it.isNotEmpty() }
                        ?: listOfNotNull(rb?.accepted, rb?.duplicate, rb?.retry, rb?.rejected).flatten())
                        .distinctBy { it.uuid ?: it.encounterId }
                    retryResults.forEach { result ->
                        val id = result.uuid ?: result.encounterId ?: return@forEach
                        when (result.status?.uppercase()) {
                            "ACCEPTED" -> {
                                db.encounterDao().markSynced(id, null)
                                onAcceptedOrDuplicate(id)
                                acceptedCount++
                            }
                            "DUPLICATE" -> {
                                db.encounterDao().markDuplicate(id)
                                onAcceptedOrDuplicate(id)
                                dupCount++
                            }
                            "REJECTED" -> {
                                db.encounterDao().markRejected(id)
                                rejectedCount++
                                val detail = listOfNotNull(result.reason, result.message).joinToString(": ").ifBlank { "unknown" }
                                batchRejectedReasons.add(detail)
                            }
                            "RETRY" -> retryCount++
                        }
                    }
                } else if (isTransientHttpStatus(retryRes.code())) {
                    // Keep valid encounters PENDING on 401/408/429/5xx.
                    transientHttpCode = retryRes.code()
                    retryCount += resigned.size
                    batchRejectedReasons.add("RECOVERY_DEFERRED: HTTP ${retryRes.code()}")
                } else {
                    // Only quarantine on explicit non-transient 4xx responses.
                    resigned.forEach { db.encounterDao().markRejected(it.encounterId) }
                    rejectedCount += resigned.size
                    batchRejectedReasons.add("RECOVERY_FAILED: HTTP ${retryRes.code()}")
                }
            }
        }

        val reasonSuffix = batchRejectedReasons.distinct().take(2).joinToString("; ").let { if (it.isNotBlank()) " [$it]" else "" }
        return SyncPushOutcome(
            accepted = acceptedCount,
            duplicate = dupCount,
            rejected = rejectedCount,
            retry = retryCount,
            networkError = sawNetworkError,
            httpErrorCode = transientHttpCode,
            summary = "Sync complete: $acceptedCount accepted, $dupCount duplicate, $rejectedCount rejected, $retryCount retry$reasonSuffix"
        )
    }

    fun enqueueImmediateSync() {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()

        val request = OneTimeWorkRequestBuilder<OutboxSyncWorker>()
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
            .addTag(OutboxSyncWorker.WORKER_TAG)
            .build()

        WorkManager.getInstance(context).enqueueUniqueWork(
            UNIQUE_SYNC_WORK,
            ExistingWorkPolicy.APPEND_OR_REPLACE,
            request
        )
    }

    suspend fun pullServerDeltas() {
        val sincePatients = db.syncCursorDao().getCursor(CURSOR_PATIENTS) ?: "0"
        val sinceCards = db.syncCursorDao().getCursor(CURSOR_CARDS) ?: "0"
        val sinceEncounters = db.syncCursorDao().getCursor(CURSOR_ENCOUNTERS) ?: "0"
        val sinceReferrals = db.syncCursorDao().getCursor(CURSOR_REFERRALS) ?: "0"
        val sincePrescriptions = db.syncCursorDao().getCursor(CURSOR_PRESCRIPTIONS) ?: "0"
        val pullRes = runCatching {
            api.syncPull(
                since = "0",
                limit = 100,
                sincePatients = sincePatients,
                sinceCards = sinceCards,
                sinceEncounters = sinceEncounters,
                sinceReferrals = sinceReferrals,
                sincePrescriptions = sincePrescriptions
            )
        }.getOrNull() ?: return

        if (pullRes.isSuccessful) {
            val body = pullRes.body()?.data ?: return
            body.currentUser?.let { serverUser ->
                val current = tokenStore.getCurrentSession()
                if (current != null && (serverUser.userId == null || serverUser.userId == current.userId)) {
                    val facChanged = !serverUser.facilityId.isNullOrBlank() && serverUser.facilityId != current.facilityId
                    val facNameChanged = !serverUser.facilityName.isNullOrBlank() && serverUser.facilityName != current.facilityName
                    val nameChanged = !serverUser.fullName.isNullOrBlank() && serverUser.fullName != current.fullName
                    if (facChanged || facNameChanged || nameChanged) {
                        tokenStore.updateUserProfile(
                            fullName = serverUser.fullName,
                            facilityId = serverUser.facilityId,
                            facilityName = serverUser.facilityName
                        )
                    }
                }
            }
            body.cursors?.forEach { (entityName, cursorValue) ->
                if (cursorValue.isNotBlank()) {
                    db.syncCursorDao().upsert(SyncCursorEntity(entityName = entityName, cursor = cursorValue))
                }
            }
            body.latestRuleset?.versionTag?.let { tag ->
                db.rulesetDao().upsert(
                    CachedRulesetEntity(
                        versionTag = tag,
                        rulesetJson = json.encodeToString(body.latestRuleset),
                        sha256Digest = body.latestRuleset.sha256Digest,
                        cachedAtMillis = System.currentTimeMillis()
                    )
                )
            }
        }

        // Refresh JWKS public keys & revoked kids for offline NFC card verification
        val jwksRes = runCatching { api.getJwks() }.getOrNull()
        if (jwksRes?.isSuccessful == true) {
            val keys = jwksRes.body()?.keys.orEmpty().map { jwk ->
                CachedJwksEntity(
                    kid = jwk.kid,
                    jwkJson = json.encodeToString(jwk),
                    status = jwk.status,
                    revokedAt = jwk.revokedAt,
                    cachedAtMillis = System.currentTimeMillis()
                )
            }
            if (keys.isNotEmpty()) {
                db.jwksDao().upsert(keys)
            }
        }
    }
}
