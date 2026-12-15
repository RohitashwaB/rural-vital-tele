package org.ruralvitals.mobile.ui.chw

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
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
    var pairedSensorLabel by remember { mutableStateOf<String?>(null) }
    val triageColors = LocalTriageColors.current
    val (tierSolid, tierContainer, onTierContainer) = triageColors.colorsFor(state.liveEvaluation.tier)

    if (showBleDialog) {
        BleScannerDialog(
            onDismiss = { showBleDialog = false },
            onSelectSensor = { name, mac ->
                pairedSensorLabel = "$name ($mac)"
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
                onDoctorChipClick = { showDoctorPortal = true }
            )

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .navigationBarsPadding()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)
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
                        modifier = Modifier.padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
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

                // 2b. 1-Nurse-to-Many-Doctors Routing & Doctor ID Switcher
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f)
                ) {
                    val activeDoc = state.availableDoctors.find { it.doctorId == state.selectedDoctorId }
                    Column(
                        modifier = Modifier.padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = "Assigned Doctor Routing",
                                    style = MaterialTheme.typography.titleMedium
                                )
                                Text(
                                    text = "${activeDoc?.fullName ?: "Shared Pool"} • ID: ${activeDoc?.doctorId ?: "POOL-ALL"}",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.primary,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                            OutlinedButton(
                                onClick = viewModel::toggleDoctorDirectory,
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)
                            ) {
                                Text(
                                    text = if (state.showDoctorDirectory) "Hide Roster" else "Check Doctors (${state.availableDoctors.size})",
                                    maxLines = 1,
                                    softWrap = false
                                )
                            }
                        }

                        // Switch Doctor directly by Doctor ID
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
                            Button(
                                onClick = viewModel::switchDoctorById,
                                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Text("Switch ID", maxLines = 1, softWrap = false)
                            }
                        }

                        // Quick Horizontal Doctor Chips
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            state.availableDoctors.forEach { doc ->
                                FilterChip(
                                    selected = state.selectedDoctorId == doc.doctorId,
                                    onClick = { viewModel.selectTargetDoctor(doc.doctorId) },
                                    label = {
                                        Text(
                                            text = "[${doc.doctorId}] ${doc.fullName}",
                                            maxLines = 1,
                                            softWrap = false
                                        )
                                    }
                                )
                            }
                        }

                        // Expandable Full Doctor Roster Directory
                        if (state.showDoctorDirectory) {
                            HorizontalDivider()
                            state.availableDoctors.forEach { doc ->
                                Surface(
                                    modifier = Modifier.fillMaxWidth(),
                                    shape = RoundedCornerShape(8.dp),
                                    color = if (state.selectedDoctorId == doc.doctorId) {
                                        MaterialTheme.colorScheme.primaryContainer
                                    } else {
                                        MaterialTheme.colorScheme.background
                                    }
                                ) {
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(10.dp),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(
                                                text = "${doc.fullName} (${doc.doctorId})",
                                                style = MaterialTheme.typography.bodyMedium,
                                                fontWeight = FontWeight.SemiBold
                                            )
                                            Text(
                                                text = "${doc.specialty} • ${doc.facilityName}",
                                                style = MaterialTheme.typography.labelSmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant
                                            )
                                        }
                                        OutlinedButton(
                                            onClick = { viewModel.selectTargetDoctor(doc.doctorId) },
                                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                                        ) {
                                            Text(
                                                text = if (state.selectedDoctorId == doc.doctorId) "Selected" else "Select",
                                                maxLines = 1,
                                                softWrap = false
                                            )
                                        }
                                    }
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
                        modifier = Modifier.padding(14.dp),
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
                            OutlinedButton(
                                onClick = { showBleDialog = true },
                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                            ) {
                                Text(
                                    text = pairedSensorLabel ?: "Pair BLE (${state.esp32State.name})",
                                    style = MaterialTheme.typography.labelSmall,
                                    maxLines = 1,
                                    softWrap = false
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

                        // 2x2 Grid for Vital Adjustments (prevents text wrapping on narrow screens)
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

                // 4. Manual NEWS2 Clinical Observations (RR, O2, ACVPU)
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.surface,
                    tonalElevation = 0.dp
                ) {
                    Column(
                        modifier = Modifier.padding(14.dp),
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
                    enabled = !state.isFetchingEsp32 && state.esp32State == org.ruralvitals.mobile.data.hardware.BleLinkState.READY
                ) {
                    Text(
                        text = if (state.isFetchingEsp32) "Fetching ESP32 signed record..." else "Fetch Signed Record from ESP32 (0xFFE7)",
                        maxLines = 1,
                        softWrap = false
                    )
                }

                Spacer(modifier = Modifier.height(16.dp))
            }
        }
    }
}
