package org.ruralvitals.mobile.data

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.ruralvitals.mobile.data.local.EncounterSyncStatus
import org.ruralvitals.mobile.data.remote.CardRequest
import org.ruralvitals.mobile.data.remote.RegisterPatientRequest
import org.ruralvitals.mobile.data.repository.OutboxRepository
import org.ruralvitals.mobile.data.repository.SyncPushOutcome
import org.ruralvitals.mobile.domain.model.TriageTier
import org.ruralvitals.mobile.ui.patient.PatientCheckupRecord

class SyncOutcomeAndDtoTest {

    private val json = Json { encodeDefaults = false }

    @Test
    fun registerPatientRequestSerializesToSnakeCase() {
        val req = RegisterPatientRequest(
            patientId = "00000000-0000-4000-8000-000000000001",
            fullName = "Rahima Begum",
            dateOfBirth = "1990-05-01",
            sex = "FEMALE",
            bloodGroup = "O_POS",
            phoneE164 = "+8801711112222",
            villageName = "Char Rajibpur",
            upazila = "Char Rajibpur",
            emergencyContactPhone = null,
            nidOrBrn = null,
            smsConsent = true,
            phoneOwnership = "PERSONAL",
            smsLanguage = "BN",
            smsPin = null,
            registeredFacilityId = "00000000-0000-4000-8000-00000000000a",
            card = CardRequest(nfcUidHex = "04A1B2C3", qrSerialCode = "RVT-QR-1")
        )
        val encoded = json.encodeToString(req)
        assertTrue(encoded.contains("\"patient_id\""))
        assertTrue(encoded.contains("\"full_name\""))
        assertTrue(encoded.contains("\"date_of_birth\""))
        assertTrue(encoded.contains("\"blood_group\""))
        assertTrue(encoded.contains("\"phone_e164\""))
        assertTrue(encoded.contains("\"village_name\""))
        assertTrue(encoded.contains("\"sms_consent\""))
        assertTrue(encoded.contains("\"phone_ownership\""))
        assertTrue(encoded.contains("\"sms_language\""))
        assertTrue(encoded.contains("\"registered_facility_id\""))
        assertTrue(encoded.contains("\"nfc_uid_hex\""))
        assertTrue(encoded.contains("\"qr_serial_code\""))
        assertFalse(encoded.contains("\"fullName\""))
        assertFalse(encoded.contains("\"phoneE164\""))
    }

    @Test
    fun syncPushOutcomeHandlesRetryCountsEndingInZero() {
        assertTrue(SyncPushOutcome(retry = 10, summary = "10 retry").shouldRetryWork)
        assertTrue(SyncPushOutcome(retry = 20, summary = "20 retry").shouldRetryWork)
        assertTrue(SyncPushOutcome(networkError = true, summary = "network error").shouldRetryWork)
        assertTrue(SyncPushOutcome(httpErrorCode = 503, summary = "HTTP 503").shouldRetryWork)
        assertTrue(SyncPushOutcome(httpErrorCode = 429, summary = "HTTP 429").shouldRetryWork)
        val hard400 = SyncPushOutcome(retry = 0, httpErrorCode = 400, summary = "HTTP 400")
        assertFalse(hard400.shouldRetryWork)
        assertTrue(hard400.isHardClientError)
    }

    @Test
    fun detectsEsp32SnakeCaseOutboxRows() {
        assertTrue(
            OutboxRepository.isEsp32RelayedRow(
                vitalsJson = """{"spo2_pct":95,"heart_rate_bpm":88}""",
                news2InputsJson = """{"respiratory_rate_bpm":18}"""
            )
        )
        assertFalse(
            OutboxRepository.isEsp32RelayedRow(
                vitalsJson = """{"spo2Pct":95,"heartRateBpm":88}""",
                news2InputsJson = """{"respiratoryRateBpm":18}"""
            )
        )
    }

    @Test
    fun rejectedEncounterIsNotLabeledSynced() {
        val rejected = PatientCheckupRecord(
            encounterId = "enc-rej",
            patientId = "pat-1",
            timestampLabel = "2026-12-22 10:00",
            triageTier = TriageTier.RED,
            news2Score = 7,
            patientName = "Patient A",
            routedDoctorLabel = "Dr. X",
            syncStatus = EncounterSyncStatus.REJECTED,
            telemetry = null
        )
        assertFalse(rejected.isSynced)
        assertEquals("Rejected (Quarantined)", rejected.syncStatusLabel)

        val dup = rejected.copy(syncStatus = EncounterSyncStatus.DUPLICATE)
        assertTrue(dup.isSynced)
        assertEquals("Synced", dup.syncStatusLabel)

        val pending = rejected.copy(syncStatus = EncounterSyncStatus.PENDING)
        assertFalse(pending.isSynced)
        assertEquals("Pending", pending.syncStatusLabel)
    }
}
