package org.ruralvitals.mobile.domain.model

import kotlinx.serialization.Serializable

/** Immutable NEWS2 scoring result. */
@Serializable
data class News2Score(
    val totalScore: Int,
    val respSubscore: Int,
    val spo2Subscore: Int,
    val sbpSubscore: Int,
    val tempSubscore: Int,
    val avpuSubscore: Int,
    val o2Subscore: Int,
    val triggeredParamMask: Int
)

/** Triage tier per backend enum TriageTier (GREEN/YELLOW/RED). */
@Serializable
enum class TriageTier { GREEN, YELLOW, RED }

/** Live vitals frame captured from BLE / manual entry. */
@Serializable
data class VitalsFrame(
    val spo2Pct: Int,
    val heartRateBpm: Int,
    val bodyTempC: Double,
    val systolicBpMmHg: Int,
    val diastolicBpMmHg: Int,
    val bpSource: String,
    val signalQualityIdx: Int,
    val measuredAt: String
)

/** NEWS2 manual inputs (respiratory rate, O2, consciousness). */
@Serializable
data class News2Inputs(
    val respiratoryRateBpm: Int,
    val supplementalOxygen: Boolean,
    val consciousnessAcvpu: String
)

/** Encounter record persisted in Room outbox / synced to backend. */
@Serializable
data class EncounterRecord(
    val encounterId: String,
    val patientId: String?,
    val cardId: String?,
    val deviceId: String,
    val facilityId: String?,
    val chwUserId: String?,
    val rulesetId: String?,
    val recordedAtRtc: String,
    val vitals: VitalsFrame,
    val news2Inputs: News2Inputs,
    val news2TotalScore: Int,
    val triageTier: TriageTier,
    val cborPayloadB64: String?,
    val payloadSha256Hex: String?,
    val ecdsaSigRawHex: String?,
    val synced: Boolean = false,
    val syncSeq: String? = null
)

/** Patient profile from backend. */
@Serializable
data class PatientProfile(
    val patientId: String,
    val fullName: String,
    val dateOfBirth: String?,
    val sex: String?,
    val bloodGroup: String?,
    val phoneE164: String?,
    val villageName: String?,
    val upazila: String?,
    val smsConsent: Boolean,
    val userId: String?,
    val facilityName: String?
)

/** Referral item for the referral queue. */
@Serializable
data class ReferralItem(
    val referralId: String,
    val encounterId: String,
    val patientId: String,
    val patientFullName: String?,
    val initialTier: TriageTier?,
    val effectiveTier: TriageTier?,
    val status: String,
    val referredAt: String?,
    val news2TotalScore: Int?
)

/** JWKS key for device P-256 verification + revocation. */
@Serializable
data class JwksKey(
    val kty: String,
    val crv: String,
    val x: String,
    val y: String,
    val kid: String,
    val use: String?,
    val alg: String?,
    val status: String?,
    val revokedAt: String?,
    val serial: String?
)
