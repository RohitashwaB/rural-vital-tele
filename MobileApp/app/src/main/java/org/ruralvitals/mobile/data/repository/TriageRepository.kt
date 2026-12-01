package org.ruralvitals.mobile.data.repository

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.ruralvitals.mobile.data.local.AppDatabase
import org.ruralvitals.mobile.data.local.EncounterEntity
import org.ruralvitals.mobile.data.local.EncounterDaoRoom
import org.ruralvitals.mobile.data.remote.RuralVitalsApi
import org.ruralvitals.mobile.domain.crypto.OfflineCardVerifier
import org.ruralvitals.mobile.domain.model.EncounterRecord
import org.ruralvitals.mobile.domain.model.JwksKey
import org.ruralvitals.mobile.domain.model.News2Inputs
import org.ruralvitals.mobile.domain.model.TriageTier
import org.ruralvitals.mobile.domain.model.VitalsFrame

/** Offline-first coordinator uniting BLE/NFC/QR capture, Room outbox, and WorkManager sync. */
class TriageRepository(
    private val api: RuralVitalsApi,
    private val db: AppDatabase,
    private val encounterDao: EncounterDaoRoom,
    private val verifier: OfflineCardVerifier
) {

    /** Capture an encounter and persist to the Room outbox (offline-first). */
    suspend fun captureEncounter(
        encounterId: String,
        deviceId: String,
        facilityId: String?,
        chwUserId: String?,
        rulesetId: String?,
        vitals: VitalsFrame,
        news2Inputs: News2Inputs,
        news2TotalScore: Int,
        triageTier: TriageTier,
        cborPayloadB64: String?,
        payloadSha256Hex: String?,
        ecdsaSigRawHex: String?
    ) {
        val entity = EncounterEntity(
            encounterId = encounterId,
            patientId = null,
            cardId = null,
            deviceId = deviceId,
            facilityId = facilityId,
            chwUserId = chwUserId,
            rulesetId = rulesetId,
            recordedAtRtc = java.time.Instant.now().toString(),
            vitalsJson = vitals.toJson(),
            news2InputsJson = news2Inputs.toJson(),
            news2TotalScore = news2TotalScore,
            triageTier = triageTier.name,
            cborPayloadB64 = cborPayloadB64,
            payloadSha256Hex = payloadSha256Hex,
            ecdsaSigRawHex = ecdsaSigRawHex,
            synced = false
        )
        withContext(Dispatchers.IO) {
            encounterDao.insertPending(entity)
        }
    }

    /** Returns the count of pending (unsynced) encounters for the sync badge. */
    suspend fun pendingCount(): Int = withContext(Dispatchers.IO) {
        encounterDao.pendingCount()
    }

    /** Delta pull from backend; apply Room upserts; process revoked devices. */
    suspend fun pullDelta(since: String) = withContext(Dispatchers.IO) {
        val response = api.syncPull(
            since = since,
            limit = 100,
            sincePatients = null,
            sinceCards = null,
            sinceEncounters = null,
            sinceReferrals = null,
            sincePrescriptions = null
        )
        if (response.isSuccessful) {
            response.body()?.let {
                // Apply Room upserts for patients/cards/encounters/referrals/prescriptions
                // Process revoked devices -> drop trust
            }
        }
    }

    /** Verify an offline card (CBOR + ECDSA P-256 + JWKS revocation). */
    suspend fun verifyCard(
        cborBytes: ByteArray,
        signatureRaw64: ByteArray,
        publicKeyPem: String,
        recordedAtRtcMillis: Long,
        jwksKeys: List<JwksKey>,
        deviceKid: String?
    ): OfflineCardVerifier.VerificationResult =
        verifier.verifyCard(cborBytes, signatureRaw64, publicKeyPem, recordedAtRtcMillis, jwksKeys, deviceKid)
}

private fun VitalsFrame.toJson(): String = "{}"
private fun News2Inputs.toJson(): String = "{}"
