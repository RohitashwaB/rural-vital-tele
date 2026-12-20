package org.ruralvitals.mobile.data.hardware

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.ruralvitals.mobile.domain.model.News2Inputs
import org.ruralvitals.mobile.domain.model.TriageTier
import org.ruralvitals.mobile.domain.model.VitalsFrame
import org.ruralvitals.mobile.domain.triage.DeterministicNews2Engine
import org.ruralvitals.mobile.ui.chw.ChwTriageViewModel
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID

class BlePacketDecoderTest {

    @Test
    fun decodeExtended10ByteEsp32LiveVitalsWithOmronBp() {
        val buf = ByteBuffer.allocate(10).order(ByteOrder.LITTLE_ENDIAN)
            .put(97.toByte())      // spo2 = 97%
            .put(78.toByte())      // hr = 78 bpm
            .putShort(369.toShort()) // temp = 36.9 C
            .put(94.toByte())      // sqi = 94
            .putShort(138.toShort()) // sbp = 138 mmHg
            .putShort(86.toShort())  // dbp = 86 mmHg
            .put(0.toByte())       // bp_source = BLE_GATT_0x1810
            .array()

        val decoded = DualBleGattManager.decodeEsp32LiveVitalsPacket(buf)
        assertEquals(97, decoded.spo2Pct)
        assertEquals(78, decoded.heartRateBpm)
        assertEquals(369, decoded.tempRawX10)
        assertEquals(94, decoded.sqi)
        assertEquals(138, decoded.systolicBpMmHg)
        assertEquals(86, decoded.diastolicBpMmHg)
        assertEquals(0, decoded.bpSourceCode)
    }

    @Test
    fun decodeLegacy5ByteEsp32LiveVitalsDefaultsBpToZero() {
        val buf = ByteBuffer.allocate(5).order(ByteOrder.LITTLE_ENDIAN)
            .put(98.toByte())
            .put(72.toByte())
            .putShort(368.toShort())
            .put(92.toByte())
            .array()

        val decoded = DualBleGattManager.decodeEsp32LiveVitalsPacket(buf)
        assertEquals(98, decoded.spo2Pct)
        assertEquals(72, decoded.heartRateBpm)
        assertEquals(368, decoded.tempRawX10)
        assertEquals(92, decoded.sqi)
        assertEquals(0, decoded.systolicBpMmHg)
        assertEquals(0, decoded.diastolicBpMmHg)
    }

    @Test
    fun decodeOmronSigBloodPressureWithTimestampAndPulse() {
        // flags = 0x06 (mmHg + timestamp + pulse rate)
        val buf = ByteBuffer.allocate(16).order(ByteOrder.LITTLE_ENDIAN)
            .put(0x06.toByte())
            .putShort(142.toShort()) // SBP = 142 mmHg (exp=0, mantissa=142)
            .putShort(91.toShort())  // DBP = 91 mmHg
            .putShort(108.toShort()) // MAP = 108 mmHg
            // 7-byte BLE SIG timestamp (2026-12-15 21:35:00)
            .putShort(2026.toShort()).put(12).put(15).put(21).put(35).put(0)
            // 2-byte Pulse Rate SFLOAT = 84 bpm
            .putShort(84.toShort())
            .array()

        val bp = DualBleGattManager.decodeSigBloodPressure(buf)
        assertNotNull(bp)
        assertEquals(142, bp!!.systolicMmHg)
        assertEquals(91, bp.diastolicMmHg)
        assertEquals(108, bp.meanArterialPressureMmHg)
        assertEquals(84, bp.pulseBpm)
        assertEquals("BLE_GATT_0x1810", bp.source)
    }

    @Test
    fun decodeSigBloodPressureRejectsSfloatNaN() {
        val buf = ByteBuffer.allocate(7).order(ByteOrder.LITTLE_ENDIAN)
            .put(0x00.toByte())
            .putShort(0x07FF.toShort()) // IEEE-11073 NaN
            .putShort(80.toShort())
            .putShort(95.toShort())
            .array()

        assertNull(DualBleGattManager.decodeSigBloodPressure(buf))
    }

    @Test
    fun resolvePatientUuidForEsp32SupportsOfflineCardAndWalkIn() {
        val explicit = "11111111-1111-4111-8111-111111111111"
        assertEquals(
            explicit,
            ChwTriageViewModel.resolvePatientUuidForEsp32(explicit, "CARD-01", "Demo")
        )
        assertEquals(
            explicit,
            ChwTriageViewModel.resolvePatientUuidForEsp32(null, explicit, "Walk-in Patient")
        )
        val offlineCardUuid = ChwTriageViewModel.resolvePatientUuidForEsp32(null, "04A1B2C3", "Walk-in")
        assertNotNull(UUID.fromString(offlineCardUuid))
        val walkInUuid = ChwTriageViewModel.resolvePatientUuidForEsp32("PT-01234", "", "Walk-in Patient")
        assertNotNull(UUID.fromString(walkInUuid))
    }

    @Test
    fun decodeEcgStreamAndStatusPackets() {
        val streamBuf = ByteBuffer.allocate(42).order(ByteOrder.LITTLE_ENDIAN)
        streamBuf.putShort(7.toShort())
        for (i in 0 until 20) streamBuf.putShort((i * 5 - 20).toShort())
        val samples = DualBleGattManager.decodeEcgStreamPacket(streamBuf.array())
        assertEquals(20, samples.size)
        assertEquals(-20, samples.first())
        assertEquals(75, samples.last())

        val status = DualBleGattManager.decodeEcgStatusPacket(byteArrayOf(0, 74, 0, 95))
        assertNotNull(status)
        assertEquals(false, status!!.leadsOff)
        assertEquals(74, status.ecgHrBpm)
        assertEquals(95, status.sqi)
        assertEquals(false, status.settling)
        assertEquals(false, status.clipped)
        assertEquals(false, status.leadInverted)

        // Extended flags in byte[2]: noisy (0x02) | settling (0x04) | clipped (0x08) | leadInverted (0x10) = 0x1E
        val flagged = DualBleGattManager.decodeEcgStatusPacket(byteArrayOf(0, 0, 0x1E, 30))
        assertNotNull(flagged)
        assertEquals(2, flagged!!.rhythm)
        assertEquals(true, flagged.settling)
        assertEquals(true, flagged.clipped)
        assertEquals(true, flagged.leadInverted)

        // Off-tree EcgRingBuffer microvolt-to-mV conversion and wrap-around
        val rb = EcgRingBuffer(capacity = 5)
        rb.pushMicrovolts(listOf(1000, -500, 250, 0, 750, 1500))
        val snap = FloatArray(5)
        val cursor = rb.snapshot(snap)
        assertEquals(1, cursor)
        assertEquals(1.5f, snap[0], 0.001f)
        assertEquals(-0.5f, snap[1], 0.001f)
    }

    @Test
    fun decodeSigPlxAndGlucoseMeasurements() {
        // 0x2A5E: flags=0, SpO2=97 (exp=0), PR=72 (exp=0)
        val plxBuf = ByteBuffer.allocate(5).order(ByteOrder.LITTLE_ENDIAN)
            .put(0.toByte()).putShort(97.toShort()).putShort(72.toShort()).array()
        assertEquals(97 to 72, DualBleGattManager.decodeSigPlxSpO2(plxBuf))

        // 0x2A18 compact: flags=0x04 (mol/L), glucose = 6.0 mmol/L = 0.006 mol/L -> mantissa=6, exp=-3 (0xD006)
        val glucRaw = (0xD shl 12) or 6
        val glucBuf = ByteBuffer.allocate(3).order(ByteOrder.LITTLE_ENDIAN)
            .put(0x04.toByte()).putShort(glucRaw.toShort()).array()
        assertEquals(108, DualBleGattManager.decodeSigGlucoseMgDl(glucBuf))
    }

    @Test
    fun absentTempAndClearedHrNeverTriggerNews2Red() {
        assertNull(DualBleGattManager.decodeBodyTempC(0))
        assertEquals(36.9, DualBleGattManager.decodeBodyTempC(369)!!, 0.001)

        val engine = DeterministicNews2Engine()
        assertEquals(0, engine.scoreTemperature(0.0))
        assertEquals(0, engine.scoreHeartRate(0))

        val eval = engine.evaluate(
            VitalsFrame(
                spo2Pct = 98,
                heartRateBpm = 0,
                bodyTempC = 0.0,
                systolicBpMmHg = 118,
                diastolicBpMmHg = 76,
                bpSource = "ESP32_0xFFE0",
                signalQualityIdx = 90,
                measuredAt = "2026-12-20T00:00:00Z"
            ),
            News2Inputs(
                respiratoryRateBpm = 16,
                supplementalOxygen = false,
                consciousnessAcvpu = "A"
            )
        )
        assertEquals(0, eval.score.tempSubscore)
        assertEquals(0, eval.heartRateSubscore)
        assertEquals(TriageTier.GREEN, eval.tier)
    }
}
