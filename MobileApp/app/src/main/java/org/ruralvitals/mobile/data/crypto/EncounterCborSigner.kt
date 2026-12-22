package org.ruralvitals.mobile.data.crypto

import android.util.Base64
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.cbor.Cbor
import kotlinx.serialization.decodeFromByteArray
import kotlinx.serialization.encodeToByteArray
import org.ruralvitals.mobile.data.security.AndroidKeystoreDeviceSigner
import org.ruralvitals.mobile.domain.model.News2Inputs
import org.ruralvitals.mobile.domain.model.TriageTier
import org.ruralvitals.mobile.domain.model.VitalsFrame
import javax.inject.Inject
import javax.inject.Singleton

@Serializable
data class CanonicalVitalsCbor(
    @SerialName("spo2_pct") val spo2Pct: Int,
    @SerialName("heart_rate_bpm") val heartRateBpm: Int,
    @SerialName("body_temp_c") val bodyTempC: Double,
    @SerialName("systolic_bp_mmhg") val systolicBpMmHg: Int,
    @SerialName("diastolic_bp_mmhg") val diastolicBpMmHg: Int,
    @SerialName("bp_source") val bpSource: String,
    @SerialName("signal_quality_idx") val signalQualityIdx: Int,
    @SerialName("measured_at") val measuredAt: String
)

@Serializable
data class CanonicalNews2InputsCbor(
    @SerialName("respiratory_rate_bpm") val respiratoryRateBpm: Int,
    @SerialName("supplemental_oxygen") val supplementalOxygen: Boolean,
    @SerialName("consciousness_acvpu") val consciousnessAcvpu: String
)

@Serializable
data class CanonicalEncounterCbor(
    @SerialName("encounter_id") val encounterId: String,
    @SerialName("patient_id") val patientId: String?,
    @SerialName("card_id") val cardId: String?,
    @SerialName("device_id") val deviceId: String,
    @SerialName("facility_id") val facilityId: String?,
    @SerialName("chw_user_id") val chwUserId: String?,
    @SerialName("ruleset_id") val rulesetId: String?,
    @SerialName("recorded_at_rtc") val recordedAtRtc: String,
    @SerialName("vitals") val vitals: CanonicalVitalsCbor,
    @SerialName("news2_inputs") val news2Inputs: CanonicalNews2InputsCbor,
    @SerialName("news2_total_score") val news2TotalScore: Int,
    @SerialName("triage_tier") val triageTier: String,
    @SerialName("patient_name") val patientName: String? = null,
    @SerialName("patient_phone") val patientPhone: String? = null,
    @SerialName("patient_sex") val patientSex: String? = null,
    @SerialName("patient_age") val patientAge: Int? = null,
    @SerialName("village_name") val villageName: String? = null
) {
    val spo2Pct: Int get() = vitals.spo2Pct
    val heartRateBpm: Int get() = vitals.heartRateBpm
    val bodyTempC: Double get() = vitals.bodyTempC
    val systolicBpMmHg: Int get() = vitals.systolicBpMmHg
    val diastolicBpMmHg: Int get() = vitals.diastolicBpMmHg
    val respiratoryRateBpm: Int get() = news2Inputs.respiratoryRateBpm
    val supplementalOxygen: Boolean get() = news2Inputs.supplementalOxygen
    val consciousnessAcvpu: String get() = news2Inputs.consciousnessAcvpu
}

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
    companion object {
        @OptIn(ExperimentalSerializationApi::class)
        private val cbor = Cbor { encodeDefaults = true }

        private fun normalizeAcvpu(raw: String): String = when (raw.trim().uppercase()) {
            "A", "ALERT" -> "ALERT"
            "C", "CONFUSION" -> "CONFUSION"
            "V", "VOICE" -> "VOICE"
            "P", "PAIN" -> "PAIN"
            "U", "UNRESPONSIVE" -> "UNRESPONSIVE"
            else -> "ALERT"
        }

        private fun normalizeBpSource(raw: String): String = when (raw.trim().uppercase()) {
            "BLE_GATT_0X1810", "BLE_GATT_0x1810" -> "BLE_GATT_0x1810"
            else -> "MANUAL_CUFF_ENTRY"
        }

        @OptIn(ExperimentalSerializationApi::class)
        internal fun encodeCanonicalBytes(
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
            triageTier: TriageTier,
            patientName: String? = null,
            patientPhone: String? = null,
            patientSex: String? = null,
            patientAge: Int? = null,
            villageName: String? = null
        ): ByteArray {
            val canonical = CanonicalEncounterCbor(
                encounterId = encounterId,
                patientId = patientId,
                cardId = cardId,
                deviceId = deviceId,
                facilityId = facilityId,
                chwUserId = chwUserId,
                rulesetId = rulesetId,
                recordedAtRtc = recordedAtRtc,
                vitals = CanonicalVitalsCbor(
                    spo2Pct = vitals.spo2Pct,
                    heartRateBpm = vitals.heartRateBpm,
                    bodyTempC = vitals.bodyTempC,
                    systolicBpMmHg = vitals.systolicBpMmHg,
                    diastolicBpMmHg = vitals.diastolicBpMmHg,
                    bpSource = normalizeBpSource(vitals.bpSource),
                    signalQualityIdx = vitals.signalQualityIdx,
                    measuredAt = vitals.measuredAt.ifBlank { recordedAtRtc }
                ),
                news2Inputs = CanonicalNews2InputsCbor(
                    respiratoryRateBpm = inputs.respiratoryRateBpm,
                    supplementalOxygen = inputs.supplementalOxygen,
                    consciousnessAcvpu = normalizeAcvpu(inputs.consciousnessAcvpu)
                ),
                news2TotalScore = news2TotalScore,
                triageTier = triageTier.name,
                patientName = patientName,
                patientPhone = patientPhone,
                patientSex = patientSex,
                patientAge = patientAge,
                villageName = villageName
            )
            return cbor.encodeToByteArray(canonical)
        }

        @OptIn(ExperimentalSerializationApi::class)
        internal fun decodeBytesOrNull(cborBytes: ByteArray): CanonicalEncounterCbor? =
            runCatching { cbor.decodeFromByteArray<CanonicalEncounterCbor>(cborBytes) }.getOrNull()
    }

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
        triageTier: TriageTier,
        patientName: String? = null,
        patientPhone: String? = null,
        patientSex: String? = null,
        patientAge: Int? = null,
        villageName: String? = null
    ): SignedEncounterArtifacts {
        val cborBytes = encodeCanonicalBytes(
            encounterId = encounterId,
            patientId = patientId,
            cardId = cardId,
            deviceId = deviceId,
            facilityId = facilityId,
            chwUserId = chwUserId,
            rulesetId = rulesetId,
            recordedAtRtc = recordedAtRtc,
            vitals = vitals,
            inputs = inputs,
            news2TotalScore = news2TotalScore,
            triageTier = triageTier,
            patientName = patientName,
            patientPhone = patientPhone,
            patientSex = patientSex,
            patientAge = patientAge,
            villageName = villageName
        )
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

    @OptIn(ExperimentalSerializationApi::class)
    fun decodeOrNull(cborPayloadB64: String?): CanonicalEncounterCbor? {
        if (cborPayloadB64.isNullOrBlank()) return null
        return runCatching {
            val bytes = Base64.decode(cborPayloadB64, Base64.NO_WRAP)
            decodeBytesOrNull(bytes)
        }.getOrNull()
    }
}
