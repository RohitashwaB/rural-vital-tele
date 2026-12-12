package org.ruralvitals.mobile.data.crypto

import android.util.Base64
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.cbor.Cbor
import kotlinx.serialization.encodeToByteArray
import org.ruralvitals.mobile.data.security.AndroidKeystoreDeviceSigner
import org.ruralvitals.mobile.domain.model.News2Inputs
import org.ruralvitals.mobile.domain.model.TriageTier
import org.ruralvitals.mobile.domain.model.VitalsFrame
import javax.inject.Inject
import javax.inject.Singleton

@Serializable
data class CanonicalEncounterCbor(
    val encounterId: String,
    val patientId: String?,
    val cardId: String?,
    val deviceId: String,
    val facilityId: String?,
    val chwUserId: String?,
    val rulesetId: String?,
    val recordedAtRtc: String,
    val spo2Pct: Int,
    val heartRateBpm: Int,
    val bodyTempC: Double,
    val systolicBpMmHg: Int,
    val diastolicBpMmHg: Int,
    val respiratoryRateBpm: Int,
    val supplementalOxygen: Boolean,
    val consciousnessAcvpu: String,
    val news2TotalScore: Int,
    val triageTier: String
)

data class SignedEncounterArtifacts(
    val cborBytes: ByteArray,
    val cborPayloadB64: String,
    val payloadSha256Hex: String,
    val ecdsaSigRawHex: String
)

@Singleton
class EncounterCborSigner @Inject constructor(
    private val deviceSigner: AndroidKeystoreDeviceSigner
) {
    @OptIn(ExperimentalSerializationApi::class)
    private val cbor = Cbor { encodeDefaults = true }

    @OptIn(ExperimentalSerializationApi::class)
    fun encodeAndSign(
        encounterId: String,
        patientId: String?,
        cardId: String?,
        deviceId: String,
        facilityId: String?,
        chwUserId: String?,
        rulesetId: String?,
        recordedAtRtc: String,
        vitals: VitalsFrame,
        inputs: News2Inputs,
        news2TotalScore: Int,
        triageTier: TriageTier
    ): SignedEncounterArtifacts {
        val canonical = CanonicalEncounterCbor(
            encounterId = encounterId,
            patientId = patientId,
            cardId = cardId,
            deviceId = deviceId,
            facilityId = facilityId,
            chwUserId = chwUserId,
            rulesetId = rulesetId,
            recordedAtRtc = recordedAtRtc,
            spo2Pct = vitals.spo2Pct,
            heartRateBpm = vitals.heartRateBpm,
            bodyTempC = vitals.bodyTempC,
            systolicBpMmHg = vitals.systolicBpMmHg,
            diastolicBpMmHg = vitals.diastolicBpMmHg,
            respiratoryRateBpm = inputs.respiratoryRateBpm,
            supplementalOxygen = inputs.supplementalOxygen,
            consciousnessAcvpu = inputs.consciousnessAcvpu,
            news2TotalScore = news2TotalScore,
            triageTier = triageTier.name
        )
        val cborBytes = cbor.encodeToByteArray(canonical)
        val cborB64 = Base64.encodeToString(cborBytes, Base64.NO_WRAP)
        val sha256Hex = deviceSigner.sha256Hex(cborBytes)
        val sigRawHex = deviceSigner.signRawHex(cborBytes)

        return SignedEncounterArtifacts(
            cborBytes = cborBytes,
            cborPayloadB64 = cborB64,
            payloadSha256Hex = sha256Hex,
            ecdsaSigRawHex = sigRawHex
        )
    }
}
