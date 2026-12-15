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
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.ruralvitals.mobile.data.crypto.EncounterCborSigner
import org.ruralvitals.mobile.data.local.AppDatabase
import org.ruralvitals.mobile.data.local.CachedJwksEntity
import org.ruralvitals.mobile.data.local.CachedRulesetEntity
import org.ruralvitals.mobile.data.local.EncounterEntity
import org.ruralvitals.mobile.data.local.SyncCursorEntity
import org.ruralvitals.mobile.data.remote.RuralVitalsApi
import org.ruralvitals.mobile.data.security.AndroidKeystoreDeviceSigner
import org.ruralvitals.mobile.data.security.SessionTokenStore
import org.ruralvitals.mobile.data.sync.OutboxSyncWorker
import org.ruralvitals.mobile.domain.model.News2Inputs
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

@Singleton
class OutboxRepository @Inject constructor(
    @ApplicationContext private val context: Context,
    private val db: AppDatabase,
    private val api: RuralVitalsApi,
    private val news2Engine: DeterministicNews2Engine,
    private val cborSigner: EncounterCborSigner,
    private val deviceSigner: AndroidKeystoreDeviceSigner,
    private val tokenStore: SessionTokenStore,
    private val json: Json
) {
    companion object {
        private const val UNIQUE_SYNC_WORK = "rural_vitals_outbox_sync"
        private const val CURSOR_GLOBAL = "global"
    }

    fun observeUnsyncedEncounters(): Flow<List<EncounterEntity>> =
        db.encounterDao().observeUnsynced()

    fun observePendingCount(): Flow<Int> =
        db.encounterDao().observeUnsynced().map { it.size }

    suspend fun getPendingCount(): Int = db.encounterDao().pendingCount()

    suspend fun recordAndEnqueueEncounter(
        patientId: String?,
        cardId: String?,
        vitals: VitalsFrame,
        inputs: News2Inputs
    ): EnqueuedEncounterResult {
        val evaluation = news2Engine.evaluate(vitals, inputs)
        val session = tokenStore.getCurrentSession()
        val encounterId = UUID.randomUUID().toString()
        val recordedAt = Instant.now().toString()
        val deviceId = session?.enrolledDeviceId ?: deviceSigner.getHardwareSerial()
        val activeRulesetId = getActiveRulesetId()

        val signed = cborSigner.encodeAndSign(
            encounterId = encounterId,
            patientId = patientId,
            cardId = cardId,
            deviceId = deviceId,
            facilityId = session?.facilityId,
            chwUserId = session?.userId,
            rulesetId = activeRulesetId,
            recordedAtRtc = recordedAt,
            vitals = vitals,
            inputs = inputs,
            news2TotalScore = evaluation.score.totalScore,
            triageTier = evaluation.tier
        )

        val entity = EncounterEntity(
            encounterId = encounterId,
            patientId = patientId,
            cardId = cardId,
            deviceId = deviceId,
            facilityId = session?.facilityId,
            chwUserId = session?.userId,
            rulesetId = activeRulesetId,
            recordedAtRtc = recordedAt,
            vitalsJson = json.encodeToString(vitals),
            news2InputsJson = json.encodeToString(inputs),
            news2TotalScore = evaluation.score.totalScore,
            triageTier = evaluation.tier.name,
            cborPayloadB64 = signed.cborPayloadB64,
            payloadSha256Hex = signed.payloadSha256Hex,
            ecdsaSigRawHex = signed.ecdsaSigRawHex,
            synced = false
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
            synced = false
        )
        db.encounterDao().insertPending(entity)
        enqueueImmediateSync()
        return entity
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
        val since = db.syncCursorDao().getCursor(CURSOR_GLOBAL)
        val pullRes = runCatching {
            api.syncPull(
                since = since,
                limit = 100,
                sincePatients = null,
                sinceCards = null,
                sinceEncounters = null,
                sinceReferrals = null,
                sincePrescriptions = null
            )
        }.getOrNull() ?: return

        if (pullRes.isSuccessful) {
            val body = pullRes.body()?.data ?: return
            body.nextCursor?.let { next ->
                db.syncCursorDao().upsert(SyncCursorEntity(entityName = CURSOR_GLOBAL, cursor = next))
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
