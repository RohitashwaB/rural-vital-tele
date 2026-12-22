package org.ruralvitals.mobile.data.hardware

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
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
import kotlin.math.roundToInt

enum class BleLinkState {
    DISCONNECTED,
    CONNECTING,
    READY
}

enum class BleSensorRole {
    ESP32,
    BP_CUFF,
    PULSE_OX,
    GLUCOMETER
}

data class BpMeasurement(
    val systolicMmHg: Int,
    val diastolicMmHg: Int,
    val meanArterialPressureMmHg: Int,
    val pulseBpm: Int? = null,
    val source: String = "BLE_GATT_0x1810"
)

data class EcgStatus(
    val leadsOff: Boolean,
    val ecgHrBpm: Int,
    val rhythm: Int,
    val sqi: Int,
    val settling: Boolean = false,
    val clipped: Boolean = false,
    val leadInverted: Boolean = false
)

/** Off-tree pre-allocated ring buffer for 250 Hz calibrated ECG samples (stored in mV). */
class EcgRingBuffer(val capacity: Int = 1000) {
    private val buffer = FloatArray(capacity)
    private var writeIdx = 0
    @Volatile
    var generation: Long = 0L
        private set

    @Synchronized
    fun pushMicrovolts(samplesUv: List<Int>) {
        if (samplesUv.isEmpty()) return
        for (uv in samplesUv) {
            buffer[writeIdx] = uv / 1000f
            writeIdx = (writeIdx + 1) % capacity
        }
        generation++
    }

    /** Copies the ring buffer contents into [dest] and returns the current write cursor index. */
    @Synchronized
    fun snapshot(dest: FloatArray): Int {
        val len = minOf(dest.size, capacity)
        System.arraycopy(buffer, 0, dest, 0, len)
        return writeIdx % len
    }

    @Synchronized
    fun clear() {
        buffer.fill(0f)
        writeIdx = 0
        generation++
    }
}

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

/** Serializes 0xFFEF ACK writes so at most one GATT characteristic write is in flight. */
internal class SerializedAckQueue {
    private val pendingIds = LinkedHashSet<String>()
    private var inFlightId: String? = null

    @Synchronized
    fun enqueue(encounterId: String) {
        pendingIds.add(encounterId)
    }

    @Synchronized
    fun nextToDispatch(): String? {
        if (inFlightId != null) return null
        val next = pendingIds.firstOrNull() ?: return null
        inFlightId = next
        return next
    }

    @Synchronized
    fun onWriteStartFailed(encounterId: String) {
        if (inFlightId == encounterId) {
            inFlightId = null
        }
    }

    @Synchronized
    fun onWriteCompleted(success: Boolean): Boolean {
        val completed = inFlightId
        inFlightId = null
        if (success && completed != null) {
            pendingIds.remove(completed)
        }
        return success && pendingIds.isNotEmpty()
    }

    @Synchronized
    fun onDisconnected() {
        inFlightId = null
    }

    @Synchronized
    fun pendingCount(): Int = pendingIds.size

    @Synchronized
    fun hasPending(): Boolean = pendingIds.isNotEmpty()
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
        val UUID_ESP32_ECG_STREAM: UUID = UUID.fromString("0000ffe9-0000-1000-8000-00805f9b34fb")
        val UUID_ESP32_GLUCOSE_INPUT: UUID = UUID.fromString("0000ffea-0000-1000-8000-00805f9b34fb")
        val UUID_ESP32_ECG_STATUS: UUID = UUID.fromString("0000ffec-0000-1000-8000-00805f9b34fb")
        val UUID_ESP32_TIME_SYNC: UUID = UUID.fromString("0000ffe2-0000-1000-8000-00805f9b34fb")
        val UUID_ESP32_MEAS_CTRL: UUID = UUID.fromString("0000ffe3-0000-1000-8000-00805f9b34fb")
        val UUID_ESP32_MANUAL_INPUTS: UUID = UUID.fromString("0000ffe5-0000-1000-8000-00805f9b34fb")
        val UUID_ESP32_BP_EXTRA: UUID = UUID.fromString("0000ffeb-0000-1000-8000-00805f9b34fb")
        val UUID_ESP32_ACK: UUID = UUID.fromString("0000ffef-0000-1000-8000-00805f9b34fb")
        val UUID_ESP32_CONTEXT: UUID = UUID.fromString("0000fff0-0000-1000-8000-00805f9b34fb")
        val UUID_SIG_BP_SERVICE: UUID = UUID.fromString("00001810-0000-1000-8000-00805f9b34fb")
        val UUID_SIG_BP_MEASUREMENT: UUID = UUID.fromString("00002a35-0000-1000-8000-00805f9b34fb")
        val UUID_SIG_BP_INTERMEDIATE: UUID = UUID.fromString("00002a36-0000-1000-8000-00805f9b34fb")
        val UUID_SIG_PLX_SERVICE: UUID = UUID.fromString("00001822-0000-1000-8000-00805f9b34fb")
        val UUID_SIG_PLX_SPOT: UUID = UUID.fromString("00002a5e-0000-1000-8000-00805f9b34fb")
        val UUID_SIG_PLX_CONT: UUID = UUID.fromString("00002a5f-0000-1000-8000-00805f9b34fb")
        val UUID_SIG_GLUCOSE_SERVICE: UUID = UUID.fromString("00001808-0000-1000-8000-00805f9b34fb")
        val UUID_SIG_GLUCOSE_MEAS: UUID = UUID.fromString("00002a18-0000-1000-8000-00805f9b34fb")
        val UUID_CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")

        const val TARGET_MTU = 247
        const val REC_FLAG_LAST = 0x01
        const val REC_OK = 0x00
        const val REC_OK_NO_NFC = 0x04
        const val REC_MISSING_VITALS = 0x10
        private const val GATT_AUTH_FAIL = 137

        data class DecodedLiveVitalsPacket(
            val spo2Pct: Int,
            val heartRateBpm: Int,
            val tempRawX10: Int,
            val sqi: Int,
            val systolicBpMmHg: Int,
            val diastolicBpMmHg: Int,
            val bpSourceCode: Int
        )

        /** Unpacks legacy 5B or extended 10B ESP32 0xFFE4 packet (little-endian). */
        fun decodeEsp32LiveVitalsPacket(bytes: ByteArray): DecodedLiveVitalsPacket {
            val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
            val spo2 = if (bytes.isNotEmpty()) (buf.get(0).toInt() and 0xFF) else 0
            val hr = if (bytes.size >= 2) (buf.get(1).toInt() and 0xFF) else 0
            val tempRaw = if (bytes.size >= 4) (buf.getShort(2).toInt() and 0xFFFF) else 368
            val sqi = if (bytes.size >= 5) (buf.get(4).toInt() and 0xFF) else 90
            val espSbp = if (bytes.size >= 9) (buf.getShort(5).toInt() and 0xFFFF) else 0
            val espDbp = if (bytes.size >= 9) (buf.getShort(7).toInt() and 0xFFFF) else 0
            val bpSrc = if (bytes.size >= 10) (buf.get(9).toInt() and 0xFF) else 0
            return DecodedLiveVitalsPacket(spo2, hr, tempRaw, sqi, espSbp, espDbp, bpSrc)
        }

        /** Parses a reassembled 0xFFE7 record payload into status, optional extra, CBOR, and sig64. */
        internal fun parseReassembledRecordPayload(payload: ByteArray): RelayedEsp32Record {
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
            return if (status == REC_OK || status == REC_OK_NO_NFC) {
                require(bodyLen >= 64) { "FFE7 body shorter than sig64" }
                val cbor = payload.copyOfRange(pos, pos + bodyLen - 64)
                val sig = payload.copyOfRange(pos + bodyLen - 64, pos + bodyLen)
                val fields = Esp32CborParser.decodeTopLevelMap(cbor)
                RelayedEsp32Record(status, extra, cbor, sig, fields)
            } else {
                RelayedEsp32Record(status, extra, ByteArray(0), ByteArray(0), emptyMap())
            }
        }

        /** Reassembles ordered 0xFFE7 indication chunks (seq, flags, data...) and parses the payload. */
        internal fun reassembleRecordChunks(chunks: List<ByteArray>): RelayedEsp32Record {
            val out = ByteArrayOutputStream()
            var nextSeq = 0
            var finished = false
            for (chunk in chunks) {
                require(chunk.size >= 2) { "FFE7 chunk too short" }
                val seq = chunk[0].toInt() and 0xFF
                val flags = chunk[1].toInt() and 0xFF
                require(seq == nextSeq) { "FFE7 chunk seq $seq, expected $nextSeq" }
                out.write(chunk, 2, chunk.size - 2)
                nextSeq++
                if (flags and REC_FLAG_LAST != 0) {
                    finished = true
                    break
                }
            }
            require(finished) { "FFE7 stream truncated before LAST chunk" }
            return parseReassembledRecordPayload(out.toByteArray())
        }

        /** Maps raw 0xFFE4 tempC*10 to °C, or null when sensor is absent (0). */
        fun decodeBodyTempC(tempRawX10: Int): Double? =
            if (tempRawX10 > 0) (tempRawX10 / 10.0).coerceIn(30.0, 44.0) else null

        /** Parses Bluetooth SIG 0x2A35 / 0x2A36 IEEE-11073 16-bit SFLOAT blood pressure measurement. */
        fun decodeSigBloodPressure(bytes: ByteArray): BpMeasurement? {
            if (bytes.size < 7) return null
            val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
            val flags = buf.get(0).toInt() and 0xFF
            val isKpa = (flags and 0x01) != 0
            val factor = if (isKpa) 7.50062 else 1.0

            val rawSys = decodeSfloat16(buf.getShort(1).toInt() and 0xFFFF) ?: return null
            val rawDia = decodeSfloat16(buf.getShort(3).toInt() and 0xFFFF) ?: return null
            val rawMap = decodeSfloat16(buf.getShort(5).toInt() and 0xFFFF)

            val sys = (rawSys * factor).roundToInt()
            val dia = (rawDia * factor).roundToInt()
            val map = rawMap?.let { (it * factor).roundToInt() } ?: 0
            if (sys <= 0 || dia <= 0) return null

            var offset = 7
            if ((flags and 0x02) != 0) offset += 7 // Optional 7-byte Timestamp
            var pulseBpm: Int? = null
            if ((flags and 0x04) != 0 && offset + 2 <= bytes.size) {
                val rawPulse = decodeSfloat16(buf.getShort(offset).toInt() and 0xFFFF)
                if (rawPulse != null && rawPulse > 20.0 && rawPulse < 250.0) {
                    pulseBpm = rawPulse.roundToInt()
                }
            }

            return BpMeasurement(
                systolicMmHg = sys,
                diastolicMmHg = dia,
                meanArterialPressureMmHg = map,
                pulseBpm = pulseBpm,
                source = "BLE_GATT_0x1810"
            )
        }

        private fun decodeSfloat16(raw: Int): Double? {
            if (raw == 0x07FF || raw == 0x0800 || raw == 0x07FE || raw == 0x0802 || raw == 0x0801) {
                return null
            }
            var mantissa = raw and 0x0FFF
            if (mantissa >= 0x0800) mantissa -= 0x1000
            var exponent = (raw shr 12) and 0x0F
            if (exponent >= 0x08) exponent -= 0x10
            return mantissa * 10.0.pow(exponent.toDouble())
        }

        /** Unpacks 42-byte ESP32 0xFFE9 EcgStream packet: seq(u16 LE) + 20x int16 LE samples. */
        fun decodeEcgStreamPacket(bytes: ByteArray): List<Int> {
            if (bytes.size < 4) return emptyList()
            val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
            val count = ((bytes.size - 2) / 2).coerceAtMost(20)
            return List(count) { i -> buf.getShort(2 + i * 2).toInt() }
        }

        /** Unpacks 4-byte ESP32 0xFFEC EcgStatus packet: leads_off, ecg_hr, rhythm+flags, ecg_sqi. */
        fun decodeEcgStatusPacket(bytes: ByteArray): EcgStatus? {
            if (bytes.size < 4) return null
            val rawRhythm = bytes[2].toInt() and 0xFF
            return EcgStatus(
                leadsOff = (bytes[0].toInt() and 0xFF) != 0,
                ecgHrBpm = bytes[1].toInt() and 0xFF,
                rhythm = rawRhythm and 0x03,
                sqi = bytes[3].toInt() and 0xFF,
                settling = (rawRhythm and 0x04) != 0,
                clipped = (rawRhythm and 0x08) != 0,
                leadInverted = (rawRhythm and 0x10) != 0
            )
        }

        /** Parses Bluetooth SIG 0x2A5E / 0x2A5F PLX SpO2 & Pulse Rate (e.g. Jumper JPD-500G). */
        fun decodeSigPlxSpO2(bytes: ByteArray): Pair<Int, Int>? {
            if (bytes.size < 5) return null
            val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
            val spo2 = decodeSfloat16(buf.getShort(1).toInt() and 0xFFFF)?.roundToInt() ?: return null
            val pr = decodeSfloat16(buf.getShort(3).toInt() and 0xFFFF)?.roundToInt() ?: 0
            if (spo2 !in 50..100) return null
            return spo2 to pr.coerceIn(0, 250)
        }

        /** Parses Bluetooth SIG 0x2A18 Glucose Measurement -> mg/dL (e.g. Accu-Chek Instant). */
        fun decodeSigGlucoseMgDl(bytes: ByteArray): Int? {
            if (bytes.size < 3) return null
            val flags = bytes[0].toInt() and 0xFF
            val isMol = (flags and 0x04) != 0
            var offset = if (bytes.size >= 12) 10 else 1
            if ((flags and 0x01) != 0 && bytes.size >= 14) offset += 2
            if (offset + 2 > bytes.size) return null
            val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
            val conc = decodeSfloat16(buf.getShort(offset).toInt() and 0xFFFF) ?: return null
            if (conc <= 0.0) return null
            val mgDl = (if (isMol) conc * 18015.6 else conc * 100000.0).roundToInt()
            return mgDl.takeIf { it in 10..900 }
        }
    }

    private data class PendingDescriptorWrite(
        val gatt: BluetoothGatt,
        val descriptor: BluetoothGattDescriptor,
        val value: ByteArray
    )

    private val bluetoothAdapter: BluetoothAdapter? by lazy {
        (appContext.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
    }

    private val gattClients = mutableMapOf<String, BluetoothGatt>()
    private val cccdWriteQueue = ArrayDeque<PendingDescriptorWrite>()
    private var writingDescriptor = false
    private var activeDescriptorWrite: PendingDescriptorWrite? = null
    private val pendingBondRetries = mutableMapOf<String, MutableList<PendingDescriptorWrite>>()
    private val authRetriedKeys = mutableSetOf<String>()
    private var bondReceiverRegistered = false

    private var esp32Address: String? = null
    private var lastEsp32Address: String? = null
    private var lastEsp32Name: String? = null
    private var bpCuffAddress: String? = null
    private var esp32Gatt: BluetoothGatt? = null
    private var esp32RecordEnabled = false
    private var userRequestedDisconnect = false
    private var autoReconnectAttempted = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private val ackQueue = SerializedAckQueue()

    private var directBpMeasurement: BpMeasurement? = null
    private var esp32BpMeasurement: BpMeasurement? = null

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

    private val _esp32DeviceLabel = MutableStateFlow<String?>(null)
    val esp32DeviceLabel: StateFlow<String?> = _esp32DeviceLabel.asStateFlow()

    private val _bpCuffDeviceLabel = MutableStateFlow<String?>(null)
    val bpCuffDeviceLabel: StateFlow<String?> = _bpCuffDeviceLabel.asStateFlow()

    private val _lastBleEvent = MutableStateFlow<String?>(null)
    val lastBleEvent: StateFlow<String?> = _lastBleEvent.asStateFlow()

    private val _liveVitals = MutableStateFlow<VitalsFrame?>(null)
    val liveVitals: StateFlow<VitalsFrame?> = _liveVitals.asStateFlow()

    private val _bpMeasurement = MutableStateFlow<BpMeasurement?>(null)
    val bpMeasurement: StateFlow<BpMeasurement?> = _bpMeasurement.asStateFlow()

    /** Pre-allocated 4.0 s @ 250 Hz ring buffer (mV), read by Canvas outside Compose state. */
    val ecgRingBuffer = EcgRingBuffer(capacity = 1000)

    private val _ecgStatus = MutableStateFlow<EcgStatus?>(null)
    val ecgStatus: StateFlow<EcgStatus?> = _ecgStatus.asStateFlow()

    private val _glucoseMgDl = MutableStateFlow<Int?>(null)
    val glucoseMgDl: StateFlow<Int?> = _glucoseMgDl.asStateFlow()

    private val bondStateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != BluetoothDevice.ACTION_BOND_STATE_CHANGED) return
            val device = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
            } ?: return
            val bondState = intent.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE, BluetoothDevice.BOND_NONE)
            val addr = device.address?.uppercase() ?: return
            if (bondState == BluetoothDevice.BOND_BONDED) {
                val queued = synchronized(this@DualBleGattManager) {
                    pendingBondRetries.remove(addr).orEmpty()
                }
                if (queued.isNotEmpty()) {
                    _lastBleEvent.value = "Bonded with $addr — retrying BLE BP subscription..."
                    synchronized(this@DualBleGattManager) {
                        queued.forEach { cccdWriteQueue.addLast(it) }
                    }
                    drainDescriptorQueue()
                }
            } else if (bondState == BluetoothDevice.BOND_NONE) {
                val dropped = synchronized(this@DualBleGattManager) { pendingBondRetries.remove(addr) }
                if (!dropped.isNullOrEmpty()) {
                    _lastBleEvent.value = "Pairing with $addr failed or was cancelled."
                }
            }
        }
    }

    private fun ensureBondReceiverRegistered() {
        if (bondReceiverRegistered) return
        runCatching {
            ContextCompat.registerReceiver(
                appContext,
                bondStateReceiver,
                IntentFilter(BluetoothDevice.ACTION_BOND_STATE_CHANGED),
                ContextCompat.RECEIVER_EXPORTED
            )
            bondReceiverRegistered = true
        }
    }

    private val gattCallback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
            val address = gatt.device?.address?.uppercase() ?: return
            if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                _lastBleEvent.value = "BLE connected ($address) — discovering services..."
                if (!gatt.discoverServices()) {
                    _lastBleEvent.value = "discoverServices() failed for $address"
                    cleanupDisconnectedGatt(gatt, address, status)
                }
            } else {
                cleanupDisconnectedGatt(gatt, address, status)
            }
        }

        override fun onMtuChanged(gatt: BluetoothGatt, mtu: Int, status: Int) {
            if (status == BluetoothGatt.GATT_SUCCESS) {
                _negotiatedMtu.value = mtu
            }
            drainDescriptorQueue()
        }

        override fun onCharacteristicWrite(
            gatt: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            status: Int
        ) {
            val success = status == BluetoothGatt.GATT_SUCCESS
            if (characteristic.uuid == UUID_ESP32_ACK) {
                if (ackQueue.onWriteCompleted(success)) {
                    drainPendingAckQueue()
                }
            } else {
                val deferred = synchronized(writeResults) { writeResults.remove(characteristic.uuid) }
                deferred?.complete(success)
                drainPendingAckQueue()
            }
        }

        override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
            val address = gatt.device?.address?.uppercase() ?: return
            if (status != BluetoothGatt.GATT_SUCCESS) {
                _lastBleEvent.value = "Service discovery failed for $address (status $status)"
                gatt.disconnect()
                return
            }

            val espSvc = gatt.getService(UUID_ESP32_SERVICE)
            val bpSvc = gatt.getService(UUID_SIG_BP_SERVICE)
            val plxSvc = gatt.getService(UUID_SIG_PLX_SERVICE)
            val glucSvc = gatt.getService(UUID_SIG_GLUCOSE_SERVICE)

            if (espSvc == null && bpSvc == null && plxSvc == null && glucSvc == null) {
                _lastBleEvent.value = "No RVT (0xFFE0), BP (0x1810), SpO2 (0x1822), or Glucose (0x1808) on $address"
                gatt.disconnect()
                return
            }

            synchronized(this@DualBleGattManager) {
                cccdWriteQueue.removeAll { it.gatt === gatt }
            }

            if (espSvc != null) {
                if (address == bpCuffAddress && bpSvc == null) {
                    bpCuffAddress = null
                    _bpCuffDeviceLabel.value = null
                    _bpCuffState.value = BleLinkState.DISCONNECTED
                }
                esp32Address = address
                if (_esp32DeviceLabel.value == null) {
                    _esp32DeviceLabel.value = "${gatt.device?.name ?: "RVT-Edge"} ($address)"
                }
                esp32Gatt = gatt
                esp32RecordEnabled = false
                _esp32State.value = BleLinkState.CONNECTING

                espSvc.getCharacteristic(UUID_ESP32_VITALS_CHAR)?.let { chr ->
                    enableNotifyOrIndicate(gatt, chr, preferIndicate = false)
                }
                espSvc.getCharacteristic(UUID_ESP32_TRIAGE_CHAR)?.let { chr ->
                    enableNotifyOrIndicate(gatt, chr, preferIndicate = false)
                }
                espSvc.getCharacteristic(UUID_ESP32_ECG_STREAM)?.let { chr ->
                    enableNotifyOrIndicate(gatt, chr, preferIndicate = false)
                }
                espSvc.getCharacteristic(UUID_ESP32_ECG_STATUS)?.let { chr ->
                    enableNotifyOrIndicate(gatt, chr, preferIndicate = false)
                }
                espSvc.getCharacteristic(UUID_ESP32_RECORD_CHAR)?.let { chr ->
                    enableNotifyOrIndicate(gatt, chr, preferIndicate = true)
                }
            }

            if (bpSvc != null) {
                if (address == esp32Address && espSvc == null) {
                    esp32Address = null
                    esp32Gatt = null
                    esp32RecordEnabled = false
                    _esp32DeviceLabel.value = null
                    _esp32State.value = BleLinkState.DISCONNECTED
                }
                bpCuffAddress = address
                if (_bpCuffDeviceLabel.value == null) {
                    _bpCuffDeviceLabel.value = "${gatt.device?.name ?: "SIG BP Cuff"} ($address)"
                }
                _bpCuffState.value = BleLinkState.CONNECTING

                bpSvc.getCharacteristic(UUID_SIG_BP_MEASUREMENT)?.let { chr ->
                    // Bluetooth SIG 0x2A35 (Omron BP) uses INDICATE (0x02 0x00), not NOTIFY.
                    enableNotifyOrIndicate(gatt, chr, preferIndicate = true)
                }
                bpSvc.getCharacteristic(UUID_SIG_BP_INTERMEDIATE)?.let { chr ->
                    enableNotifyOrIndicate(gatt, chr, preferIndicate = false)
                }
            }

            if (plxSvc != null) {
                plxSvc.getCharacteristic(UUID_SIG_PLX_CONT)?.let { chr ->
                    enableNotifyOrIndicate(gatt, chr, preferIndicate = false)
                }
                plxSvc.getCharacteristic(UUID_SIG_PLX_SPOT)?.let { chr ->
                    enableNotifyOrIndicate(gatt, chr, preferIndicate = true)
                }
                _lastBleEvent.value = "Pulse Ox (0x1822) connected: ${gatt.device?.name ?: address}"
            }

            if (glucSvc != null) {
                glucSvc.getCharacteristic(UUID_SIG_GLUCOSE_MEAS)?.let { chr ->
                    enableNotifyOrIndicate(gatt, chr, preferIndicate = false)
                }
                _lastBleEvent.value = "Glucometer (0x1808) connected: ${gatt.device?.name ?: address}"
            }

            // Negotiate MTU 247 for ESP32 record chunking; Omron 0x1810 cuffs prefer direct CCCD write.
            if (espSvc != null) {
                if (!gatt.requestMtu(TARGET_MTU)) {
                    drainDescriptorQueue()
                }
            } else {
                drainDescriptorQueue()
            }
        }

        override fun onDescriptorWrite(
            gatt: BluetoothGatt,
            descriptor: BluetoothGattDescriptor,
            status: Int
        ) {
            val address = gatt.device?.address?.uppercase() ?: ""
            val completed = synchronized(this@DualBleGattManager) {
                val item = activeDescriptorWrite
                activeDescriptorWrite = null
                writingDescriptor = false
                item
            }

            val chrUuid = descriptor.characteristic.uuid
            if (status == BluetoothGatt.GATT_SUCCESS) {
                if (chrUuid == UUID_ESP32_RECORD_CHAR) {
                    esp32RecordEnabled = true
                    autoReconnectAttempted = false
                    _esp32State.value = BleLinkState.READY
                    _lastBleEvent.value = "ESP32 ready ($address) • MTU ${_negotiatedMtu.value} • 0xFFE7 armed"
                } else if (chrUuid == UUID_SIG_BP_MEASUREMENT) {
                    _bpCuffState.value = BleLinkState.READY
                    _lastBleEvent.value = "BP cuff ready ($address) • awaiting 0x2A35 reading"
                }
            } else if (
                status == BluetoothGatt.GATT_INSUFFICIENT_AUTHENTICATION ||
                status == BluetoothGatt.GATT_INSUFFICIENT_ENCRYPTION ||
                status == GATT_AUTH_FAIL
            ) {
                val retryKey = "$address:$chrUuid"
                val shouldRetry = synchronized(this@DualBleGattManager) { authRetriedKeys.add(retryKey) }
                if (shouldRetry && completed != null) {
                    ensureBondReceiverRegistered()
                    if (gatt.device.bondState == BluetoothDevice.BOND_BONDED) {
                        synchronized(this@DualBleGattManager) { cccdWriteQueue.addLast(completed) }
                    } else {
                        synchronized(this@DualBleGattManager) {
                            pendingBondRetries.getOrPut(address) { mutableListOf() }.add(completed)
                        }
                        _lastBleEvent.value = "Pairing required for $address — accept Android Bluetooth prompt"
                        gatt.device.createBond()
                    }
                } else {
                    _lastBleEvent.value = "BLE auth error ($status) subscribing to ${chrUuid.toString().substring(4, 8)}"
                }
            } else {
                _lastBleEvent.value = "CCCD write failed (status $status) on ${chrUuid.toString().substring(4, 8)}"
            }

            val hasMore = drainDescriptorQueue()
            if (!hasMore && esp32Gatt === gatt) {
                if (esp32RecordEnabled && _esp32State.value != BleLinkState.READY) {
                    _esp32State.value = BleLinkState.READY
                }
                val acked = drainPendingAckQueue()
                if (!acked) {
                    // Snapshot current ESP32 vitals + Omron BP immediately if 0xFFE4 supports READ.
                    esp32Characteristic(UUID_ESP32_VITALS_CHAR)?.let { chr ->
                        if ((chr.properties and BluetoothGattCharacteristic.PROPERTY_READ) != 0) {
                            runCatching { gatt.readCharacteristic(chr) }
                        }
                    }
                }
            }
        }

        @Deprecated("Deprecated in Java")
        override fun onCharacteristicRead(
            gatt: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            status: Int
        ) {
            if (status != BluetoothGatt.GATT_SUCCESS) return
            @Suppress("DEPRECATION")
            val bytes = characteristic.value ?: return
            handleCharacteristicPayload(characteristic.uuid, bytes)
        }

        override fun onCharacteristicRead(
            gatt: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            value: ByteArray,
            status: Int
        ) {
            if (status != BluetoothGatt.GATT_SUCCESS) return
            handleCharacteristicPayload(characteristic.uuid, value)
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

    private fun cleanupDisconnectedGatt(gatt: BluetoothGatt, address: String, status: Int) {
        synchronized(this) {
            cccdWriteQueue.removeAll { it.gatt === gatt }
            if (activeDescriptorWrite?.gatt === gatt) {
                activeDescriptorWrite = null
                writingDescriptor = false
            }
            pendingBondRetries.remove(address)
            authRetriedKeys.removeAll { it.startsWith("$address:") }
        }
        val wasEsp32 = (esp32Gatt === gatt) || (address == esp32Address)
        val wasBp = (address == bpCuffAddress)
        if (wasEsp32) {
            esp32Gatt = null
            esp32RecordEnabled = false
            esp32BpMeasurement = null
            ackQueue.onDisconnected()
            recordDeferred?.completeExceptionally(IllegalStateException("ESP32 disconnected (status $status)"))
            recordDeferred = null
            _esp32State.value = BleLinkState.DISCONNECTED
        }
        if (wasBp) {
            _bpCuffState.value = BleLinkState.DISCONNECTED
        }
        gattClients.remove(address)
        runCatching { gatt.close() }
        if (wasEsp32 && !userRequestedDisconnect && !autoReconnectAttempted && lastEsp32Address != null &&
            (status == 8 || status == 19 || status == 22 || status == 133)
        ) {
            autoReconnectAttempted = true
            val reconnectMac = lastEsp32Address!!
            val reconnectName = lastEsp32Name ?: "RVT-Edge"
            _lastBleEvent.value = "ESP32 link lost (GATT status $status) — auto-reconnecting..."
            mainHandler.postDelayed({
                if (!userRequestedDisconnect && _esp32State.value == BleLinkState.DISCONNECTED) {
                    connect(reconnectMac, BleSensorRole.ESP32, reconnectName)
                }
            }, 1200L)
        } else if (status != BluetoothGatt.GATT_SUCCESS) {
            _lastBleEvent.value = "BLE link closed ($address, GATT status $status)"
        } else {
            _lastBleEvent.value = "BLE disconnected ($address)"
        }
        drainDescriptorQueue()
    }

    fun connect(deviceAddress: String, isBpCuff: Boolean = false, deviceName: String? = null) {
        connect(
            deviceAddress = deviceAddress,
            role = if (isBpCuff) BleSensorRole.BP_CUFF else BleSensorRole.ESP32,
            deviceName = deviceName
        )
    }

    fun connect(deviceAddress: String, role: BleSensorRole, deviceName: String? = null) {
        val address = deviceAddress.trim().uppercase()
        if (!BluetoothAdapter.checkBluetoothAddress(address)) {
            _lastBleEvent.value = "Invalid BLE MAC address: $address"
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            ContextCompat.checkSelfPermission(appContext, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
        ) {
            _lastBleEvent.value = "BLUETOOTH_CONNECT permission not granted."
            return
        }
        val adapter = bluetoothAdapter
        if (adapter == null || !adapter.isEnabled) {
            _lastBleEvent.value = "Bluetooth is turned off or unavailable."
            return
        }
        val device = runCatching { adapter.getRemoteDevice(address) }.getOrNull()
        if (device == null) {
            _lastBleEvent.value = "Unable to resolve remote BLE device $address"
            return
        }

        // Close any prior link for this same role or address without dropping other sensors.
        val priorRoleAddr = when (role) {
            BleSensorRole.ESP32 -> esp32Address
            BleSensorRole.BP_CUFF -> bpCuffAddress
            BleSensorRole.PULSE_OX, BleSensorRole.GLUCOMETER -> null
        }
        if (priorRoleAddr != null && priorRoleAddr != address) {
            gattClients.remove(priorRoleAddr)?.let { old ->
                synchronized(this) {
                    cccdWriteQueue.removeAll { it.gatt === old }
                    if (activeDescriptorWrite?.gatt === old) {
                        activeDescriptorWrite = null
                        writingDescriptor = false
                    }
                }
                runCatching { old.close() }
            }
        }
        gattClients.remove(address)?.let { old ->
            synchronized(this) {
                cccdWriteQueue.removeAll { it.gatt === old }
                if (activeDescriptorWrite?.gatt === old) {
                    activeDescriptorWrite = null
                    writingDescriptor = false
                }
            }
            runCatching { old.close() }
        }

        val defaultRoleName = when (role) {
            BleSensorRole.ESP32 -> "RVT-Edge"
            BleSensorRole.BP_CUFF -> "BP Cuff"
            BleSensorRole.PULSE_OX -> "Pulse Ox"
            BleSensorRole.GLUCOMETER -> "Glucometer"
        }
        val cleanName = deviceName?.takeIf { it.isNotBlank() } ?: device.name ?: defaultRoleName
        val label = "$cleanName ($address)"
        when (role) {
            BleSensorRole.BP_CUFF -> {
                bpCuffAddress = address
                _bpCuffDeviceLabel.value = label
                _bpCuffState.value = BleLinkState.CONNECTING
            }
            BleSensorRole.ESP32 -> {
                userRequestedDisconnect = false
                esp32Address = address
                lastEsp32Address = address
                lastEsp32Name = cleanName
                esp32Gatt = null
                esp32RecordEnabled = false
                _esp32DeviceLabel.value = label
                _esp32State.value = BleLinkState.CONNECTING
            }
            BleSensorRole.PULSE_OX, BleSensorRole.GLUCOMETER -> {
                // Keep ESP32 and BP Cuff links untouched while adding auxiliary clinical sensors.
            }
        }
        _lastBleEvent.value = "Connecting to $label..."

        val gatt = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            device.connectGatt(appContext, false, gattCallback, BluetoothDevice.TRANSPORT_LE)
        } else {
            device.connectGatt(appContext, false, gattCallback)
        }
        if (gatt != null) {
            gattClients[address] = gatt
        } else {
            when (role) {
                BleSensorRole.BP_CUFF -> _bpCuffState.value = BleLinkState.DISCONNECTED
                BleSensorRole.ESP32 -> _esp32State.value = BleLinkState.DISCONNECTED
                else -> {}
            }
            _lastBleEvent.value = "connectGatt() returned null for $address"
        }
    }

    fun reconnectEsp32(fallbackMac: String? = null): Boolean {
        val target = (lastEsp32Address ?: fallbackMac)?.trim()?.uppercase()
        if (target.isNullOrBlank()) return false
        userRequestedDisconnect = false
        autoReconnectAttempted = false
        connect(target, BleSensorRole.ESP32, lastEsp32Name ?: "RVT-Edge")
        return true
    }

    suspend fun ensureEsp32Ready(fallbackMac: String? = null, timeoutMs: Long = 10_000L): Boolean {
        if (esp32Gatt != null && _esp32State.value == BleLinkState.READY && esp32RecordEnabled) {
            return true
        }
        val target = (lastEsp32Address ?: fallbackMac)?.trim()?.uppercase() ?: return false
        if (_esp32State.value == BleLinkState.DISCONNECTED) {
            userRequestedDisconnect = false
            autoReconnectAttempted = false
            connect(target, BleSensorRole.ESP32, lastEsp32Name ?: "RVT-Edge")
        }
        val ready = withTimeoutOrNull(timeoutMs) {
            _esp32State.first { it == BleLinkState.READY && esp32RecordEnabled }
            true
        } ?: false
        return ready && esp32Gatt != null && esp32RecordEnabled
    }

    fun disconnectAll() {
        userRequestedDisconnect = true
        mainHandler.removeCallbacksAndMessages(null)
        recordDeferred?.completeExceptionally(IllegalStateException("BLE disconnectAll during record fetch"))
        recordDeferred = null
        esp32Gatt = null
        esp32Address = null
        bpCuffAddress = null
        esp32RecordEnabled = false
        esp32BpMeasurement = null
        directBpMeasurement = null
        ackQueue.onDisconnected()
        synchronized(this) {
            cccdWriteQueue.clear()
            activeDescriptorWrite = null
            writingDescriptor = false
            pendingBondRetries.clear()
            authRetriedKeys.clear()
        }
        gattClients.values.forEach { runCatching { it.close() } }
        gattClients.clear()
        _esp32State.value = BleLinkState.DISCONNECTED
        _bpCuffState.value = BleLinkState.DISCONNECTED
        _esp32DeviceLabel.value = null
        _bpCuffDeviceLabel.value = null
        _lastBleEvent.value = "Disconnected all BLE sensors"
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

    private suspend fun writeEsp32Characteristic(uuid: UUID, bytes: ByteArray, timeoutMs: Long = 5000): Boolean {
        val gatt = esp32Gatt ?: return false
        val chr = esp32Characteristic(uuid) ?: return false
        val deferred = CompletableDeferred<Boolean>()
        synchronized(writeResults) { writeResults[uuid] = deferred }
        val started: Boolean = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            gatt.writeCharacteristic(chr, bytes, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == BluetoothStatusCodes.SUCCESS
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
                deferred.complete(parseReassembledRecordPayload(recordBuffer.toByteArray()))
            }
        } catch (e: Exception) {
            deferred.completeExceptionally(e)
        }
    }

    /**
     * PHONE_CONTRACT section 5: TimeSync -> Context -> (optional BpExtra) -> ManualInputs
     * -> lock (FFE3=2) -> CardWrite(pid) on FFE7 -> reassemble INDICATE chunks -> split cbor||sig
     * -> enqueue verbatim ESP32 CBOR+sig in the Room outbox (no phone re-signing).
     */
    suspend fun fetchEsp32SignedRecord(
        patientId: String,
        chwUserId: String?,
        facilityId: String?,
        rulesetId: String?,
        inputs: News2Inputs,
        systolicBpMmHg: Int,
        diastolicBpMmHg: Int,
        manualBpOverride: Boolean = false,
        glucoseMgDl: Int? = null,
        fallbackEsp32Mac: String? = null
    ): EncounterEntity {
        check(ensureEsp32Ready(fallbackEsp32Mac)) {
            "ESP32 disconnected — tap Reconnect ESP32 and retry"
        }
        val patientBytes = runCatching { uuidToBytes(patientId) }
            .getOrElse { throw IllegalStateException("patientId must be a UUID: $patientId") }

        val timeSync = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN)
            .putLong(System.currentTimeMillis() / 1000).array()
        check(writeEsp32Characteristic(UUID_ESP32_TIME_SYNC, timeSync)) { "FFE2 TimeSync write failed" }
        delay(40)

        fun contextBytes(value: String?): ByteArray =
            value?.let { runCatching { uuidToBytes(it) }.getOrNull() } ?: ByteArray(16)
        val context = patientBytes + contextBytes(chwUserId) + contextBytes(facilityId) + contextBytes(rulesetId)
        check(writeEsp32Characteristic(UUID_ESP32_CONTEXT, context)) { "FFF0 Context write failed" }
        delay(40)

        if (glucoseMgDl != null && glucoseMgDl in 10..900) {
            val glucBytes = ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN)
                .putShort(glucoseMgDl.toShort())
                .put(3.toByte()) // random
                .put((if (_glucoseMgDl.value != null) 1 else 0).toByte())
                .array()
            writeEsp32Characteristic(UUID_ESP32_GLUCOSE_INPUT, glucBytes)
            delay(40)
        }

        // Preserve ESP32-captured Omron BLE BP when ESP32 already reported live BP and the CHW
        // did not manually override BP or connect a direct phone BP cuff.
        val directBp = directBpMeasurement
        val esp32Bp = esp32BpMeasurement
        val sendSbp: Int
        val sendDbp: Int
        if (esp32Bp != null && directBp == null && !manualBpOverride) {
            sendSbp = 0
            sendDbp = 0
        } else if (directBp != null && !manualBpOverride) {
            val bpExtra = byteArrayOf(
                (directBp.pulseBpm ?: 0).coerceIn(0, 255).toByte(),
                directBp.meanArterialPressureMmHg.coerceIn(0, 255).toByte(),
                0.toByte(),
                1.toByte() // src=1: phone-bridged BLE BP cuff -> BLE_GATT_0x1810
            )
            writeEsp32Characteristic(UUID_ESP32_BP_EXTRA, bpExtra)
            delay(40)
            sendSbp = directBp.systolicMmHg
            sendDbp = directBp.diastolicMmHg
        } else {
            sendSbp = systolicBpMmHg
            sendDbp = diastolicBpMmHg
        }

        val manual = ByteBuffer.allocate(7).order(ByteOrder.LITTLE_ENDIAN)
            .put(inputs.respiratoryRateBpm.toByte())
            .put(acvpuToEnum(inputs.consciousnessAcvpu).toByte())
            .put((if (inputs.supplementalOxygen) 1 else 0).toByte())
            .putShort(sendSbp.toShort())
            .putShort(sendDbp.toShort())
            .array()
        check(writeEsp32Characteristic(UUID_ESP32_MANUAL_INPUTS, manual)) { "FFE5 ManualInputs write failed" }
        delay(40)

        check(writeEsp32Characteristic(UUID_ESP32_MEAS_CTRL, byteArrayOf(0x02))) { "FFE3 lock write failed" }
        delay(40)

        check(esp32RecordEnabled) { "FFE7 indications not enabled on ESP32" }
        val deferred = CompletableDeferred<RelayedEsp32Record>()
        synchronized(this) {
            recordBuffer.reset()
            recordNextSeq = 0
            recordDeferred = deferred
        }
        try {
            check(writeEsp32Characteristic(UUID_ESP32_RECORD_CHAR, patientBytes)) {
                "ESP32 link dropped during 0xFFE7 CardWrite — tap Reconnect ESP32 and retry"
            }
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
            fun numDouble(map: Map<*, *>, key: String): Double = (map[key] as? Number)?.toDouble() ?: 0.0
            fun numInt(map: Map<*, *>, key: String): Int = (map[key] as? Number)?.toInt() ?: 0
            fun str(map: Map<*, *>, key: String): String = map[key] as? String ?: ""

            val recSpo2 = numInt(vitals, "spo2_pct")
            val recHr = numInt(vitals, "heart_rate_bpm")
            val recTemp = numDouble(vitals, "body_temp_c")
            val recSbp = numInt(vitals, "systolic_bp_mmhg")
            val recDbp = numInt(vitals, "diastolic_bp_mmhg")
            val recBpSource = str(vitals, "bp_source").ifBlank { "ESP32_0xFFE0" }
            val recSqi = numInt(vitals, "signal_quality_idx")
            val recMeasuredAt = str(vitals, "measured_at").ifBlank { Instant.now().toString() }

            // Hydrate live UI vitals from the signed ESP32 encounter so Omron BP is reflected.
            if (recSbp > 0 && recDbp > 0) {
                _liveVitals.value = VitalsFrame(
                    spo2Pct = recSpo2.coerceIn(0, 100),
                    heartRateBpm = recHr.coerceIn(0, 260),
                    bodyTempC = recTemp.coerceIn(30.0, 44.0),
                    systolicBpMmHg = recSbp,
                    diastolicBpMmHg = recDbp,
                    bpSource = recBpSource,
                    signalQualityIdx = recSqi.coerceIn(0, 100),
                    measuredAt = recMeasuredAt
                )
            }

            val vitalsJson = """{"spo2_pct":$recSpo2,"heart_rate_bpm":$recHr,"body_temp_c":$recTemp,"systolic_bp_mmhg":$recSbp,"diastolic_bp_mmhg":$recDbp,"bp_source":"$recBpSource","signal_quality_idx":$recSqi,"measured_at":"$recMeasuredAt"}"""
            val news2InputsJson = """{"respiratory_rate_bpm":${numInt(news2InputsMap, "respiratory_rate_bpm")},"supplemental_oxygen":${news2InputsMap["supplemental_oxygen"] ?: false},"consciousness_acvpu":"${str(news2InputsMap, "consciousness_acvpu")}"}"""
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
            return entity
        } finally {
            synchronized(this) { if (recordDeferred === deferred) recordDeferred = null }
        }
    }

    /**
     * Queues encounter_id[16] for 0xFFEF. Call ONLY after the backend accepted
     * the encounter (2xx from /sync/push); deletes the record from the ESP32 outbox.
     */
    fun sendRecordAck(encounterId: String): Boolean {
        if (runCatching { uuidToBytes(encounterId) }.isFailure) return false
        ackQueue.enqueue(encounterId)
        return drainPendingAckQueue()
    }

    private fun drainPendingAckQueue(): Boolean {
        val gatt = esp32Gatt ?: return false
        if (writingDescriptor) return false
        if (synchronized(writeResults) { writeResults.isNotEmpty() }) return false
        val chr = esp32Characteristic(UUID_ESP32_ACK) ?: return false
        val id = ackQueue.nextToDispatch() ?: return false
        val bytes = runCatching { uuidToBytes(id) }.getOrNull()
        if (bytes == null) {
            ackQueue.onWriteCompleted(true)
            return false
        }
        val started: Boolean = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                gatt.writeCharacteristic(chr, bytes, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == BluetoothStatusCodes.SUCCESS
            } else {
                @Suppress("DEPRECATION")
                chr.value = bytes
                @Suppress("DEPRECATION")
                gatt.writeCharacteristic(chr)
            }
        }.getOrDefault(false)
        if (!started) {
            ackQueue.onWriteStartFailed(id)
            return false
        }
        return true
    }

    private fun enableNotifyOrIndicate(
        gatt: BluetoothGatt,
        characteristic: BluetoothGattCharacteristic,
        preferIndicate: Boolean
    ) {
        val props = characteristic.properties
        val hasIndicate = (props and BluetoothGattCharacteristic.PROPERTY_INDICATE) != 0
        val hasNotify = (props and BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0
        val cccdValue = when {
            preferIndicate && hasIndicate -> BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
            !preferIndicate && hasNotify -> BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
            hasIndicate -> BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
            hasNotify -> BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
            else -> return
        }
        gatt.setCharacteristicNotification(characteristic, true)
        val cccd = characteristic.getDescriptor(UUID_CCCD) ?: return
        synchronized(this) {
            cccdWriteQueue.addLast(PendingDescriptorWrite(gatt, cccd, cccdValue))
        }
    }

    @Synchronized
    private fun drainDescriptorQueue(): Boolean {
        if (writingDescriptor) return true
        while (cccdWriteQueue.isNotEmpty()) {
            val item = cccdWriteQueue.removeFirst()
            writingDescriptor = true
            activeDescriptorWrite = item
            val started = runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    item.gatt.writeDescriptor(item.descriptor, item.value) == BluetoothStatusCodes.SUCCESS
                } else {
                    @Suppress("DEPRECATION")
                    item.descriptor.value = item.value
                    @Suppress("DEPRECATION")
                    item.gatt.writeDescriptor(item.descriptor)
                }
            }.getOrDefault(false)
            if (started) {
                return true
            }
            writingDescriptor = false
            activeDescriptorWrite = null
        }
        return false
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
                _liveVitals.value = parsed
            }
            UUID_ESP32_ECG_STREAM -> {
                val chunk = decodeEcgStreamPacket(bytes)
                if (chunk.isNotEmpty()) {
                    ecgRingBuffer.pushMicrovolts(chunk)
                }
            }
            UUID_ESP32_ECG_STATUS -> {
                decodeEcgStatusPacket(bytes)?.let { st ->
                    _ecgStatus.value = st
                }
            }
            UUID_SIG_PLX_SPOT, UUID_SIG_PLX_CONT -> {
                val (spo2, pr) = decodeSigPlxSpO2(bytes) ?: return
                _lastBleEvent.value = "Pulse Ox: SpO2 $spo2%${if (pr > 0) " • HR $pr bpm" else ""}"
                _liveVitals.update { current ->
                    val base = current ?: VitalsFrame(
                        spo2Pct = spo2,
                        heartRateBpm = if (pr > 0) pr else 76,
                        bodyTempC = 36.8,
                        systolicBpMmHg = 118,
                        diastolicBpMmHg = 76,
                        bpSource = "MANUAL_ENTRY",
                        signalQualityIdx = 95,
                        measuredAt = Instant.now().toString()
                    )
                    base.copy(
                        spo2Pct = spo2,
                        heartRateBpm = if (pr > 0) pr else base.heartRateBpm,
                        measuredAt = Instant.now().toString()
                    )
                }
            }
            UUID_SIG_GLUCOSE_MEAS -> {
                val mgDl = decodeSigGlucoseMgDl(bytes) ?: return
                _glucoseMgDl.value = mgDl
                _lastBleEvent.value = "Glucometer: $mgDl mg/dL"
            }
            UUID_SIG_BP_MEASUREMENT, UUID_SIG_BP_INTERMEDIATE -> {
                val bp = parseSigBloodPressure(bytes) ?: return
                directBpMeasurement = bp
                _bpMeasurement.value = bp
                _lastBleEvent.value = buildString {
                    append("Omron BP received: ${bp.systolicMmHg}/${bp.diastolicMmHg} mmHg")
                    bp.pulseBpm?.let { append(" • HR $it bpm") }
                }
                _liveVitals.update { current ->
                    val base = current ?: VitalsFrame(
                        spo2Pct = 98,
                        heartRateBpm = bp.pulseBpm ?: 76,
                        bodyTempC = 36.8,
                        systolicBpMmHg = bp.systolicMmHg,
                        diastolicBpMmHg = bp.diastolicMmHg,
                        bpSource = bp.source,
                        signalQualityIdx = 95,
                        measuredAt = Instant.now().toString()
                    )
                    base.copy(
                        heartRateBpm = if (base.heartRateBpm <= 0 && bp.pulseBpm != null) bp.pulseBpm else base.heartRateBpm,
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
     * Unpacks ESP32 0xFFE4 LiveVitals wire packet (little-endian):
     * - Legacy 5 B: [0] spo2Pct (u8), [1] heartRateBpm (u8), [2..3] tempC*10 (u16), [4] sqi (u8)
     * - Extended 10 B: adds [5..6] sbp (u16), [7..8] dbp (u16), [9] bp_source (0=BLE_GATT_0x1810, 1=MANUAL)
     */
    fun parseEsp32LiveVitals(bytes: ByteArray): VitalsFrame {
        val pkt = decodeEsp32LiveVitalsPacket(bytes)
        if (pkt.systolicBpMmHg > 0 && pkt.diastolicBpMmHg > 0) {
            val src = if (pkt.bpSourceCode == 0) "BLE_GATT_0x1810" else "MANUAL_CUFF_ENTRY"
            val relayed = BpMeasurement(
                systolicMmHg = pkt.systolicBpMmHg,
                diastolicMmHg = pkt.diastolicBpMmHg,
                meanArterialPressureMmHg = 0,
                pulseBpm = pkt.heartRateBpm.takeIf { it > 20 },
                source = src
            )
            esp32BpMeasurement = relayed
            if (directBpMeasurement == null) {
                _bpMeasurement.value = relayed
            }
        }

        val activeBp = directBpMeasurement ?: esp32BpMeasurement
        val resolvedTempC = decodeBodyTempC(pkt.tempRawX10) ?: 0.0

        return VitalsFrame(
            spo2Pct = pkt.spo2Pct.coerceIn(0, 100),
            heartRateBpm = pkt.heartRateBpm.coerceIn(0, 260),
            bodyTempC = resolvedTempC,
            systolicBpMmHg = activeBp?.systolicMmHg ?: 0,
            diastolicBpMmHg = activeBp?.diastolicMmHg ?: 0,
            bpSource = activeBp?.source ?: "ESP32_0xFFE0",
            signalQualityIdx = pkt.sqi.coerceIn(0, 100),
            measuredAt = Instant.now().toString()
        )
    }

    /** Parses Bluetooth SIG 0x2A35 / 0x2A36 IEEE-11073 16-bit SFLOAT blood pressure measurement. */
    fun parseSigBloodPressure(bytes: ByteArray): BpMeasurement? = decodeSigBloodPressure(bytes)
}
