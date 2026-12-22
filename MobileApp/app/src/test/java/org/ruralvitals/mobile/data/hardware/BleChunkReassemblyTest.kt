package org.ruralvitals.mobile.data.hardware

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.ByteArrayOutputStream

class BleChunkReassemblyTest {

    private fun buildPayload(status: Int, extra: Int? = null, body: ByteArray = ByteArray(0)): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(status)
        if (status == DualBleGattManager.REC_MISSING_VITALS) {
            out.write(extra ?: 0)
        }
        out.write(body.size and 0xFF)
        out.write((body.size ushr 8) and 0xFF)
        out.write(body)
        return out.toByteArray()
    }

    private fun chunkPayload(payload: ByteArray, mtu: Int): List<ByteArray> {
        val perChunk = maxOf(1, mtu - 3 - 2)
        val chunks = mutableListOf<ByteArray>()
        var offset = 0
        var seq = 0
        while (offset < payload.size || chunks.isEmpty()) {
            val end = minOf(offset + perChunk, payload.size)
            val isLast = end >= payload.size
            val chunk = ByteArray(2 + (end - offset))
            chunk[0] = (seq and 0xFF).toByte()
            chunk[1] = if (isLast) DualBleGattManager.REC_FLAG_LAST.toByte() else 0
            System.arraycopy(payload, offset, chunk, 2, end - offset)
            chunks.add(chunk)
            offset = end
            seq++
        }
        return chunks
    }

    @Test
    fun reassemblesMultiChunkRecordAtMtu23AndMtu247() {
        // Minimal valid CBOR empty map (0xA0) + 64-byte signature
        val cbor = byteArrayOf(0xA0.toByte())
        val sig = ByteArray(64) { (it + 1).toByte() }
        val payload = buildPayload(DualBleGattManager.REC_OK_NO_NFC, body = cbor + sig)

        for (mtu in listOf(23, 247)) {
            val chunks = chunkPayload(payload, mtu)
            val parsed = DualBleGattManager.reassembleRecordChunks(chunks)
            assertEquals(DualBleGattManager.REC_OK_NO_NFC, parsed.status)
            assertArrayEquals(cbor, parsed.cborBytes)
            assertArrayEquals(sig, parsed.sigRaw)
        }
    }

    @Test
    fun parsesMissingVitalsStatusWithBitmask() {
        val payload = buildPayload(DualBleGattManager.REC_MISSING_VITALS, extra = 0x05)
        val parsed = DualBleGattManager.reassembleRecordChunks(chunkPayload(payload, 23))
        assertEquals(DualBleGattManager.REC_MISSING_VITALS, parsed.status)
        assertEquals(0x05, parsed.extra)
        assertEquals(0, parsed.cborBytes.size)
        assertEquals(0, parsed.sigRaw.size)
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsOutOfOrderChunkSequence() {
        val payload = buildPayload(DualBleGattManager.REC_OK, body = byteArrayOf(0xA0.toByte()) + ByteArray(64))
        val chunks = chunkPayload(payload, 23).toMutableList()
        chunks[1] = chunks[1].clone().also { it[0] = 5 }
        DualBleGattManager.reassembleRecordChunks(chunks)
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsTruncatedStreamMissingLastFlag() {
        val payload = buildPayload(DualBleGattManager.REC_OK, body = byteArrayOf(0xA0.toByte()) + ByteArray(64))
        val chunks = chunkPayload(payload, 23).dropLast(1)
        DualBleGattManager.reassembleRecordChunks(chunks)
    }
}
