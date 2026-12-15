package org.ruralvitals.mobile.data.hardware

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.Context
import android.os.Build
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withTimeoutOrNull
import org.ruralvitals.mobile.data.local.EncounterEntity
import org.ruralvitals.mobile.data.repository.OutboxRepository
import org.ruralvitals.mobile.domain.model.News2Inputs
import org.ruralvitals.mobile.domain.model.VitalsFrame
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.time.Instant
import java.util.ArrayDeque
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.math.pow

enum class BleLinkState {
    DISCONNECTED,
    CONNECTING,
    READY
}

data class BpMeasurement(
    val systolicMmHg: Int,
    val diastolicMmHg: Int,
    val meanArterialPressureMmHg: Int,
    val source: String = "BLE_GATT_0x1810"
)

/** Signed ESP32 encounter reassembled from 0xFFE7 indications (CBOR + trailing sig64). */
data class RelayedEsp32Record(
    val status: Int,
    val extra: Int?,
    val cborBytes: ByteArray,
    val sigRaw: ByteArray,
    val fields: Map<String, Any?>
)

/** Minimal generic CBOR decoder for the ESP32 encounter map (text/int/float/bool/null/nested). */
object Esp32CborParser {
    fun decodeTopLevelMap(bytes: ByteArray): Map<String, Any?> {
        val pos = intArrayOf(0)
        val value = readValue(bytes, pos)
        @Suppress("UNCHECKED_CAST")
        return value as? Map<String, Any?> ?: error("CBOR top level is not a map")
    }

    private fun readU32(bytes: ByteArray, pos: IntArray): Long {
        var v = 0L
        repeat(4) { v = (v shl 8) or (bytes[pos[0]++].toLong() and 0xFF) }
        return v
    }

    private fun readU64(bytes: ByteArray, pos: IntArray): Long {
        var v = 0L
        repeat(8) { v = (v shl 8) or (bytes[pos[0]++].toLong() and 0xFF) }
        return v
    }

    private fun readValue(bytes: ByteArray, pos: IntArray): Any? {
        val initial = bytes[pos[0]++].toInt() and 0xFF
        val major = initial shr 5
        val ai = initial and 0x1F
        if (major == 7) {
            return when (ai) {
                20 -> false
                21 -> true
                22 -> null
                25 -> {
                    val h = ((bytes[pos[0]++].toInt() and 0xFF) shl 8) or (bytes[pos[0]++].toInt() and 0xFF)
                    val sign = if ((h shr 15) and 1 == 1) -1.0 else 1.0
                    val exp = (h shr 10) and 0x1F
                    val frac = h and 0x3FF
                    sign * when {
                        exp == 0 -> (frac / 1024.0) * Math.pow(2.0, -14.0)
                        exp == 31 -> if (frac == 0) Double.POSITIVE_INFINITY else Double.NaN
                        else -> (1.0 + frac / 1024.0) * Math.pow(2.0, (exp - 15).toDouble())
                    }
                }
                26 -> Float.fromBits(readU32(bytes, pos).toInt()).toDouble()
                27 -> Double.fromBits(readU64(bytes, pos))
                24 -> bytes[pos[0]++].toInt() and 0xFF
                else -> null
            }
        }
        val arg: Long = when {
            ai < 24 -> ai.toLong()
            ai == 24 -> (bytes[pos[0]++].toInt() and 0xFF).toLong()
            ai == 25 -> (((bytes[pos[0]++].toInt() and 0xFF) shl 8) or (bytes[pos[0]++].toInt() and 0xFF)).toLong()
            ai == 26 -> readU32(bytes, pos)
            ai == 27 -> readU64(bytes, pos)
            else -> error("Unsupported CBOR additional info $ai")
        }
        return when (major) {
            0 -> arg
            1 -> -1 - arg
            2 -> bytes.copyOfRange(pos[0], (pos[0] + arg).toInt()).also { pos[0] += arg.toInt() }
            3 -> {
                val s = String(bytes, pos[0], arg.toInt(), Charsets.UTF_8)
                pos[0] += arg.toInt()
                s
            }
            4 -> List(arg.toInt()) { readValue(bytes, pos) }
            5 -> {
                val map = LinkedHashMap<String, Any?>()
                repeat(arg.toInt()) {
                    val key = readValue(bytes, pos) as String
                    map[key] = readValue(bytes, pos)
                }
                map
            }
            else -> error("Unsupported CBOR major type $major")
        }
    }
}

@Singleton
@SuppressLint("MissingPermission")
class DualBleGattManager @Inject constructor(
    @ApplicationContext private val appContext: Context,
    private val outboxRepository: OutboxRepository
) {
    companion object {
        val UUID_ESP32_SERVICE: UUID = UUID.fromString("0000ffe0-0000-1000-8000-00805f9b34fb")
        val UUID_ESP32_VITALS_CHAR: UUID = UUID.fromString("0000ffe4-0000-1000-8000-00805f9b34fb")
        val UUID_ESP32_TRIAGE_CHAR: UUID = UUID.fromString("0000ffe6-0000-1000-8000-00805f9b34fb")
        val UUID_ESP32_RECORD_CHAR: UUID = UUID.fromString("0000ffe7-0000-1000-8000-00805f9b34fb")
        val UUID_ESP32_TIME_SYNC: UUID = UUID.fromString("0000ffe2-0000-1000-8000-00805f9b34fb")
        val UUID_ESP32_MEAS_CTRL: UUID = UUID.fromString("0000ffe3-0000-1000-8000-00805f9b34fb")
        val UUID_ESP32_MANUAL_INPUTS: UUID = UUID.fromString("0000ffe5-0000-1000-8000-00805f9b34fb")
        val UUID_ESP32_ACK: UUID = UUID.fromString("0000ffef-0000-1000-8000-00805f9b34fb")
        val UUID_ESP32_CONTEXT: UUID = UUID.fromString("0000fff0-0000-1000-8000-00805f9b34fb")
        val UUID_SIG_BP_SERVICE: UUID = UUID.fromString("00001810-0000-1000-8000-00805f9b34fb")
        val UUID_SIG_BP_MEASUREMENT: UUID = UUID.fromString("00002a35-0000-1000-8000-00805f9b34fb")
        val UUID_SIG_BP_INTERMEDIATE: UUID = UUID.fromString("00002a36-0000-1000-8000-00805f9b34fb")
        val UUID_CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")

        const val TARGET_MTU = 247
        const val REC_FLAG_LAST = 0x01
        const val REC_OK = 0x00
        const val REC_OK_NO_NFC = 0x04
        const val REC_MISSING_VITALS = 0x10
    }

    private val bluetoothAdapter: BluetoothAdapter? by lazy {
        (appContext.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
    }

    private val gattClients = mutableMapOf<String, BluetoothGatt>()
    private val cccdWriteQueue = ArrayDeque<Triple<BluetoothGatt, BluetoothGattDescriptor, ByteArray>>()
    private var writingDescriptor = false

    private var esp32Gatt: BluetoothGatt? = null
    private var esp32RecordEnabled = false
    private var writingIndicationCccd = false
    private val pendingAckEncounterIds = mutableSetOf<String>()

    private val writeResults = mutableMapOf<UUID, CompletableDeferred<Boolean>>()

    private val recordBuffer = ByteArrayOutputStream()
    private var recordNextSeq = 0
    private var recordDeferred: CompletableDeferred<RelayedEsp32Record>? = null

    private val _esp32Triage = MutableStateFlow<Pair<Int, Char>?>(null)
    val esp32Triage: StateFlow<Pair<Int, Char>?> = _esp32Triage.asStateFlow()

    private val _negotiatedMtu = MutableStateFlow(23)
    val negotiatedMtu: StateFlow<Int> = _negotiatedMtu.asStateFlow()

    private val _esp32State = MutableStateFlow(BleLinkState.DISCONNECTED)
    val esp32State: StateFlow<BleLinkState> = _esp32State.asStateFlow()

    private val _bpCuffState = MutableStateFlow(BleLinkState.DISCONNECTED)
    val bpCuffState: StateFlow<BleLinkState> = _bpCuffState.asStateFlow()

    private val _liveVitals = MutableStateFlow<VitalsFrame?>(null)
    val liveVitals: StateFlow<VitalsFrame?> = _liveVitals.asStateFlow()

    private val _bpMeasurement = MutableStateFlow<BpMeasurement?>(null)
    val bpMeasurement: StateFlow<BpMeasurement?> = _bpMeasurement.asStateFlow()

    private val gattCallback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
            val address = gatt.device?.address ?: return
            if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                gatt.discoverServices()
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                if (esp32Gatt == gatt) {
                    esp32Gatt = null
                    esp32RecordEnabled = false
                    recordDeferred?.completeExceptionally(IllegalStateException("ESP32 disconnected mid-transfer"))
                    recordDeferred = null
                }
                gattClients.remove(address)?.close()
                updateConnectionFlags(address, BleLinkState.DISCONNECTED)
            }
        }

        override fun onMtuChanged(gatt: BluetoothGatt, mtu: Int, status: Int) {
            _negotiatedMtu.value = mtu
            drainDescriptorQueue()
        }

        override fun onCharacteristicWrite(
            gatt: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            status: Int
        ) {
            val deferred = synchronized(writeResults) { writeResults.remove(characteristic.uuid) }
            deferred?.complete(status == BluetoothGatt.GATT_SUCCESS)
        }

        override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
            if (status != BluetoothGatt.GATT_SUCCESS) return
            val address = gatt.device?.address ?: return

            gatt.getService(UUID_ESP32_SERVICE)?.let { svc ->
                esp32Gatt = gatt
                _esp32State.value = BleLinkState.READY
                svc.getCharacteristic(UUID_ESP32_VITALS_CHAR)?.let { chr ->
                    enableNotifications(gatt, chr)
                }
                svc.getCharacteristic(UUID_ESP32_TRIAGE_CHAR)?.let { chr ->
                    enableNotifications(gatt, chr)
                }
                svc.getCharacteristic(UUID_ESP32_RECORD_CHAR)?.let { chr ->
                    enableIndications(gatt, chr)
                }
                flushPendingRecordAcks()
            }

            gatt.getService(UUID_SIG_BP_SERVICE)?.let { bpSvc ->
                _bpCuffState.value = BleLinkState.READY
                bpSvc.getCharacteristic(UUID_SIG_BP_MEASUREMENT)?.let { chr ->
                    enableNotifications(gatt, chr)
                }
                bpSvc.getCharacteristic(UUID_SIG_BP_INTERMEDIATE)?.let { chr ->
                    enableNotifications(gatt, chr)
                }
            }

            if (gatt.getService(UUID_ESP32_SERVICE) == null && gatt.getService(UUID_SIG_BP_SERVICE) == null) {
                updateConnectionFlags(address, BleLinkState.READY)
            }
            if (!gatt.requestMtu(TARGET_MTU)) {
                drainDescriptorQueue()
            }
        }

        override fun onDescriptorWrite(
            gatt: BluetoothGatt,
            descriptor: BluetoothGattDescriptor,
            status: Int
        ) {
            writingDescriptor = false
            if (descriptor.characteristic.uuid == UUID_ESP32_RECORD_CHAR && status == BluetoothGatt.GATT_SUCCESS) {
                esp32RecordEnabled = true
            }
            drainDescriptorQueue()
        }

        @Deprecated("Deprecated in Java")
        override fun onCharacteristicChanged(
            gatt: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic
        ) {
            @Suppress("DEPRECATION")
            val bytes = characteristic.value ?: return
            handleCharacteristicPayload(characteristic.uuid, bytes)
        }

        override fun onCharacteristicChanged(
            gatt: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            value: ByteArray
        ) {
            handleCharacteristicPayload(characteristic.uuid, value)
        }
    }

    fun connect(deviceAddress: String, isBpCuff: Boolean = false) {
        val adapter = bluetoothAdapter ?: return
        if (!adapter.isEnabled) return
        val device = runCatching { adapter.getRemoteDevice(deviceAddress) }.getOrNull() ?: return

        gattClients.remove(deviceAddress)?.close()
        if (isBpCuff) {
            _bpCuffState.value = BleLinkState.CONNECTING
        } else {
            _esp32State.value = BleLinkState.CONNECTING
        }

        val gatt = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            device.connectGatt(appContext, false, gattCallback, android.bluetooth.BluetoothDevice.TRANSPORT_LE)
        } else {
            device.connectGatt(appContext, false, gattCallback)
        }
        if (gatt != null) {
            gattClients[deviceAddress] = gatt
        }
    }

    fun disconnectAll() {
        recordDeferred?.completeExceptionally(IllegalStateException("BLE disconnectAll during record fetch"))
        recordDeferred = null
        esp32Gatt = null
        esp32RecordEnabled = false
        gattClients.values.forEach { runCatching { it.close() } }
        gattClients.clear()
        cccdWriteQueue.clear()
        writingDescriptor = false
        _esp32State.value = BleLinkState.DISCONNECTED
        _bpCuffState.value = BleLinkState.DISCONNECTED
    }

    fun injectSimulatedFrame(frame: VitalsFrame) {
        _liveVitals.value = frame
    }

    private fun uuidToBytes(value: String): ByteArray {
        val uuid = UUID.fromString(value)
        val buf = ByteBuffer.allocate(16).order(ByteOrder.BIG_ENDIAN)
        buf.putLong(uuid.mostSignificantBits)
        buf.putLong(uuid.leastSignificantBits)
        return buf.array()
    }

    private fun acvpuToEnum(value: String): Int = when (value.uppercase()) {
        "A", "ALERT" -> 0
        "C", "CONFUSION" -> 1
        "V", "VOICE" -> 2
        "P", "PAIN" -> 3
        "U", "UNRESPONSIVE" -> 4
        else -> 0
    }

    private fun esp32Characteristic(uuid: UUID): BluetoothGattCharacteristic? =
        esp32Gatt?.getService(UUID_ESP32_SERVICE)?.getCharacteristic(uuid)

    private suspend fun writeEsp32Characteristic(uuid: UUID, bytes: ByteArray, timeoutMs: Long = 3000): Boolean {
        val gatt = esp32Gatt ?: return false
        val chr = esp32Characteristic(uuid) ?: return false
        val deferred = CompletableDeferred<Boolean>()
        synchronized(writeResults) { writeResults[uuid] = deferred }
        val started: Boolean = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            gatt.writeCharacteristic(chr, bytes, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == BluetoothGatt.GATT_SUCCESS
        } else {
            @Suppress("DEPRECATION")
            chr.value = bytes
            @Suppress("DEPRECATION")
            gatt.writeCharacteristic(chr)
        }
        if (!started) {
            synchronized(writeResults) { writeResults.remove(uuid) }
            return false
        }
        val ok = withTimeoutOrNull(timeoutMs) { deferred.await() } ?: false
        if (!ok) synchronized(writeResults) { writeResults.remove(uuid) }
        return ok
    }

    @Synchronized
    private fun feedRecordChunk(chunk: ByteArray) {
        val deferred = recordDeferred ?: return
        try {
            require(chunk.size >= 2) { "FFE7 chunk too short" }
            val seq = chunk[0].toInt() and 0xFF
            val flags = chunk[1].toInt() and 0xFF
            require(seq == recordNextSeq) { "FFE7 chunk seq $seq, expected $recordNextSeq" }
            recordBuffer.write(chunk, 2, chunk.size - 2)
            recordNextSeq++
            if (flags and REC_FLAG_LAST != 0) {
                val payload = recordBuffer.toByteArray()
                require(payload.isNotEmpty()) { "FFE7 payload empty" }
                val status = payload[0].toInt() and 0xFF
                var pos = 1
                var extra: Int? = null
                if (status == REC_MISSING_VITALS) {
                    require(payload.size >= 2) { "FFE7 missing-vitals payload truncated" }
                    extra = payload[pos++].toInt() and 0xFF
                }
                require(payload.size >= pos + 2) { "FFE7 payload header truncated" }
                val bodyLen = (payload[pos].toInt() and 0xFF) or ((payload[pos + 1].toInt() and 0xFF) shl 8)
                pos += 2
                require(payload.size == pos + bodyLen) { "FFE7 body_len $bodyLen inconsistent with payload ${payload.size}" }
                if (status == REC_OK || status == REC_OK_NO_NFC) {
                    require(bodyLen >= 64) { "FFE7 body shorter than sig64" }
                    val cbor = payload.copyOfRange(pos, pos + bodyLen - 64)
                    val sig = payload.copyOfRange(pos + bodyLen - 64, pos + bodyLen)
                    val fields = Esp32CborParser.decodeTopLevelMap(cbor)
                    deferred.complete(RelayedEsp32Record(status, extra, cbor, sig, fields))
                } else {
                    deferred.complete(RelayedEsp32Record(status, extra, ByteArray(0), ByteArray(0), emptyMap()))
                }
            }
        } catch (e: Exception) {
            deferred.completeExceptionally(e)
        }
    }

    /**
     * PHONE_CONTRACT section 5: TimeSync -> Context -> ManualInputs -> lock (FFE3=2)
     * -> CardWrite(pid) on FFE7 -> reassemble INDICATE chunks -> split cbor||sig
     * -> enqueue verbatim ESP32 CBOR+sig in the Room outbox (no phone re-signing).
     */
    suspend fun fetchEsp32SignedRecord(
        patientId: String,
        chwUserId: String?,
        facilityId: String?,
        rulesetId: String?,
        inputs: News2Inputs,
        systolicBpMmHg: Int,
        diastolicBpMmHg: Int
    ): EncounterEntity {
        check(esp32Gatt != null && esp32State.value == BleLinkState.READY) { "ESP32 not connected/ready" }
        val patientBytes = runCatching { uuidToBytes(patientId) }
            .getOrElse { throw IllegalStateException("patientId must be a UUID: $patientId") }

        val timeSync = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN)
            .putLong(System.currentTimeMillis() / 1000).array()
        check(writeEsp32Characteristic(UUID_ESP32_TIME_SYNC, timeSync)) { "FFE2 TimeSync write failed" }

        fun contextBytes(value: String?): ByteArray =
            value?.let { runCatching { uuidToBytes(it) }.getOrNull() } ?: ByteArray(16)
        val context = patientBytes + contextBytes(chwUserId) + contextBytes(facilityId) + contextBytes(rulesetId)
        check(writeEsp32Characteristic(UUID_ESP32_CONTEXT, context)) { "FFF0 Context write failed" }

        val manual = ByteBuffer.allocate(7).order(ByteOrder.LITTLE_ENDIAN)
            .put(inputs.respiratoryRateBpm.toByte())
            .put(acvpuToEnum(inputs.consciousnessAcvpu).toByte())
            .put((if (inputs.supplementalOxygen) 1 else 0).toByte())
            .putShort(systolicBpMmHg.toShort())
            .putShort(diastolicBpMmHg.toShort())
            .array()
        check(writeEsp32Characteristic(UUID_ESP32_MANUAL_INPUTS, manual)) { "FFE5 ManualInputs write failed" }

        check(writeEsp32Characteristic(UUID_ESP32_MEAS_CTRL, byteArrayOf(0x02))) { "FFE3 lock write failed" }

        check(esp32RecordEnabled) { "FFE7 indications not enabled on ESP32" }
        val deferred = CompletableDeferred<RelayedEsp32Record>()
        synchronized(this) {
            recordBuffer.reset()
            recordNextSeq = 0
            recordDeferred = deferred
        }
        try {
            check(writeEsp32Characteristic(UUID_ESP32_RECORD_CHAR, patientBytes)) { "FFE7 CardWrite write failed" }
            val record = withTimeoutOrNull(30_000) { deferred.await() }
                ?: throw IllegalStateException("Timed out waiting for ESP32 FFE7 record transfer")
            check(record.status == REC_OK || record.status == REC_OK_NO_NFC) {
                "ESP32 refused record: status=0x%02x extra=%s".format(record.status, record.extra)
            }
            val fields = record.fields
            fun text(key: String): String? = fields[key] as? String
            fun nested(key: String): Map<*, *> = fields[key] as? Map<*, *> ?: emptyMap<Any, Any>()
            val vitals = nested("vitals")
            val news2InputsMap = nested("news2_inputs")
            fun num(map: Map<*, *>, key: String): Double = (map[key] as? Number)?.toDouble() ?: 0.0
            fun str(map: Map<*, *>, key: String): String = map[key] as? String ?: ""
            val vitalsJson = """{"spo2_pct":${num(vitals, "spo2_pct")},"heart_rate_bpm":${num(vitals, "heart_rate_bpm")},"body_temp_c":${num(vitals, "body_temp_c")},"systolic_bp_mmhg":${num(vitals, "systolic_bp_mmhg")},"diastolic_bp_mmhg":${num(vitals, "diastolic_bp_mmhg")},"bp_source":"${str(vitals, "bp_source")}","signal_quality_idx":${num(vitals, "signal_quality_idx")},"measured_at":"${str(vitals, "measured_at")}"}"""
            val news2InputsJson = """{"respiratory_rate_bpm":${num(news2InputsMap, "respiratory_rate_bpm")},"supplemental_oxygen":${news2InputsMap["supplemental_oxygen"] ?: false},"consciousness_acvpu":"${str(news2InputsMap, "consciousness_acvpu")}"}"""
            val entity = outboxRepository.enqueueRelayedEsp32Encounter(
                encounterId = text("encounter_id") ?: throw IllegalStateException("CBOR missing encounter_id"),
                patientId = text("patient_id"),
                cardId = text("card_id"),
                deviceId = text("device_id") ?: throw IllegalStateException("CBOR missing device_id"),
                facilityId = text("facility_id"),
                chwUserId = text("chw_user_id"),
                rulesetId = text("ruleset_id"),
                recordedAtRtc = text("recorded_at_rtc") ?: throw IllegalStateException("CBOR missing recorded_at_rtc"),
                vitalsJson = vitalsJson,
                news2InputsJson = news2InputsJson,
                news2TotalScore = (fields["news2_total_score"] as? Number)?.toInt() ?: 0,
                triageTier = text("triage_tier") ?: "GREEN",
                cborBytes = record.cborBytes,
                sigRaw = record.sigRaw
            )
            synchronized(pendingAckEncounterIds) { pendingAckEncounterIds.add(entity.encounterId) }
            return entity
        } finally {
            synchronized(this) { if (recordDeferred === deferred) recordDeferred = null }
        }
    }

    /**
     * Writes encounter_id[16] to 0xFFEF. Call ONLY after the backend accepted
     * the encounter (2xx from /sync/push); deletes the record from the ESP32 outbox.
     */
    fun sendRecordAck(encounterId: String): Boolean {
        val pending = synchronized(pendingAckEncounterIds) { pendingAckEncounterIds.contains(encounterId) }
        if (!pending) return false
        val gatt = esp32Gatt ?: return false
        val chr = esp32Characteristic(UUID_ESP32_ACK) ?: return false
        val bytes = runCatching { uuidToBytes(encounterId) }.getOrNull() ?: return false
        val started: Boolean = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            gatt.writeCharacteristic(chr, bytes, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == BluetoothGatt.GATT_SUCCESS
        } else {
            @Suppress("DEPRECATION")
            chr.value = bytes
            @Suppress("DEPRECATION")
            gatt.writeCharacteristic(chr)
        }
        if (started) synchronized(pendingAckEncounterIds) { pendingAckEncounterIds.remove(encounterId) }
        return started
    }

    private fun flushPendingRecordAcks() {
        val ids = synchronized(pendingAckEncounterIds) { pendingAckEncounterIds.toList() }
        ids.forEach { sendRecordAck(it) }
    }

    private fun enableNotifications(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
        gatt.setCharacteristicNotification(characteristic, true)
        val cccd = characteristic.getDescriptor(UUID_CCCD) ?: return
        cccdWriteQueue.addLast(Triple(gatt, cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE))
    }

    private fun enableIndications(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
        gatt.setCharacteristicNotification(characteristic, true)
        val cccd = characteristic.getDescriptor(UUID_CCCD) ?: return
        cccdWriteQueue.addLast(Triple(gatt, cccd, BluetoothGattDescriptor.ENABLE_INDICATION_VALUE))
    }

    @Synchronized
    private fun drainDescriptorQueue() {
        if (writingDescriptor || cccdWriteQueue.isEmpty()) return
        val (gatt, cccd, value) = cccdWriteQueue.removeFirst()
        writingDescriptor = true
        val isFfe7Indication = value.contentEquals(BluetoothGattDescriptor.ENABLE_INDICATION_VALUE)
        writingIndicationCccd = isFfe7Indication
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            gatt.writeDescriptor(cccd, value)
        } else {
            @Suppress("DEPRECATION")
            cccd.value = value
            @Suppress("DEPRECATION")
            gatt.writeDescriptor(cccd)
        }
    }

    private fun handleCharacteristicPayload(uuid: UUID, bytes: ByteArray) {
        when (uuid) {
            UUID_ESP32_RECORD_CHAR -> {
                feedRecordChunk(bytes)
            }
            UUID_ESP32_TRIAGE_CHAR -> {
                if (bytes.size >= 2) {
                    _esp32Triage.value = (bytes[0].toInt() and 0xFF) to bytes[1].toInt().toChar()
                }
            }
            UUID_ESP32_VITALS_CHAR -> {
                val parsed = parseEsp32LiveVitals(bytes)
                val latestBp = _bpMeasurement.value
                _liveVitals.value = if (latestBp != null && parsed.systolicBpMmHg == 0) {
                    parsed.copy(
                        systolicBpMmHg = latestBp.systolicMmHg,
                        diastolicBpMmHg = latestBp.diastolicMmHg,
                        bpSource = latestBp.source
                    )
                } else {
                    parsed
                }
            }
            UUID_SIG_BP_MEASUREMENT, UUID_SIG_BP_INTERMEDIATE -> {
                val bp = parseSigBloodPressure(bytes) ?: return
                _bpMeasurement.value = bp
                _liveVitals.update { current ->
                    (current ?: VitalsFrame(
                        spo2Pct = 98,
                        heartRateBpm = 76,
                        bodyTempC = 36.8,
                        systolicBpMmHg = bp.systolicMmHg,
                        diastolicBpMmHg = bp.diastolicMmHg,
                        bpSource = bp.source,
                        signalQualityIdx = 95,
                        measuredAt = Instant.now().toString()
                    )).copy(
                        systolicBpMmHg = bp.systolicMmHg,
                        diastolicBpMmHg = bp.diastolicMmHg,
                        bpSource = bp.source,
                        measuredAt = Instant.now().toString()
                    )
                }
            }
        }
    }

    /**
     * Unpacks ESP32 0xFFE4 LiveVitals wire packet (5B, little-endian):
     * [0]: spo2Pct (uint8), [1]: heartRateBpm (uint8), [2..3]: tempC x10 (uint16), [4]: sqi (uint8)
     * Matches RvtWireLiveVitals_t in Embedded system_contracts.h.
     */
    fun parseEsp32LiveVitals(bytes: ByteArray): VitalsFrame {
        val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        val spo2 = if (bytes.isNotEmpty()) (buf.get(0).toInt() and 0xFF) else 0
        val hr = if (bytes.size >= 2) (buf.get(1).toInt() and 0xFF) else 0
        val tempRaw = if (bytes.size >= 4) (buf.getShort(2).toInt() and 0xFFFF) else 3680
        val sqi = if (bytes.size >= 5) (buf.get(4).toInt() and 0xFF) else 90

        return VitalsFrame(
            spo2Pct = spo2.coerceIn(0, 100),
            heartRateBpm = hr.coerceIn(0, 260),
            bodyTempC = (tempRaw / 10.0).coerceIn(30.0, 44.0),
            systolicBpMmHg = _bpMeasurement.value?.systolicMmHg ?: 0,
            diastolicBpMmHg = _bpMeasurement.value?.diastolicMmHg ?: 0,
            bpSource = if (_bpMeasurement.value != null) "BLE_GATT_0x1810" else "ESP32_0xFFE0",
            signalQualityIdx = sqi.coerceIn(0, 100),
            measuredAt = Instant.now().toString()
        )
    }

    /** Parses Bluetooth SIG 0x2A35 / 0x2A36 IEEE-11073 16-bit SFLOAT blood pressure measurement. */
    fun parseSigBloodPressure(bytes: ByteArray): BpMeasurement? {
        if (bytes.size < 7) return null
        val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        val flags = buf.get(0).toInt() and 0xFF
        val isKpa = (flags and 0x01) != 0
        val factor = if (isKpa) 7.50062 else 1.0

        val sys = (decodeSfloat16(buf.getShort(1).toInt() and 0xFFFF) * factor).toInt()
        val dia = (decodeSfloat16(buf.getShort(3).toInt() and 0xFFFF) * factor).toInt()
        val map = (decodeSfloat16(buf.getShort(5).toInt() and 0xFFFF) * factor).toInt()
        if (sys <= 0 || dia <= 0) return null

        return BpMeasurement(
            systolicMmHg = sys,
            diastolicMmHg = dia,
            meanArterialPressureMmHg = map
        )
    }

    private fun decodeSfloat16(raw: Int): Double {
        var mantissa = raw and 0x0FFF
        if (mantissa >= 0x0800) mantissa -= 0x1000
        var exponent = (raw shr 12) and 0x0F
        if (exponent >= 0x08) exponent -= 0x10
        return mantissa * 10.0.pow(exponent.toDouble())
    }

    private fun updateConnectionFlags(address: String, state: BleLinkState) {
        if (gattClients.isEmpty()) {
            _esp32State.value = state
            _bpCuffState.value = state
        }
    }
}
