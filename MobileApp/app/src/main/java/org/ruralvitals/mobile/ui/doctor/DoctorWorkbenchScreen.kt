package org.ruralvitals.mobile.ui.doctor

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.ruralvitals.mobile.data.local.NearbyHealthcareProvider
import org.ruralvitals.mobile.data.remote.FacilityView
import org.ruralvitals.mobile.domain.model.ReferralItem
import org.ruralvitals.mobile.domain.model.TriageTier
import org.ruralvitals.mobile.ui.components.SyncStatusTopBar
import org.ruralvitals.mobile.ui.components.TriageTierBadge
import org.ruralvitals.mobile.ui.components.VitalMetricCard
import org.ruralvitals.mobile.ui.components.rememberDoctorStethoscopeIcon

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun DoctorWorkbenchScreen(
    viewModel: DoctorWorkbenchViewModel,
    onLogout: () -> Unit = {}
) {
    val state by viewModel.uiState.collectAsState()
    var showDoctorSwitchDialog by remember { mutableStateOf(false) }

    if (showDoctorSwitchDialog) {
        val doctorIcon = rememberDoctorStethoscopeIcon()
        AlertDialog(
            onDismissRequest = { showDoctorSwitchDialog = false },
            containerColor = MaterialTheme.colorScheme.background,
            icon = {
                Icon(
                    imageVector = doctorIcon,
                    contentDescription = "Switch Active Physician",
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(28.dp)
                )
            },
            title = {
                Text(
                    text = "Switch Active Physician",
                    style = MaterialTheme.typography.titleLarge
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(10.dp),
                        color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.6f)
                    ) {
                        Column(modifier = Modifier.padding(10.dp)) {
                            Text(
                                text = "Currently Signed In As",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onPrimaryContainer
                            )
                            Text(
                                text = "${state.doctorName} [${state.activeDoctorId}] • ${state.doctorSpecialty}",
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.onPrimaryContainer
                            )
                        }
                    }

                    OutlinedTextField(
                        value = state.doctorIdSwitchInput,
                        onValueChange = viewModel::onDoctorIdSwitchInputChanged,
                        modifier = Modifier.fillMaxWidth(),
                        label = { Text("Enter Doctor ID (e.g. DOC-102)") },
                        singleLine = true
                    )

                    Button(
                        onClick = {
                            if (state.doctorIdSwitchInput.isNotBlank()) {
                                viewModel.switchActiveDoctorById()
                                showDoctorSwitchDialog = false
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Text("Switch Doctor by ID", maxLines = 1, softWrap = false)
                    }

                    HorizontalDivider()

                    Text(
                        text = "Hospital Physicians Directory",
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.SemiBold
                    )

                    state.availableDoctors.forEach { doc ->
                        val isCurrent = doc.doctorId.equals(state.activeDoctorId, ignoreCase = true)
                        Surface(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    viewModel.selectActiveDoctor(doc)
                                    showDoctorSwitchDialog = false
                                },
                            shape = RoundedCornerShape(8.dp),
                            color = if (isCurrent) {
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
                TextButton(onClick = { showDoctorSwitchDialog = false }) {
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
                title = state.doctorName,
                roleBadge = state.bmdcRegNo?.let { "DOCTOR • $it" } ?: "DOCTOR",
                pendingOutboxCount = state.pendingOutboxCount,
                lastSyncLabel = if (state.isLoading) "Refreshing..." else "Synced",
                isSyncing = state.isSyncing,
                onSyncNowClick = viewModel::triggerManualSync,
                doctorChipLabel = "${state.activeDoctorId} • Switch",
                onDoctorChipClick = { showDoctorSwitchDialog = true },
                onLogoutClick = { viewModel.logout(onLogout) }
            )

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .navigationBarsPadding()
                    .verticalScroll(rememberScrollState())
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = "Prioritized Referral Queue",
                        style = MaterialTheme.typography.titleLarge,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        OutlinedButton(
                            onClick = { showDoctorSwitchDialog = true },
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)
                        ) {
                            Text("Switch Doctor", maxLines = 1, softWrap = false)
                        }
                        OutlinedButton(
                            onClick = viewModel::refreshReferrals,
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)
                        ) {
                            Text("Refresh", maxLines = 1, softWrap = false)
                        }
                    }
                }

                // Multi-Nurse Shared Pool vs Direct Assignment Toggle
                FlowRow(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    FilterChip(
                        selected = !state.onlyAssignedToMe,
                        onClick = { viewModel.setOnlyAssignedToMe(false) },
                        label = { Text("Shared Pool (${state.referrals.size})", maxLines = 1, softWrap = false) }
                    )
                    FilterChip(
                        selected = state.onlyAssignedToMe,
                        onClick = { viewModel.setOnlyAssignedToMe(true) },
                        label = { Text("Assigned: ${state.activeDoctorId} (${state.directAssignedCount})", maxLines = 1, softWrap = false) }
                    )
                }

                // Acuity Filter Chips (counts computed from active pool before tier filtering)
                FlowRow(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    FilterChip(
                        selected = state.selectedTierFilter == null,
                        onClick = { viewModel.selectTierFilter(null) },
                        label = { Text("ALL (${state.poolReferrals.size})", maxLines = 1, softWrap = false) }
                    )
                    TriageTier.entries.forEach { tier ->
                        val count = state.poolReferrals.count { (it.effectiveTier ?: it.initialTier) == tier }
                        FilterChip(
                            selected = state.selectedTierFilter == tier,
                            onClick = { viewModel.selectTierFilter(tier) },
                            label = { Text("${tier.name} ($count)", maxLines = 1, softWrap = false) }
                        )
                    }
                }

                // Referral Queue Cards
                if (state.filteredReferrals.isEmpty()) {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        color = MaterialTheme.colorScheme.surfaceVariant
                    ) {
                        Column(
                            modifier = Modifier.padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Text(
                                text = if (state.onlyAssignedToMe) {
                                    "No patients directly assigned to ${state.doctorName} [${state.activeDoctorId}]."
                                } else {
                                    "No referrals match the active filter."
                                },
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            if (state.onlyAssignedToMe && state.referrals.isNotEmpty()) {
                                OutlinedButton(onClick = { viewModel.setOnlyAssignedToMe(false) }) {
                                    Text("View All Shared Pool (${state.referrals.size})")
                                }
                            }
                        }
                    }
                } else {
                    state.filteredReferrals.forEach { item ->
                        val route = state.routingByEncounter[item.encounterId]
                        val assignedText = route?.let { "${it.routedDoctorName} [${it.routedDoctorId}]" } ?: "Shared Doctor Pool"
                        ReferralQueueCard(
                            item = item,
                            assignedDoctorLabel = assignedText,
                            isSelected = state.selectedReferral?.encounterId == item.encounterId,
                            onClick = { viewModel.selectReferral(item) }
                        )
                    }
                }

                // Selected Referral Telemetry & Clinical Orders Drawer
                state.selectedReferral?.let { selected ->
                    HorizontalDivider()
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(14.dp),
                        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f)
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
                                    text = "Clinical Disposition & E-Rx",
                                    style = MaterialTheme.typography.titleMedium,
                                    modifier = Modifier.weight(1f)
                                )
                                TriageTierBadge(
                                    tier = selected.effectiveTier ?: selected.initialTier ?: TriageTier.GREEN,
                                    news2Score = selected.news2TotalScore
                                )
                            }

                            Text(
                                text = "${selected.patientFullName ?: "Patient"} • Encounter ${selected.encounterId.take(8)}",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )

                            state.selectedTelemetry?.let { vitals ->
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                                ) {
                                    VitalMetricCard(
                                        label = "SpO₂",
                                        value = "${vitals.spo2Pct}",
                                        unit = "%",
                                        modifier = Modifier.weight(1f)
                                    )
                                    VitalMetricCard(
                                        label = "Heart Rate",
                                        value = "${vitals.heartRateBpm}",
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
                                        value = "${vitals.systolicBpMmHg}/${vitals.diastolicBpMmHg}",
                                        unit = "mmHg",
                                        modifier = Modifier.weight(1f)
                                    )
                                    VitalMetricCard(
                                        label = "Temp",
                                        value = "${vitals.bodyTempC}",
                                        unit = "°C",
                                        modifier = Modifier.weight(1f)
                                    )
                                }
                                Text(
                                    text = "RR: ${vitals.respiratoryRateBpm} bpm • O₂: ${if (vitals.supplementalOxygen) "Supplemental" else "Room Air"} • ACVPU: ${vitals.consciousnessAcvpu}",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }

                            HorizontalDivider()

                            Text(
                                text = "Write E-Prescription (Publishes to Patient Portal)",
                                style = MaterialTheme.typography.labelLarge,
                                fontWeight = FontWeight.SemiBold
                            )

                            // 1-Tap Medication Presets
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .horizontalScroll(rememberScrollState()),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                OutlinedButton(
                                    onClick = { viewModel.applyQuickRxPreset("Amoxicillin 500mg", "1 cap PO TID x 5 days") },
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp)
                                ) { Text("+ Amoxicillin 500mg", maxLines = 1, softWrap = false) }
                                OutlinedButton(
                                    onClick = { viewModel.applyQuickRxPreset("Paracetamol 500mg", "1-2 tabs PO q6h PRN fever") },
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp)
                                ) { Text("+ Paracetamol 500mg", maxLines = 1, softWrap = false) }
                                OutlinedButton(
                                    onClick = { viewModel.applyQuickRxPreset("ORS + Zinc 20mg", "1 packet after each loose stool") },
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp)
                                ) { Text("+ ORS & Zinc", maxLines = 1, softWrap = false) }
                            }

                            OutlinedTextField(
                                value = state.prescriptionDrugInput,
                                onValueChange = viewModel::onPrescriptionDrugChanged,
                                modifier = Modifier.fillMaxWidth(),
                                label = { Text("Medication & Strength (e.g., Amoxicillin 500mg)") },
                                singleLine = true
                            )

                            state.drugInputError?.let { error ->
                                Text(
                                    text = error,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.error
                                )
                            }

                            OutlinedTextField(
                                value = state.prescriptionDosageInput,
                                onValueChange = viewModel::onPrescriptionDosageChanged,
                                modifier = Modifier.fillMaxWidth(),
                                label = { Text("Sig / Frequency (e.g., 1 tab PO TID x 5 days)") },
                                singleLine = true
                            )

                            state.dosageInputError?.let { error ->
                                Text(
                                    text = error,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.error
                                )
                            }

                            // Receiving Hospital / Upazila Complex picker backed by real facilities
                            Text(
                                text = "Receiving Hospital / Upazila Complex (optional)",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            if (state.availableFacilities.isNotEmpty()) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .horizontalScroll(rememberScrollState()),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    state.availableFacilities.forEach { facility ->
                                        val isSelected = state.selectedFacility?.facility_id == facility.facility_id
                                        Button(
                                            onClick = { viewModel.onFacilitySelected(facility) },
                                            enabled = !state.isSubmittingAction,
                                            shape = RoundedCornerShape(8.dp),
                                            colors = androidx.compose.material3.ButtonDefaults.buttonColors(
                                                containerColor = if (isSelected) {
                                                    MaterialTheme.colorScheme.primary
                                                } else {
                                                    MaterialTheme.colorScheme.surfaceVariant
                                                }
                                            )
                                        ) {
                                            Text(
                                                text = "${facility.name} (${facility.tier_level ?: "N/A"})",
                                                maxLines = 1,
                                                softWrap = false
                                            )
                                        }
                                    }
                                    Button(
                                        onClick = { viewModel.onFacilitySelected(null) },
                                        enabled = !state.isSubmittingAction,
                                        shape = RoundedCornerShape(8.dp),
                                        colors = androidx.compose.material3.ButtonDefaults.buttonColors(
                                            containerColor = if (state.selectedFacility == null) {
                                                MaterialTheme.colorScheme.primary
                                            } else {
                                                MaterialTheme.colorScheme.surfaceVariant
                                            }
                                        )
                                    ) {
                                        Text("Auto Escalate", maxLines = 1, softWrap = false)
                                    }
                                }
                            } else {
                                Text(
                                    text = "No facilities available — check backend connection.",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            state.facilityInputError?.let { error ->
                                Text(
                                    text = error,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.error
                                )
                            }

                            OutlinedTextField(
                                value = state.clinicalNoteInput,
                                onValueChange = viewModel::onClinicalNoteChanged,
                                modifier = Modifier.fillMaxWidth(),
                                label = { Text("Clinical Orders, Diagnosis & Instructions") },
                                minLines = 2
                            )

                            state.statusBanner?.let { banner ->
                                Surface(
                                    modifier = Modifier.fillMaxWidth(),
                                    shape = RoundedCornerShape(8.dp),
                                    color = MaterialTheme.colorScheme.primaryContainer
                                ) {
                                    Text(
                                        text = banner,
                                        modifier = Modifier.padding(10.dp),
                                        style = MaterialTheme.typography.bodyMedium,
                                        fontWeight = FontWeight.SemiBold,
                                        color = MaterialTheme.colorScheme.onPrimaryContainer
                                    )
                                }
                            }

                            Button(
                                onClick = viewModel::escalateOrIssueReferral,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(50.dp),
                                enabled = !state.isSubmittingAction,
                                shape = RoundedCornerShape(12.dp)
                            ) {
                                Text(
                                    text = if (state.isSubmittingAction) "Publishing..." else "Authorize Referral & E-Prescription",
                                    style = MaterialTheme.typography.titleMedium,
                                    maxLines = 1,
                                    softWrap = false
                                )
                            }

                            if (state.issuedPrescriptions.isNotEmpty()) {
                                HorizontalDivider()
                                Text(
                                    text = "Issued E-Prescriptions (${state.issuedPrescriptions.size})",
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = FontWeight.SemiBold
                                )
                                state.issuedPrescriptions.take(5).forEach { rx ->
                                    Surface(
                                        modifier = Modifier.fillMaxWidth(),
                                        shape = RoundedCornerShape(8.dp),
                                        color = MaterialTheme.colorScheme.background
                                    ) {
                                        Column(modifier = Modifier.padding(10.dp)) {
                                            Text(
                                                text = "${rx.patientName} • ${rx.drugAndStrength}",
                                                style = MaterialTheme.typography.bodyMedium,
                                                fontWeight = FontWeight.SemiBold
                                            )
                                            Text(
                                                text = "${rx.dosageSig} • By ${rx.doctorName} [${rx.doctorId}]",
                                                style = MaterialTheme.typography.labelSmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.height(16.dp))
            }
        }
    }
}

@Composable
private fun ReferralQueueCard(
    item: ReferralItem,
    assignedDoctorLabel: String,
    isSelected: Boolean,
    onClick: () -> Unit
) {
    val tier = item.effectiveTier ?: item.initialTier ?: TriageTier.GREEN
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick),
        shape = RoundedCornerShape(12.dp),
        color = if (isSelected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Text(
                    text = item.patientFullName ?: "Patient ${item.patientId.take(6)}",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold
                )
                Text(
                    text = "Assigned: $assignedDoctorLabel",
                    style = MaterialTheme.typography.bodySmall,
                    fontWeight = FontWeight.Medium,
                    color = MaterialTheme.colorScheme.primary
                )
                Text(
                    text = "ID: ${item.encounterId.take(8)} • ${item.status}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            TriageTierBadge(tier = tier, news2Score = item.news2TotalScore)
        }
    }
}
