package org.ruralvitals.mobile.data.crypto

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.ruralvitals.mobile.domain.model.News2Inputs
import org.ruralvitals.mobile.domain.model.TriageTier
import org.ruralvitals.mobile.domain.model.VitalsFrame

class EncounterCborSignerTest {

    @Test
    fun canonicalCborRoundTripsAndNormalizesEnums() {
        val bytes = EncounterCborSigner.encodeCanonicalBytes(
            encounterId = "00000000-0000-4000-8000-0000000000e1",
            patientId = "00000000-0000-4000-8000-0000000000p1",
            cardId = null,
            deviceId = "00000000-0000-4000-8000-0000000000d1",
            facilityId = "00000000-0000-4000-8000-0000000000f1",
            chwUserId = "00000000-0000-4000-8000-0000000000c1",
            rulesetId = "00000000-0000-4000-8000-0000000000r1",
            recordedAtRtc = "2026-12-22T12:00:00Z",
            vitals = VitalsFrame(
                spo2Pct = 92,
                heartRateBpm = 112,
                bodyTempC = 38.4,
                systolicBpMmHg = 98,
                diastolicBpMmHg = 64,
                bpSource = "ble_gatt_0x1810",
                signalQualityIdx = 88,
                measuredAt = ""
            ),
            inputs = News2Inputs(
                respiratoryRateBpm = 24,
                supplementalOxygen = true,
                consciousnessAcvpu = "v"
            ),
            news2TotalScore = 12,
            triageTier = TriageTier.RED,
            patientName = "Rahima Khatun",
            patientAge = 42,
            villageName = "Char Rajibpur"
        )

        val decoded = EncounterCborSigner.decodeBytesOrNull(bytes)
        assertNotNull(decoded)
        assertEquals("00000000-0000-4000-8000-0000000000e1", decoded!!.encounterId)
        assertEquals("BLE_GATT_0x1810", decoded.vitals.bpSource)
        assertEquals("2026-12-22T12:00:00Z", decoded.vitals.measuredAt)
        assertEquals("VOICE", decoded.consciousnessAcvpu)
        assertEquals(true, decoded.supplementalOxygen)
        assertEquals(92, decoded.spo2Pct)
        assertEquals(112, decoded.heartRateBpm)
        assertEquals(12, decoded.news2TotalScore)
        assertEquals("RED", decoded.triageTier)
        assertEquals("Rahima Khatun", decoded.patientName)
        assertEquals(42, decoded.patientAge)
        assertEquals("Char Rajibpur", decoded.villageName)
    }

    @Test
    fun decodeBytesOrNullRejectsGarbagePayload() {
        assertNull(EncounterCborSigner.decodeBytesOrNull(byteArrayOf(0xFF.toByte(), 0xFE.toByte(), 0x01)))
    }
}
