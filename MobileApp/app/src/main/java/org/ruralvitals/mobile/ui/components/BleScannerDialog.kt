package org.ruralvitals.mobile.ui.components

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat

data class DiscoveredBleSensor(
    val name: String,
    val address: String,
    val rssi: Int
)

@SuppressLint("MissingPermission")
@Composable
fun BleScannerDialog(
    onDismiss: () -> Unit,
    onSelectSensor: (name: String, macAddress: String) -> Unit
) {
    val context = LocalContext.current
    val devices = remember { mutableStateListOf<DiscoveredBleSensor>() }
    var isScanning by remember { mutableStateOf(false) }
    var manualMac by remember { mutableStateOf("") }
    var statusText by remember { mutableStateOf("Scan for nearby ESP32 Vitals Hub (0xFFE0) or SIG BP Cuff (0x1810).") }

    val requiredPermissions = remember {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
        } else {
            arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
        }
    }

    val scanCallback = remember {
        object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                val addr = result.device?.address ?: return
                val devName = result.device?.name ?: result.scanRecord?.deviceName ?: "BLE Medical Sensor"
                val isPriority = addr.equals("B0:3F:D3:5C:43:1A", ignoreCase = true) ||
                    devName.contains("RVT", ignoreCase = true) ||
                    devName.contains("Omron", ignoreCase = true) ||
                    devName.contains("BP", ignoreCase = true)
                val displayName = if (addr.equals("B0:3F:D3:5C:43:1A", ignoreCase = true) && devName == "BLE Medical Sensor") "RVT-Edge (ESP32 Hub)" else devName
                val existingIdx = devices.indexOfFirst { it.address == addr }
                if (existingIdx >= 0) {
                    if (devices[existingIdx].name == "BLE Medical Sensor" && displayName != "BLE Medical Sensor") {
                        devices[existingIdx] = DiscoveredBleSensor(displayName, addr, result.rssi)
                    }
                } else if (isPriority) {
                    devices.add(0, DiscoveredBleSensor(displayName, addr, result.rssi))
                } else if (devices.size < 4) {
                    devices.add(DiscoveredBleSensor(displayName, addr, result.rssi))
                }
            }

            override fun onScanFailed(errorCode: Int) {
                isScanning = false
                statusText = "BLE scan failed (code $errorCode). Enter MAC manually below."
            }
        }
    }

    fun startBleScan() {
        val btManager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        val scanner = btManager?.adapter?.bluetoothLeScanner
        if (scanner == null) {
            statusText = "Bluetooth adapter unavailable or turned off."
            return
        }
        devices.clear()
        isScanning = true
        statusText = "Scanning for medical peripherals..."
        runCatching { scanner.startScan(scanCallback) }.onFailure {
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
            statusText = "Bluetooth permissions denied. You can still pair by MAC address."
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
                        Text(if (isScanning) "Scanning..." else "Scan Sensors", maxLines = 1, softWrap = false)
                    }
                    if (isScanning) {
                        OutlinedButton(onClick = { stopBleScan() }) {
                            Text("Stop", maxLines = 1, softWrap = false)
                        }
                    }
                }

                devices.forEach { dev ->
                    Surface(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                stopBleScan()
                                onSelectSensor(dev.name, dev.address)
                            },
                        shape = RoundedCornerShape(8.dp),
                        color = MaterialTheme.colorScheme.surfaceVariant
                    ) {
                        Column(modifier = Modifier.padding(10.dp)) {
                            Text(dev.name, fontWeight = FontWeight.SemiBold)
                            Text(
                                "${dev.address} • RSSI ${dev.rssi} dBm",
                                style = MaterialTheme.typography.labelSmall
                            )
                        }
                    }
                }

                HorizontalDivider()

                OutlinedTextField(
                    value = manualMac,
                    onValueChange = { manualMac = it.uppercase() },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Or Enter MAC (e.g. AA:BB:CC:11:22:33)") },
                    singleLine = true
                )
                Button(
                    onClick = {
                        if (manualMac.trim().length >= 11) {
                            stopBleScan()
                            onSelectSensor("Manual BLE Hub", manualMac.trim())
                        }
                    },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("Connect MAC Address")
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
