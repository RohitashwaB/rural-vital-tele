package org.ruralvitals.mobile.data.hardware

import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.ruralvitals.mobile.domain.model.VitalsFrame
import java.util.*
import kotlin.coroutines.resume
import kotlin.coroutines.suspendCancellableCoroutine

/** Dual-peripheral BLE GATT manager.
 *
 * ESP32 Service 0xFFE0 (chars 0xFFE1..0xFFE8) + Bluetooth SIG Blood Pressure
 * Service 0x1810 (char 0x2A35 Intermediate Cuff Pressure).
 * Exposes conflated StateFlows for live vitals and BP measurements.
 */
class DualBleGattManager private constructor(context: Context) {

    private val bluetoothAdapter: BluetoothAdapter by lazy {
        (context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager).adapter
    }

    private val gattDevices = mutableMapOf<String, BluetoothGatt>()

    /** Live vitals conflated flow (from ESP32 0xFFE4). */
    private val _liveVitals = MutableStateFlow<VitalsFrame?>(null)
    val liveVitals: StateFlow<VitalsFrame?> = _liveVitals.asStateFlow()

    /** BP measurement conflated flow (from SIG cuff 0x2A35). */
    private val _bpMeasurement = MutableStateFlow<BpMeasurement?>(null)
    val bpMeasurement: StateFlow<BpMeasurement?> = _bpMeasurement.asStateFlow()

    private val gattCallback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                gatt.discoverServices()
            }
        }

        override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
            if (status == BluetoothGatt.GATT_SUCCESS) {
                // ESP32 0xFFE0
                val svc = gatt.getService(java.util.UUID.fromString("0000ffe0-0000-1000-8000-00805f9b34fb"))
                if (svc != null) {
                    // 0xFFE4 LiveVitals notify
                    val chr = svc.getCharacteristic(java.util.UUID.fromString("0000ffe4-0000-1000-8000-00805f9b34fb"))
                    chr?.let { gatt.setCharacteristicNotification(it, true) }
                }
                // SIG BP Cuff 0x1810 -> 0x2A35
                val bpSvc = gatt.getService(BluetoothGattService.SERVICE_BLOOD_PRESSURE)
                bpSvc?.let {
                    val chr = it.getCharacteristic(BluetoothGattCharacteristic.CHARACTERISTIC_INTERMEDIATE_CUFF_PRESSURE)
                    chr?.let { gatt.setCharacteristicNotification(it, true) }
                }
            }
        }

        override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
            val uuid = characteristic.uuid
            val value = characteristic.value ?: return
            when {
                uuid.toString().contains("FFE4", ignoreCase = true) -> {
                    _liveVitals.value = parseLiveVitals(value)
                }
                uuid == BluetoothGattCharacteristic.CHARACTERISTIC_INTERMEDIATE_CUFF_PRESSURE -> {
                    _bpMeasurement.value = parseBp(value)
                }
            }
        }
    }

    fun connect(deviceAddress: String) {
        val device = bluetoothAdapter.getRemoteDevice(deviceAddress) ?: return
        val gatt = device.connectGatt(context, false, gattCallback)
        gattDevices[deviceAddress] = gatt
    }

    fun disconnect(deviceAddress: String) {
        gattDevices[deviceAddress]?.close()
        gattDevices.remove(deviceAddress)
    }

    suspend fun readCharacteristic(deviceAddress: String, uuid: String): ByteArray? =
        suspendCancellableCoroutine { cont ->
            gattDevices[deviceAddress]?.let { gatt ->
                val svc = uuid.take(4).toUpperCase() == "FFE0"?.let {
                    gatt.getService(java.util.UUID.fromString("0000$uuid-0000-1000-8000-00805f9b34fb"))
                } ?: gatt.getService(java.util.UUID.fromString(uuid))
                val chr = svc?.getCharacteristic(java.util.UUID.fromString(uuid))
                if (chr != null && gatt.readCharacteristic(chr)) {
                    cont.resume(characteristic.value)
                } else {
                    cont.resume(null)
                }
            } ?: cont.resume(null)
        }

    private fun parseLiveVitals(value: ByteArray): VitalsFrame {
        // Stub: unpack packed LiveVitals_t (little-endian).
        return VitalsFrame(
            spo2Pct = value.getOrNull(0)?.toInt() ?: 0,
            heartRateBpm = value.getOrNull(1)?.toInt() ?: 0,
            bodyTempC = 0.0,
            systolicBpMmHg = 0,
            diastolicBpMmHg = 0,
            bpSource = "BLE_GATT_0x1810",
            signalQualityIdx = value.getOrNull(2)?.toInt() ?: 0,
            measuredAt = System.currentTimeMillis().toString()
        )
    }

    private fun parseBp(value: ByteArray): BpMeasurement {
        return BpMeasurement(systolic = 0, diastolic = 0, mmHg = 0)
    }

    data class BpMeasurement(val systolic: Int, val diastolic: Int, val mmHg: Int)

    companion object {
        @Volatile private var instance: DualBleGattManager? = null
        fun get(context: Context): DualBleGattManager =
            instance ?: synchronized(this) { instance ?: DualBleGattManager(context.applicationContext).also { instance = it } }
    }
}

private fun ByteArray.getOrNull(index: Int): Int? = if (index < size) this[index].toInt() else null
