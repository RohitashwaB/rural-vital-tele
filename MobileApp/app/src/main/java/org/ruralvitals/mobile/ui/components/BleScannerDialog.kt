package org.ruralvitals.mobile.ui.components

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.ParcelUuid
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import org.ruralvitals.mobile.data.hardware.BleSensorRole
import org.ruralvitals.mobile.data.hardware.DualBleGattManager

private const val KNOWN_ESP32_MAC = "B0:3F:D3:5C:43:1A"
private val PARCEL_UUID_ESP32 = ParcelUuid(DualBleGattManager.UUID_ESP32_SERVICE)
private val PARCEL_UUID_SIG_BP = ParcelUuid(DualBleGattManager.UUID_SIG_BP_SERVICE)
private val PARCEL_UUID_SIG_PLX = ParcelUuid(DualBleGattManager.UUID_SIG_PLX_SERVICE)
private val PARCEL_UUID_SIG_GLUC = ParcelUuid(DualBleGattManager.UUID_SIG_GLUCOSE_SERVICE)

data class DiscoveredBleSensor(
    val name: String,
    val address: String,
    val rssi: Int,
    val isEsp32: Boolean,
    val isBpCuff: Boolean,
    val isPulseOx: Boolean = false,
    val isGlucometer: Boolean = false,
    val isBonded: Boolean = false
) {
    val isPriority: Boolean get() = isEsp32 || isBpCuff || isPulseOx || isGlucometer
}

@SuppressLint("MissingPermission")
@Composable
fun BleScannerDialog(
    onDismiss: () -> Unit,
    onSelectSensor: (name: String, macAddress: String, role: BleSensorRole) -> Unit
) {
    val context = LocalContext.current
    val devices = remember { mutableStateListOf<DiscoveredBleSensor>() }
    var isScanning by remember { mutableStateOf(false) }
    var manualMac by remember { mutableStateOf(KNOWN_ESP32_MAC) }
    var statusText by remember {
        mutableStateOf("Scan for RVT-Edge ESP32 (0xFFE0) or Omron / SIG BP Cuff (0x1810).")
    }

    val requiredPermissions = remember {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
        } else {
            arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
        }
    }

    fun upsertSensor(sensor: DiscoveredBleSensor) {
        val existingIdx = devices.indexOfFirst { it.address.equals(sensor.address, ignoreCase = true) }
        if (existingIdx >= 0) {
            val prev = devices[existingIdx]
            val merged = prev.copy(
                name = if (prev.name == "BLE Sensor" && sensor.name != "BLE Sensor") sensor.name else prev.name,
                rssi = if (sensor.rssi != 0) sensor.rssi else prev.rssi,
                isEsp32 = prev.isEsp32 || sensor.isEsp32,
                isBpCuff = prev.isBpCuff || sensor.isBpCuff,
                isBonded = prev.isBonded || sensor.isBonded
            )
            devices[existingIdx] = merged
        } else if (sensor.isPriority) {
            val insertAt = devices.indexOfFirst { !it.isPriority }.let { if (it < 0) devices.size else it }
            devices.add(insertAt, sensor)
        } else if (devices.count { !it.isPriority } < 12) {
            devices.add(sensor)
        }
    }

    fun seedBondedMedicalDevices() {
        val hasConnect = Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
        if (!hasConnect) return
        val adapter = (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter ?: return
        runCatching {
            adapter.bondedDevices?.forEach { dev ->
                val addr = dev.address?.uppercase() ?: return@forEach
                val name = dev.name ?: return@forEach
                val isEsp = addr.equals(KNOWN_ESP32_MAC, ignoreCase = true) ||
                    name.contains("RVT", ignoreCase = true) ||
                    name.contains("ESP32", ignoreCase = true)
                val isBp = name.startsWith("BLESmart_", ignoreCase = true) ||
                    name.contains("OMRON", ignoreCase = true) ||
                    name.startsWith("HEM-", ignoreCase = true) ||
                    name.contains("BP", ignoreCase = true)
                val isPlx = name.contains("JPD", ignoreCase = true) ||
                    name.contains("Jumper", ignoreCase = true) ||
                    name.contains("Oximeter", ignoreCase = true) ||
                    name.contains("SpO2", ignoreCase = true)
                val isGluc = name.contains("Accu-Chek", ignoreCase = true) ||
                    name.contains("AccuChek", ignoreCase = true) ||
                    name.contains("Instant", ignoreCase = true) ||
                    name.contains("Glucose", ignoreCase = true)
                if (isEsp || isBp || isPlx || isGluc) {
                    upsertSensor(
                        DiscoveredBleSensor(
                            name = name,
                            address = addr,
                            rssi = 0,
                            isEsp32 = isEsp,
                            isBpCuff = isBp && !isEsp,
                            isPulseOx = isPlx && !isEsp,
                            isGlucometer = isGluc && !isEsp,
                            isBonded = true
                        )
                    )
                }
            }
        }
    }

    val scanCallback = remember {
        object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                val addr = result.device?.address?.uppercase() ?: return
                val rawName = result.scanRecord?.deviceName ?: result.device?.name
                val uuids = result.scanRecord?.serviceUuids.orEmpty()

                val hasEspUuid = uuids.any { it == PARCEL_UUID_ESP32 }
                val hasBpUuid = uuids.any { it == PARCEL_UUID_SIG_BP }
                val hasPlxUuid = uuids.any { it == PARCEL_UUID_SIG_PLX }
                val hasGlucUuid = uuids.any { it == PARCEL_UUID_SIG_GLUC }
                val isEsp32 = addr.equals(KNOWN_ESP32_MAC, ignoreCase = true) ||
                    hasEspUuid ||
                    rawName?.contains("RVT", ignoreCase = true) == true ||
                    rawName?.contains("ESP32", ignoreCase = true) == true
                val isBpCuff = !isEsp32 && (
                    hasBpUuid ||
                        rawName?.startsWith("BLESmart_", ignoreCase = true) == true ||
                        rawName?.contains("OMRON", ignoreCase = true) == true ||
                        rawName?.startsWith("HEM-", ignoreCase = true) == true ||
                        rawName?.contains("BP", ignoreCase = true) == true
                    )
                val isPulseOx = !isEsp32 && (
                    hasPlxUuid ||
                        rawName?.contains("JPD", ignoreCase = true) == true ||
                        rawName?.contains("Jumper", ignoreCase = true) == true ||
                        rawName?.contains("Oximeter", ignoreCase = true) == true
                    )
                val isGlucometer = !isEsp32 && (
                    hasGlucUuid ||
                        rawName?.contains("Accu-Chek", ignoreCase = true) == true ||
                        rawName?.contains("AccuChek", ignoreCase = true) == true ||
                        rawName?.contains("Instant", ignoreCase = true) == true ||
                        rawName?.contains("Glucose", ignoreCase = true) == true
                    )

                // Ignore unnamed ambient beacons unless they match a clinical UUID/MAC.
                if (!isEsp32 && !isBpCuff && !isPulseOx && !isGlucometer && rawName.isNullOrBlank()) return

                val displayName = when {
                    !rawName.isNullOrBlank() -> rawName
                    isEsp32 -> "RVT-Edge (ESP32 Hub)"
                    isBpCuff -> "SIG Blood Pressure Cuff"
                    isPulseOx -> "Jumper JPD-500G Pulse Ox"
                    isGlucometer -> "Accu-Chek Instant Glucometer"
                    else -> "BLE Sensor"
                }

                upsertSensor(
                    DiscoveredBleSensor(
                        name = displayName,
                        address = addr,
                        rssi = result.rssi,
                        isEsp32 = isEsp32,
                        isBpCuff = isBpCuff,
                        isPulseOx = isPulseOx,
                        isGlucometer = isGlucometer
                    )
                )
            }

            override fun onScanFailed(errorCode: Int) {
                isScanning = false
                statusText = "BLE scan failed (code $errorCode). Use quick MAC connect below."
            }
        }
    }

    fun startBleScan() {
        val btManager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        val adapter = btManager?.adapter
        val scanner = adapter?.bluetoothLeScanner
        if (adapter == null || !adapter.isEnabled || scanner == null) {
            statusText = "Bluetooth adapter unavailable or turned off."
            return
        }
        devices.clear()
        seedBondedMedicalDevices()
        isScanning = true
        statusText = "Scanning (low-latency) for RVT-Edge & Omron BP..."
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build()
        runCatching { scanner.startScan(null, settings, scanCallback) }.onFailure {
            isScanning = false
            statusText = "Unable to start BLE scan: ${it.message}"
        }
    }

    fun stopBleScan() {
        if (!isScanning) return
        val btManager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        runCatching { btManager?.adapter?.bluetoothLeScanner?.stopScan(scanCallback) }
        isScanning = false
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        if (grants.values.all { it }) {
            startBleScan()
        } else {
            statusText = "Bluetooth permissions denied. Grant Nearby Devices permission to scan or connect."
        }
    }

    LaunchedEffect(Unit) {
        val hasPerms = requiredPermissions.all {
            ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED
        }
        if (hasPerms) {
            startBleScan()
        } else {
            seedBondedMedicalDevices()
        }
    }

    DisposableEffect(Unit) {
        onDispose { stopBleScan() }
    }

    AlertDialog(
        onDismissRequest = {
            stopBleScan()
            onDismiss()
        },
        containerColor = MaterialTheme.colorScheme.background,
        title = { Text("Pair BLE Clinical Sensors") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = statusText,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = {
                            val hasPerms = requiredPermissions.all {
                                ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED
                            }
                            if (hasPerms) startBleScan() else permissionLauncher.launch(requiredPermissions)
                        },
                        modifier = Modifier.weight(1f)
                    ) {
                        Text(if (isScanning) "Rescanning..." else "Scan Sensors", maxLines = 1, softWrap = false)
                    }
                    if (isScanning) {
                        OutlinedButton(onClick = { stopBleScan() }) {
                            Text("Stop", maxLines = 1, softWrap = false)
                        }
                    }
                }

                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 96.dp, max = 230.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    if (devices.isEmpty()) {
                        item {
                            Surface(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(8.dp),
                                color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)
                            ) {
                                Text(
                                    text = if (isScanning) {
                                        "Listening for RVT-Edge (0xFFE0) and Omron BP (0x1810)..."
                                    } else {
                                        "No BLE sensors discovered yet. Tap Scan Sensors or connect via MAC below."
                                    },
                                    modifier = Modifier.padding(12.dp),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    } else {
                        items(devices, key = { it.address }) { dev ->
                            val badge = when {
                                dev.isEsp32 -> "ESP32 HUB"
                                dev.isBpCuff -> "BP CUFF"
                                dev.isPulseOx -> "SPO2 OX"
                                dev.isGlucometer -> "GLUCOSE"
                                else -> "BLE"
                            }
                            val role = when {
                                dev.isEsp32 -> BleSensorRole.ESP32
                                dev.isBpCuff -> BleSensorRole.BP_CUFF
                                dev.isPulseOx -> BleSensorRole.PULSE_OX
                                dev.isGlucometer -> BleSensorRole.GLUCOMETER
                                else -> BleSensorRole.ESP32
                            }
                            Surface(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        stopBleScan()
                                        onSelectSensor(dev.name, dev.address, role)
                                    },
                                shape = RoundedCornerShape(8.dp),
                                color = if (dev.isPriority) {
                                    MaterialTheme.colorScheme.primaryContainer
                                } else {
                                    MaterialTheme.colorScheme.surfaceVariant
                                }
                            ) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(12.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(dev.name, fontWeight = FontWeight.SemiBold)
                                        Text(
                                            text = buildString {
                                                append(dev.address)
                                                if (dev.rssi != 0) append(" • ${dev.rssi} dBm")
                                                if (dev.isBonded) append(" • Bonded")
                                            },
                                            style = MaterialTheme.typography.labelSmall
                                        )
                                    }
                                    Surface(
                                        shape = RoundedCornerShape(6.dp),
                                        color = MaterialTheme.colorScheme.primary
                                    ) {
                                        Text(
                                            text = badge,
                                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.onPrimary,
                                            maxLines = 1,
                                            softWrap = false
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                HorizontalDivider()

                OutlinedTextField(
                    value = manualMac,
                    onValueChange = { manualMac = it.uppercase() },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Direct MAC (RVT-Edge or Omron)") },
                    singleLine = true
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Button(
                        onClick = {
                            val mac = manualMac.trim()
                            if (mac.length >= 17) {
                                stopBleScan()
                                onSelectSensor("RVT-Edge", mac, BleSensorRole.ESP32)
                            }
                        },
                        modifier = Modifier.weight(1f),
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp)
                    ) {
                        Text("Connect ESP32", maxLines = 1, softWrap = false)
                    }
                    OutlinedButton(
                        onClick = {
                            val mac = manualMac.trim()
                            if (mac.length >= 17) {
                                stopBleScan()
                                onSelectSensor("Omron BP", mac, BleSensorRole.BP_CUFF)
                            }
                        },
                        modifier = Modifier.weight(1f),
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp)
                    ) {
                        Text("Connect BP", maxLines = 1, softWrap = false)
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = {
            TextButton(onClick = {
                stopBleScan()
                onDismiss()
            }) {
                Text("Close")
            }
        }
    )
}
