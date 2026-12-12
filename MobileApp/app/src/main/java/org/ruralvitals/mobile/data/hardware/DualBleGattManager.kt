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
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import org.ruralvitals.mobile.domain.model.VitalsFrame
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

@Singleton
@SuppressLint("MissingPermission")
class DualBleGattManager @Inject constructor(
    @ApplicationContext private val appContext: Context
) {
    companion object {
        val UUID_ESP32_SERVICE: UUID = UUID.fromString("0000ffe0-0000-1000-8000-00805f9b34fb")
        val UUID_ESP32_VITALS_CHAR: UUID = UUID.fromString("0000ffe4-0000-1000-8000-00805f9b34fb")
        val UUID_SIG_BP_SERVICE: UUID = UUID.fromString("00001810-0000-1000-8000-00805f9b34fb")
        val UUID_SIG_BP_MEASUREMENT: UUID = UUID.fromString("00002a35-0000-1000-8000-00805f9b34fb")
        val UUID_SIG_BP_INTERMEDIATE: UUID = UUID.fromString("00002a36-0000-1000-8000-00805f9b34fb")
        val UUID_CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
    }

    private val bluetoothAdapter: BluetoothAdapter? by lazy {
        (appContext.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
    }

    private val gattClients = mutableMapOf<String, BluetoothGatt>()
    private val cccdWriteQueue = ArrayDeque<Pair<BluetoothGatt, BluetoothGattDescriptor>>()
    private var writingDescriptor = false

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
                gattClients.remove(address)?.close()
                updateConnectionFlags(address, BleLinkState.DISCONNECTED)
            }
        }

        override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
            if (status != BluetoothGatt.GATT_SUCCESS) return
            val address = gatt.device?.address ?: return

            gatt.getService(UUID_ESP32_SERVICE)?.let { svc ->
                _esp32State.value = BleLinkState.READY
                svc.getCharacteristic(UUID_ESP32_VITALS_CHAR)?.let { chr ->
                    enableNotifications(gatt, chr)
                }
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
        }

        override fun onDescriptorWrite(
            gatt: BluetoothGatt,
            descriptor: BluetoothGattDescriptor,
            status: Int
        ) {
            writingDescriptor = false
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

        val gatt = device.connectGatt(appContext, false, gattCallback)
        if (gatt != null) {
            gattClients[deviceAddress] = gatt
        }
    }

    fun disconnectAll() {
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

    private fun enableNotifications(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
        gatt.setCharacteristicNotification(characteristic, true)
        val cccd = characteristic.getDescriptor(UUID_CCCD) ?: return
        cccdWriteQueue.addLast(gatt to cccd)
        drainDescriptorQueue()
    }

    @Synchronized
    private fun drainDescriptorQueue() {
        if (writingDescriptor || cccdWriteQueue.isEmpty()) return
        val (gatt, cccd) = cccdWriteQueue.removeFirst()
        writingDescriptor = true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            gatt.writeDescriptor(cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
        } else {
            @Suppress("DEPRECATION")
            cccd.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
            @Suppress("DEPRECATION")
            gatt.writeDescriptor(cccd)
        }
    }

    private fun handleCharacteristicPayload(uuid: UUID, bytes: ByteArray) {
        when (uuid) {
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
     * Unpacks ESP32 0xFFE4 LiveVitals packet (little-endian):
     * [0]: spo2Pct (uint8), [1..2]: heartRateBpm (uint16), [3..4]: tempC * 100 (uint16), [5]: sqi (uint8)
     */
    fun parseEsp32LiveVitals(bytes: ByteArray): VitalsFrame {
        val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        val spo2 = if (bytes.isNotEmpty()) (buf.get(0).toInt() and 0xFF) else 0
        val hr = if (bytes.size >= 3) (buf.getShort(1).toInt() and 0xFFFF) else (bytes.getOrNull(1)?.toInt()?.and(0xFF) ?: 0)
        val tempRaw = if (bytes.size >= 5) (buf.getShort(3).toInt() and 0xFFFF) else 3680
        val sqi = if (bytes.size >= 6) (buf.get(5).toInt() and 0xFF) else 90

        return VitalsFrame(
            spo2Pct = spo2.coerceIn(0, 100),
            heartRateBpm = hr.coerceIn(0, 260),
            bodyTempC = (tempRaw / 100.0).coerceIn(30.0, 44.0),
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
