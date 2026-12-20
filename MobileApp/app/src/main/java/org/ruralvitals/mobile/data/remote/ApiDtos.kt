package org.ruralvitals.mobile.data.remote

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

/** Generic backend response envelope. */
@Serializable
data class ApiEnvelope<T>(
    val success: Boolean,
    val statusCode: Int,
    val message: String,
    val data: T?,
    val meta: JsonElement?
)

@Serializable
data class LoginRequest(
    val identifier: String?,
    val username: String?,
    val password: String,
    val deviceFingerprint: String? = null
)

@Serializable
data class LoginResponse(
    val accessToken: String,
    val refreshToken: String,
    val tokenType: String,
    val accessTokenExpiresIn: Long?,
    val refreshTokenExpiresAt: String?,
    val user: UserSummary?,
    val access_token: String?,
    val refresh_token: String?,
    val role: String?
)

@Serializable
data class UserSummary(
    val userId: String,
    val username: String,
    val fullName: String,
    val role: String,
    val facilityId: String?,
    val facilityName: String?,
    val bmdcRegNo: String?
)

@Serializable
data class RefreshRequest(
    val refreshToken: String,
    val deviceFingerprint: String? = null
)

@Serializable
data class LogoutRequest(
    val refreshToken: String
)

@Serializable
data class LogoutResponse(
    val revoked: Boolean
)

@Serializable
data class EnrollDeviceRequest(
    @SerialName("hardware_serial") val hardwareSerial: String,
    @SerialName("assigned_facility_id") val assignedFacilityId: String,
    @SerialName("assigned_chw_id") val assignedChwId: String?,
    @SerialName("public_key_pem") val publicKeyPem: String,
    @SerialName("firmware_version") val firmwareVersion: String
)

@Serializable
data class DeviceView(
    val deviceId: String,
    val hardwareSerial: String,
    val assignedFacilityId: String?,
    val assignedChwId: String?,
    val firmwareVersion: String?,
    val status: String?,
    val enrolledAt: String?,
    val revokedAt: String?,
    val revocationReason: String?,
    val jwkThumbprint: String?
)

@Serializable
data class JwksResponse(
    val keys: List<Jwk>,
    val revokedKids: List<String>?
)

@Serializable
data class Jwk(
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

@Serializable
data class RulesetView(
    val rulesetId: String?,
    val versionTag: String,
    val thresholds: Map<String, JsonElement>?,
    val sha256Digest: String?,
    val adminSignatureB64: String?,
    val isActive: Boolean?,
    val publishedAt: String?
)

@Serializable
data class RegisterPatientRequest(
    val patientId: String?,
    val fullName: String,
    val dateOfBirth: String,
    val sex: String?,
    val bloodGroup: String?,
    val phoneE164: String,
    val villageName: String,
    val upazila: String,
    val emergencyContactPhone: String?,
    val nidOrBrn: String?,
    val smsConsent: Boolean?,
    val phoneOwnership: String?,
    val smsLanguage: String?,
    val smsPin: String?,
    val registeredFacilityId: String?,
    val card: CardRequest?
)

@Serializable
data class CardRequest(
    val nfcUidHex: String,
    val qrSerialCode: String
)

@Serializable
data class PatientView(
    val patientId: String,
    val fullName: String,
    val dateOfBirth: String?,
    val sex: String?,
    val bloodGroup: String?,
    val phoneE164: String?,
    val villageName: String?,
    val upazila: String?,
    val emergencyContactPhone: String?,
    val smsConsent: Boolean,
    val phoneOwnership: String?,
    val smsLanguage: String?,
    val hasSmsPin: Boolean,
    val userId: String?,
    val registeredByUserId: String?,
    val registeredFacilityId: String?,
    val facilityName: String?,
    val cards: List<CardView>?,
    val createdAt: String?,
    val updatedAt: String?,
    val syncSeq: String?
)

@Serializable
data class CardView(
    val cardId: String?,
    val nfcUidHex: String?,
    val qrSerialCode: String?,
    val cardStatus: String?,
    val issuedAt: String?,
    val revokedAt: String?
)

@Serializable
data class PatientListResponse(
    val data: List<PatientView>,
    val meta: JsonElement?
)

/** Sync push request envelope (max 50 encounters). Wire names match backend sync.validation.ts. */
@Serializable
data class SyncPushRequest(
    @SerialName("client_device_uuid") val clientDeviceUuid: String?,
    val encounters: List<EncounterSyncItemInput>
)

@Serializable
data class EncounterSyncItemInput(
    @SerialName("encounter_id") val encounterId: String?,
    val uuid: String?,
    @SerialName("device_id") val deviceId: String?,
    @SerialName("cbor_payload_b64") val cborPayloadB64: String?,
    @SerialName("cbor_b64") val cborB64: String?,
    @SerialName("payload_sha256_hex") val payloadSha256Hex: String?,
    @SerialName("ecdsa_sig_raw_hex") val ecdsaSigRawHex: String?,
    @SerialName("sig_b64") val sigB64: String?,
    @SerialName("sig_hex") val sigHex: String?,
    @SerialName("recorded_at_rtc") val recordedAtRtc: String?,
    @SerialName("ruleset_id") val rulesetId: String?
)

@Serializable
data class SyncPushResponse(
    val batchId: String?,
    val submitted: Int?,
    val counts: SyncCounts?,
    val accepted: List<SyncItemResult>?,
    val duplicate: List<SyncItemResult>?,
    val retry: List<SyncItemResult>?,
    val rejected: List<SyncItemResult>?,
    val results: List<SyncItemResult>?
)

@Serializable
data class SyncCounts(
    val accepted: Int?,
    val duplicate: Int?,
    val retry: Int?,
    val rejected: Int?
)

@Serializable
data class SyncItemResult(
    val uuid: String?,
    val encounterId: String?,
    val status: String?,
    val reason: String?,
    val message: String?,
    val retryable: Boolean?,
    val tier: String?,
    val news2TotalScore: Int?,
    val referralId: String?,
    val duplicateOf: String?
)

@Serializable
data class SyncPullResponse(
    val cursor: String?,
    @SerialName("next_cursor") val nextCursor: String?,
    val cursors: Map<String, String>?,
    val since: String?,
    val hasMore: Boolean?,
    val patients: List<PatientView>?,
    val cards: List<CardView>?,
    val encounters: List<EncounterPullRow>?,
    val referrals: List<ReferralView>?,
    val prescriptions: List<PrescriptionView>?,
    @SerialName("revoked_devices") val revokedDevices: List<RevokedDevice>?,
    @SerialName("latest_ruleset") val latestRuleset: LatestRuleset?,
    @SerialName("drug_formulary") val drugFormulary: List<DrugFormularyView>?
)

@Serializable
data class EncounterPullRow(
    val encounterId: String?,
    val patientId: String?,
    val cardId: String?,
    val deviceId: String?,
    val chwUserId: String?,
    val facilityId: String?,
    val rulesetId: String?,
    val recordedAtRtc: String?,
    val receivedAtServer: String?,
    val news2TotalScore: Int?,
    val triageTier: String?,
    val triggeredParams: JsonElement?,
    val payloadSha256Hex: String?,
    val signatureVerified: Boolean?,
    val syncSeq: String?
)

@Serializable
data class ReferralView(
    val referralId: String?,
    val encounterId: String?,
    val patientId: String?,
    val patient: JsonElement?,
    val fromFacility: JsonElement?,
    val toFacility: JsonElement?,
    val assignedDoctorId: String?,
    val assignedDoctorName: String?,
    val initialTier: String?,
    val effectiveTier: String?,
    val overrideReason: String?,
    val status: String?,
    val news2TotalScore: Int?,
    val referredAt: String?,
    val seenAt: String?,
    val resolvedAt: String?,
    val syncSeq: String?
)

@Serializable
data class ReferralListResponse(
    val data: List<ReferralView>,
    val meta: JsonElement?
)

@Serializable
data class CreateReferralRequest(
    val encounterId: String,
    val toFacilityId: String?,
    val reason: String?
)

@Serializable
data class PrescriptionView(
    val prescriptionId: String?,
    val prescriptionCode: String?,
    val encounterId: String?,
    val diagnosisId: String?,
    val patientId: String?,
    val doctorUserId: String?,
    val facilityId: String?,
    val doctorNotes: String?,
    val issuedAt: String?,
    val validUntil: String?,
    val diagnosis: JsonElement?,
    val items: List<JsonElement>?,
    val syncSeq: String?
)

@Serializable
data class DrugFormularyView(
    val drugId: String?,
    val genericName: String?,
    val brandExample: String?,
    val dosageForm: String?,
    val strengthLabel: String?,
    val defaultSigCode: String?,
    val isEssentialList: Boolean?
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

@Serializable
data class HealthResponse(
    val status: String?,
    val database: String?,
    val redis: String?,
    val websocketClients: Int?
)
