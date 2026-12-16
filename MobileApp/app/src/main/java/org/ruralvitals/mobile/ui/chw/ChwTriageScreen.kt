package org.ruralvitals.mobile.ui.chw

import androidx.compose.ui.focus.onFocusChanged

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.style.TextOverflow
import org.ruralvitals.mobile.data.hardware.BleLinkState
import org.ruralvitals.mobile.ui.components.BleScannerDialog
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import org.ruralvitals.mobile.domain.model.TriageTier
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.size
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.TextButton
import org.ruralvitals.mobile.ui.components.rememberDoctorStethoscopeIcon
import org.ruralvitals.mobile.ui.components.SyncStatusTopBar
import org.ruralvitals.mobile.ui.components.TriageTierBadge
import org.ruralvitals.mobile.ui.components.VitalMetricCard
import org.ruralvitals.mobile.ui.theme.LocalTriageColors

@Composable
fun ChwTriageScreen(viewModel: ChwTriageViewModel) {
    val state by viewModel.uiState.collectAsState()
    var showDoctorPortal by remember { mutableStateOf(false) }
    var showBleDialog by remember { mutableStateOf(false) }
    var showSimulatorControls by remember { mutableStateOf(false) }
    var showDoctorDropdown by remember { mutableStateOf(false) }
    var showCustomDoctorInput by remember { mutableStateOf(false) }
    val triageColors = LocalTriageColors.current
    val (tierSolid, tierContainer, onTierContainer) = triageColors.colorsFor(state.liveEvaluation.tier)

    if (showBleDialog) {
        BleScannerDialog(
            onDismiss = { showBleDialog = false },
            onSelectSensor = { name, mac, role ->
                viewModel.connectSensor(name, mac, role)
                showBleDialog = false
            }
        )
    }

    if (showDoctorPortal) {
        val activeDoc = state.availableDoctors.find { it.doctorId == state.selectedDoctorId }
        val doctorIcon = rememberDoctorStethoscopeIcon()
        AlertDialog(
            onDismissRequest = { showDoctorPortal = false },
            containerColor = MaterialTheme.colorScheme.background,
            icon = {
                Icon(
                    imageVector = doctorIcon,
                    contentDescription = "Doctor Portal",
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(28.dp)
                )
            },
            title = {
                Text(
                    text = "Doctor Assignment Portal",
                    style = MaterialTheme.typography.titleLarge
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(10.dp),
                        color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.6f)
                    ) {
                        Column(modifier = Modifier.padding(10.dp)) {
                            Text(
                                text = "Current Assigned Doctor",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onPrimaryContainer
                            )
                            Text(
                                text = "${activeDoc?.fullName ?: "Shared Pool"} (${state.selectedDoctorId})",
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.onPrimaryContainer
                            )
                        }
                    }

                    OutlinedTextField(
                        value = state.doctorIdLookupInput,
                        onValueChange = viewModel::onDoctorIdLookupChanged,
                        modifier = Modifier.fillMaxWidth(),
                        label = { Text("Enter Doctor ID (e.g. DOC-101)") },
                        singleLine = true
                    )

                    if (state.quarantinedCount > 0) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        OutlinedButton(
                            onClick = viewModel::retryQuarantinedSync,
                            modifier = Modifier.weight(1f),
                            enabled = !state.isSyncing
                        ) {
                            Text(
                                text = "Retry Quarantined (${state.quarantinedCount})",
                                maxLines = 1,
                                softWrap = false
                            )
                        }
                        OutlinedButton(
                            onClick = viewModel::clearQuarantinedRecords,
                            enabled = !state.isSyncing
                        ) {
                            Text("Clear", maxLines = 1, softWrap = false)
                        }
                    }
                }

                Button(
                        onClick = {
                            if (state.doctorIdLookupInput.isNotBlank()) {
                                viewModel.switchDoctorById()
                                showDoctorPortal = false
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Text("Switch Doctor by ID", maxLines = 1, softWrap = false)
                    }

                    HorizontalDivider()

                    Text(
                        text = "Hospital Doctors Directory",
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.SemiBold
                    )

                    state.availableDoctors.forEach { doc ->
                        Surface(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    viewModel.selectTargetDoctor(doc.doctorId)
                                    showDoctorPortal = false
                                },
                            shape = RoundedCornerShape(8.dp),
                            color = if (state.selectedDoctorId == doc.doctorId) {
                                MaterialTheme.colorScheme.primaryContainer
                            } else {
                                MaterialTheme.colorScheme.surfaceVariant
                            }
                        ) {
                            Column(modifier = Modifier.padding(10.dp)) {
                                Text(
                                    text = "${doc.fullName} • [${doc.doctorId}]",
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = FontWeight.SemiBold
                                )
                                Text(
                                    text = "${doc.specialty} • ${doc.facilityName}",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = {},
            dismissButton = {
                TextButton(onClick = { showDoctorPortal = false }) {
                    Text("Close")
                }
            }
        )
    }

    Surface(
        modifier = Modifier.fillMaxSize(),
        color = MaterialTheme.colorScheme.background
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            SyncStatusTopBar(
                title = state.facilityName,
                roleBadge = "CAREGIVER",
                pendingOutboxCount = state.pendingOutboxCount,
                lastSyncLabel = if (state.pendingOutboxCount == 0) "Synced" else "Queued",
                isSyncing = state.isSyncing,
                onSyncNowClick = viewModel::triggerManualSync,
                doctorChipLabel = state.selectedDoctorId,
                onDoctorChipClick = { showDoctorPortal = true },
                triageTier = state.liveEvaluation.tier,
                news2Score = state.liveEvaluation.score.totalScore
            )

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .navigationBarsPadding()
                    .verticalScroll(rememberScrollState())
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                // 1. Live NEWS2 Triage Verdict Banner
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(14.dp),
                    color = tierContainer
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "NEWS2 Assessment",
                                style = MaterialTheme.typography.titleMedium,
                                color = onTierContainer
                            )
                            TriageTierBadge(
                                tier = state.liveEvaluation.tier,
                                news2Score = state.liveEvaluation.score.totalScore
                            )
                        }

                        if (state.liveEvaluation.redFlagReasons.isNotEmpty()) {
                            state.liveEvaluation.redFlagReasons.forEach { reason ->
                                Text(
                                    text = "• $reason",
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    color = onTierContainer
                                )
                            }
                        } else {
                            Text(
                                text = when (state.liveEvaluation.tier) {
                                    TriageTier.GREEN -> "Low clinical risk — routine community follow-up."
                                    TriageTier.YELLOW -> "Medium clinical risk — urgent clinician review advised."
                                    TriageTier.RED -> "High clinical risk — immediate doctor referral required."
                                },
                                style = MaterialTheme.typography.bodyMedium,
                                color = onTierContainer
                            )
                        }
                    }
                }

                // 2. Patient Identifier / Walk-In Lookup
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.surface,
                    tonalElevation = 0.dp
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = "Patient Identification",
                                    style = MaterialTheme.typography.titleMedium
                                )
                                Text(
                                    text = state.patientName,
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.primary,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                            OutlinedButton(
                                onClick = viewModel::togglePatientRegistration,
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)
                            ) {
                                Text(
                                    text = if (state.isRegisteringPatient) "Close" else "+ Register Walk-In",
                                    maxLines = 1,
                                    softWrap = false
                                )
                            }
                        }

                        if (state.isRegisteringPatient) {
                            OutlinedTextField(
                                value = state.regFullName,
                                onValueChange = viewModel::onRegFullNameChanged,
                                modifier = Modifier.fillMaxWidth(),
                                label = { Text("Patient Full Name *") },
                                singleLine = true
                            )
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                OutlinedTextField(
                                    value = state.regAgeSex,
                                    onValueChange = viewModel::onRegAgeSexChanged,
                                    modifier = Modifier.weight(1f),
                                    label = { Text("Age / Sex (e.g. 42F)") },
                                    singleLine = true
                                )
                                OutlinedTextField(
                                    value = state.regVillagePhone,
                                    onValueChange = viewModel::onRegVillagePhoneChanged,
                                    modifier = Modifier.weight(1f),
                                    label = { Text("Village / Phone") },
                                    singleLine = true
                                )
                            }
                            if (state.quarantinedCount > 0) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        OutlinedButton(
                            onClick = viewModel::retryQuarantinedSync,
                            modifier = Modifier.weight(1f),
                            enabled = !state.isSyncing
                        ) {
                            Text(
                                text = "Retry Quarantined (${state.quarantinedCount})",
                                maxLines = 1,
                                softWrap = false
                            )
                        }
                        OutlinedButton(
                            onClick = viewModel::clearQuarantinedRecords,
                            enabled = !state.isSyncing
                        ) {
                            Text("Clear", maxLines = 1, softWrap = false)
                        }
                    }
                }

                Button(
                                onClick = viewModel::saveWalkInPatient,
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Text("Save & Bind Patient", maxLines = 1, softWrap = false)
                            }
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            OutlinedTextField(
                                value = state.boundCardUid,
                                onValueChange = viewModel::onCardUidChanged,
                                modifier = Modifier.weight(1f),
                                label = { Text("Patient ID or Phone (Optional)") },
                                singleLine = true
                            )
                            OutlinedButton(
                                onClick = viewModel::lookupPatientByCardUid,
                                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp)
                            ) {
                                Text("Lookup", maxLines = 1, softWrap = false)
                            }
                        }
                    }
                }

                // 2b. Compact Assigned Doctor Routing Selector
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f)
                ) {
                    val activeDoc = state.availableDoctors.find { it.doctorId == state.selectedDoctorId }
                    val activeDocLabel = "${activeDoc?.doctorId ?: state.selectedDoctorId} • ${activeDoc?.fullName ?: "Shared Pool"}"
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Box(modifier = Modifier.weight(1f)) {
                                Surface(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable { showDoctorDropdown = true },
                                    shape = RoundedCornerShape(10.dp),
                                    color = MaterialTheme.colorScheme.surface
                                ) {
                                    Column(
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                        verticalArrangement = Arrangement.spacedBy(2.dp)
                                    ) {
                                        Text(
                                            text = "Assigned Doctor Routing",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                        Text(
                                            text = activeDocLabel,
                                            style = MaterialTheme.typography.bodyMedium,
                                            fontWeight = FontWeight.SemiBold,
                                            color = MaterialTheme.colorScheme.primary,
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                }
                                DropdownMenu(
                                    expanded = showDoctorDropdown,
                                    onDismissRequest = { showDoctorDropdown = false }
                                ) {
                                    state.availableDoctors.forEach { doc ->
                                        DropdownMenuItem(
                                            text = {
                                                Column {
                                                    Text(
                                                        text = "${doc.doctorId} • ${doc.fullName}",
                                                        fontWeight = FontWeight.SemiBold
                                                    )
                                                    Text(
                                                        text = "${doc.specialty} • ${doc.facilityName}",
                                                        style = MaterialTheme.typography.labelSmall,
                                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                                    )
                                                }
                                            },
                                            onClick = {
                                                viewModel.selectTargetDoctor(doc.doctorId)
                                                showDoctorDropdown = false
                                            }
                                        )
                                    }
                                }
                            }
                            OutlinedButton(
                                onClick = { showCustomDoctorInput = !showCustomDoctorInput },
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp)
                            ) {
                                Text(
                                    text = if (showCustomDoctorInput) "Hide ID" else "Custom ID",
                                    maxLines = 1,
                                    softWrap = false
                                )
                            }
                        }

                        if (showCustomDoctorInput) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                OutlinedTextField(
                                    value = state.doctorIdLookupInput,
                                    onValueChange = viewModel::onDoctorIdLookupChanged,
                                    modifier = Modifier.weight(1f),
                                    label = { Text("Enter Doctor ID (e.g. DOC-101)") },
                                    singleLine = true
                                )
                                if (state.quarantinedCount > 0) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        OutlinedButton(
                            onClick = viewModel::retryQuarantinedSync,
                            modifier = Modifier.weight(1f),
                            enabled = !state.isSyncing
                        ) {
                            Text(
                                text = "Retry Quarantined (${state.quarantinedCount})",
                                maxLines = 1,
                                softWrap = false
                            )
                        }
                        OutlinedButton(
                            onClick = viewModel::clearQuarantinedRecords,
                            enabled = !state.isSyncing
                        ) {
                            Text("Clear", maxLines = 1, softWrap = false)
                        }
                    }
                }

                Button(
                                    onClick = {
                                        viewModel.switchDoctorById()
                                        showCustomDoctorInput = false
                                    },
                                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp),
                                    shape = RoundedCornerShape(10.dp)
                                ) {
                                    Text("Apply", maxLines = 1, softWrap = false)
                                }
                            }
                        }
                    }
                }

                // 3. Sensor Telemetry & Vitals Grid
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.surface,
                    tonalElevation = 0.dp
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "Sensor Telemetry",
                                style = MaterialTheme.typography.titleMedium
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                if (state.esp32State == BleLinkState.DISCONNECTED && state.esp32MacInput.isNotBlank()) {
                                    OutlinedButton(
                                        onClick = viewModel::reconnectEsp32,
                                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp)
                                    ) {
                                        Text(
                                            text = "Reconnect",
                                            style = MaterialTheme.typography.labelSmall,
                                            maxLines = 1,
                                            softWrap = false
                                        )
                                    }
                                }
                                if (state.esp32State != BleLinkState.DISCONNECTED || state.bpCuffState != BleLinkState.DISCONNECTED) {
                                    OutlinedButton(
                                        onClick = viewModel::disconnectPeripherals,
                                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp)
                                    ) {
                                        Text(
                                            text = "Disconnect",
                                            style = MaterialTheme.typography.labelSmall,
                                            maxLines = 1,
                                            softWrap = false
                                        )
                                    }
                                }
                                OutlinedButton(
                                    onClick = { showBleDialog = true },
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                                ) {
                                    Text(
                                        text = "Pair BLE",
                                        style = MaterialTheme.typography.labelSmall,
                                        maxLines = 1,
                                        softWrap = false
                                    )
                                }
                            }
                        }

                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(8.dp),
                            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f)
                        ) {
                            Column(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalArrangement = Arrangement.spacedBy(2.dp)
                            ) {
                                Text(
                                    text = "ESP32: ${state.esp32State.name}" +
                                        (state.esp32DeviceLabel?.let { " ($it)" } ?: "") +
                                        "  •  BP Cuff: ${state.bpCuffState.name}" +
                                        (state.bpCuffDeviceLabel?.let { " ($it)" } ?: ""),
                                    style = MaterialTheme.typography.labelSmall,
                                    fontWeight = FontWeight.SemiBold
                                )
                                Text(
                                    text = "BP Source: ${state.vitals.bpSource}" +
                                        (state.bleStatusDetail?.let { " • $it" } ?: ""),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            VitalMetricCard(
                                label = "SpO₂",
                                value = "${state.vitals.spo2Pct}",
                                unit = "%",
                                accentColor = if (state.vitals.spo2Pct <= 91) tierSolid else MaterialTheme.colorScheme.primary,
                                modifier = Modifier.weight(1f)
                            )
                            VitalMetricCard(
                                label = "Heart Rate",
                                value = "${state.vitals.heartRateBpm}",
                                unit = "bpm",
                                modifier = Modifier.weight(1f)
                            )
                        }

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            VitalMetricCard(
                                label = "Blood Pressure",
                                value = "${state.vitals.systolicBpMmHg}/${state.vitals.diastolicBpMmHg}",
                                unit = "mmHg",
                                modifier = Modifier.weight(1f)
                            )
                            VitalMetricCard(
                                label = "Body Temp",
                                value = "${state.vitals.bodyTempC}",
                                unit = "°C",
                                modifier = Modifier.weight(1f)
                            )
                        }

                        // Blood Glucose (Accu-Chek 0x1808 / Manual Entry)
                        val glucMg = state.glucoseMgDl
                        val glucMmol = glucMg?.let { String.format(java.util.Locale.US, "%.1f", it / 18.018) }
                        var glucoseText by remember { mutableStateOf(glucMg?.toString() ?: "") }
                        val parsedInput = glucoseText.toIntOrNull()
                        val isGlucoseOutOfRange = glucoseText.isNotEmpty() && (parsedInput == null || parsedInput !in 20..900)
                        val focusManager = androidx.compose.ui.platform.LocalFocusManager.current
                        androidx.compose.runtime.LaunchedEffect(glucMg) {
                            if (glucMg != null && glucMg.toString() != glucoseText) {
                                glucoseText = glucMg.toString()
                            }
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            VitalMetricCard(
                                label = "Blood Glucose",
                                value = glucMg?.toString() ?: "--",
                                unit = if (glucMmol != null) "mg/dL · $glucMmol mmol" else "mg/dL",
                                modifier = Modifier.weight(1f)
                            )
                            OutlinedTextField(
                                value = glucoseText,
                                onValueChange = { raw ->
                                    val trimmed = raw.filter { it.isDigit() }.take(3)
                                    glucoseText = trimmed
                                    viewModel.updateGlucoseMgDl(trimmed.toIntOrNull())
                                },
                                modifier = Modifier.weight(0.9f),
                                label = { Text("Glucose (mg/dL)") },
                                isError = isGlucoseOutOfRange,
                                supportingText = if (isGlucoseOutOfRange) {
                                    { Text("20–900 mg/dL") }
                                } else null,
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(
                                    keyboardType = KeyboardType.Number,
                                    imeAction = androidx.compose.ui.text.input.ImeAction.Done
                                ),
                                keyboardActions = androidx.compose.foundation.text.KeyboardActions(
                                    onDone = { focusManager.clearFocus() }
                                )
                            )
                        }

                        // Live Chest ECG Trace (AD8232 0xFFE9 + 0xFFEC)
                        ChestEcgWaveformCard(
                            samples = state.ecgSamples,
                            ecgHrBpm = state.ecgStatus?.ecgHrBpm ?: state.vitals.heartRateBpm,
                            leadsOff = state.ecgStatus?.leadsOff ?: true
                        )

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            FilterChip(
                                selected = showSimulatorControls,
                                onClick = { showSimulatorControls = !showSimulatorControls },
                                label = { Text("Simulate Vitals", maxLines = 1, softWrap = false) }
                            )
                        }

                        if (showSimulatorControls) {
                            // 2x2 Grid for Vital Adjustments (collapsed by default)
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                OutlinedButton(
                                    onClick = { viewModel.updateSpo2(-2) },
                                    modifier = Modifier.weight(1f),
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp)
                                ) { Text("SpO₂ -2%", maxLines = 1, softWrap = false) }
                                OutlinedButton(
                                    onClick = { viewModel.updateSpo2(+2) },
                                    modifier = Modifier.weight(1f),
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp)
                                ) { Text("SpO₂ +2%", maxLines = 1, softWrap = false) }
                            }

                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                OutlinedButton(
                                    onClick = { viewModel.updateSystolicBp(-10) },
                                    modifier = Modifier.weight(1f),
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp)
                                ) { Text("SBP -10", maxLines = 1, softWrap = false) }
                                OutlinedButton(
                                    onClick = { viewModel.updateSystolicBp(+10) },
                                    modifier = Modifier.weight(1f),
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp)
                                ) { Text("SBP +10", maxLines = 1, softWrap = false) }
                            }

                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                OutlinedButton(
                                    onClick = { viewModel.applyClinicalPreset(criticalRed = false) },
                                    modifier = Modifier.weight(1f),
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp)
                                ) { Text("Preset: Normal", maxLines = 1, softWrap = false) }
                                OutlinedButton(
                                    onClick = { viewModel.applyClinicalPreset(criticalRed = true) },
                                    modifier = Modifier.weight(1f),
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp)
                                ) { Text("Preset: Critical RED", maxLines = 1, softWrap = false) }
                            }
                        }
                    }
                }

                // 4. Manual NEWS2 Clinical Observations (RR, O2, ACVPU)
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.surface,
                    tonalElevation = 0.dp
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Text(
                            text = "Clinical Observations (NEWS2)",
                            style = MaterialTheme.typography.titleMedium
                        )

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column {
                                Text(
                                    text = "Respiratory Rate",
                                    style = MaterialTheme.typography.bodyLarge,
                                    fontWeight = FontWeight.SemiBold
                                )
                                Text(
                                    text = "${state.news2Inputs.respiratoryRateBpm} breaths/min",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(onClick = { viewModel.updateRespiratoryRate(-2) }) {
                                    Text("-2", maxLines = 1, softWrap = false)
                                }
                                OutlinedButton(onClick = { viewModel.updateRespiratoryRate(+2) }) {
                                    Text("+2", maxLines = 1, softWrap = false)
                                }
                            }
                        }

                        HorizontalDivider()

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column {
                                Text(
                                    text = "Supplemental Oxygen",
                                    style = MaterialTheme.typography.bodyLarge,
                                    fontWeight = FontWeight.SemiBold
                                )
                                Text(
                                    text = if (state.news2Inputs.supplementalOxygen) "On O₂ (+2 NEWS2)" else "Room Air (0)",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            Switch(
                                checked = state.news2Inputs.supplementalOxygen,
                                onCheckedChange = viewModel::toggleSupplementalOxygen
                            )
                        }

                        HorizontalDivider()

                        Text(
                            text = "Consciousness (ACVPU Scale)",
                            style = MaterialTheme.typography.bodyLarge,
                            fontWeight = FontWeight.SemiBold
                        )
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            listOf("A", "C", "V", "P", "U").forEach { code ->
                                FilterChip(
                                    selected = state.news2Inputs.consciousnessAcvpu == code,
                                    onClick = { viewModel.setAcvpu(code) },
                                    label = { Text(code, maxLines = 1, softWrap = false) }
                                )
                            }
                        }
                    }
                }

                // 5. Commit & EC P-256 Sign Action
                state.statusBanner?.let { banner ->
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(10.dp),
                        color = MaterialTheme.colorScheme.primaryContainer
                    ) {
                        Text(
                            text = banner,
                            modifier = Modifier.padding(12.dp),
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onPrimaryContainer
                        )
                    }
                }

                if (state.quarantinedCount > 0) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        OutlinedButton(
                            onClick = viewModel::retryQuarantinedSync,
                            modifier = Modifier.weight(1f),
                            enabled = !state.isSyncing
                        ) {
                            Text(
                                text = "Retry Quarantined (${state.quarantinedCount})",
                                maxLines = 1,
                                softWrap = false
                            )
                        }
                        OutlinedButton(
                            onClick = viewModel::clearQuarantinedRecords,
                            enabled = !state.isSyncing
                        ) {
                            Text("Clear", maxLines = 1, softWrap = false)
                        }
                    }
                }

                Button(
                    onClick = viewModel::recordAndEnqueueEncounter,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(54.dp),
                    enabled = !state.isSubmitting,
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (state.liveEvaluation.tier == TriageTier.RED) tierSolid else MaterialTheme.colorScheme.primary
                    )
                ) {
                    Text(
                        text = if (state.isSubmitting) "Signing & Saving..." else "Sign (EC P-256) & Save to Outbox",
                        style = MaterialTheme.typography.titleMedium,
                        maxLines = 1,
                        softWrap = false
                    )
                }

                OutlinedButton(
                    onClick = viewModel::fetchEsp32SignedRecord,
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !state.isFetchingEsp32 && (state.esp32State == BleLinkState.READY || state.esp32MacInput.isNotBlank())
                ) {
                    Text(
                        text = when {
                            state.isFetchingEsp32 -> "Fetching ESP32 signed record..."
                            state.esp32State == BleLinkState.READY -> "Fetch Signed Record from ESP32 (0xFFE7)"
                            else -> "Reconnect & Fetch ESP32 Record (0xFFE7)"
                        },
                        maxLines = 1,
                        softWrap = false
                    )
                }

                Spacer(modifier = Modifier.height(16.dp))
            }
        }
    }
}

@Composable
private fun ChestEcgWaveformCard(
    samples: List<Int>,
    ecgHrBpm: Int,
    leadsOff: Boolean
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(10.dp),
        color = Color(0xFF0C1814)
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text(
                        text = "Chest ECG Trace (AD8232)",
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.Bold,
                        color = Color(0xFFD6F5E3)
                    )
                    Text(
                        text = if (leadsOff) "Leads Off — Attach Chest Pads (Sim PQRST)" else "Live Lead-I Signal • HR $ecgHrBpm bpm",
                        style = MaterialTheme.typography.labelSmall,
                        color = if (leadsOff) Color(0xFFFBBF24) else Color(0xFF4ADE80)
                    )
                }
                Surface(
                    shape = RoundedCornerShape(6.dp),
                    color = if (leadsOff) Color(0xFF422006) else Color(0xFF052E16)
                ) {
                    Text(
                        text = if (leadsOff) "LEADS OFF" else "HR $ecgHrBpm",
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.Bold,
                        color = if (leadsOff) Color(0xFFFCD34D) else Color(0xFF4ADE80),
                        maxLines = 1,
                        softWrap = false
                    )
                }
            }

            Canvas(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(110.dp)
                    .background(Color(0xFF07110D), RoundedCornerShape(6.dp))
            ) {
                val w = size.width
                val h = size.height
                val gridColor = Color(0xFF143326)
                val cols = 12
                val rows = 4
                for (c in 1 until cols) {
                    val x = w * c / cols
                    drawLine(gridColor, Offset(x, 0f), Offset(x, h), strokeWidth = 1f)
                }
                for (r in 1 until rows) {
                    val y = h * r / rows
                    drawLine(gridColor, Offset(0f, y), Offset(w, y), strokeWidth = 1f)
                }

                if (samples.size >= 2) {
                    val minVal = samples.minOrNull()?.toFloat() ?: -50f
                    val maxVal = samples.maxOrNull()?.toFloat() ?: 100f
                    val span = (maxVal - minVal).coerceAtLeast(40f)
                    val padY = h * 0.14f
                    val usableH = (h - padY * 2f).coerceAtLeast(10f)
                    val path = Path()
                    samples.forEachIndexed { idx, v ->
                        val x = if (samples.size == 1) 0f else w * idx / (samples.size - 1).toFloat()
                        val norm = (v.toFloat() - minVal) / span
                        val y = (h - padY) - (norm * usableH)
                        if (idx == 0) path.moveTo(x, y) else path.lineTo(x, y)
                    }
                    drawPath(
                        path = path,
                        color = Color(0xFF22C55E),
                        style = Stroke(width = 3f, cap = StrokeCap.Round, join = StrokeJoin.Round)
                    )
                } else {
                    drawLine(
                        color = Color(0xFF166534),
                        start = Offset(0f, h / 2f),
                        end = Offset(w, h / 2f),
                        strokeWidth = 2f
                    )
                }
            }
        }
    }
}
