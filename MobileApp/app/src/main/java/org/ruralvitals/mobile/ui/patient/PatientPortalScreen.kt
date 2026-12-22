package org.ruralvitals.mobile.ui.patient

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import org.ruralvitals.mobile.data.local.EncounterSyncStatus
import org.ruralvitals.mobile.data.local.NearbyHealthcareProvider
import org.ruralvitals.mobile.data.local.SavedPrescription
import org.ruralvitals.mobile.ui.components.TriageTierBadge
import org.ruralvitals.mobile.ui.components.VitalMetricCard

@Composable
fun PatientPortalScreen(
    viewModel: PatientPortalViewModel,
    onBackToLanding: () -> Unit = {},
    onLogout: () -> Unit = onBackToLanding
) {
    val state by viewModel.uiState.collectAsState()
    val context = LocalContext.current

    if (state.showRegistrationDialog) {
        PatientRegistrationDialog(
            form = state.regForm,
            onUpdateForm = viewModel::updateRegistrationForm,
            onSave = viewModel::submitPatientRegistration,
            onDismiss = viewModel::closeRegistrationDialog
        )
    }

    Surface(
        modifier = Modifier.fillMaxSize(),
        color = MaterialTheme.colorScheme.background
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            // Header
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Patient Health Portal",
                        style = MaterialTheme.typography.headlineMedium
                    )
                    Text(
                        text = state.registeredProfile?.let { "${it.fullName} • ${it.patientId}" }
                            ?: state.patientName,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.primary,
                        fontWeight = FontWeight.SemiBold
                    )
                }
                OutlinedButton(
                    onClick = { viewModel.logout(onLogout) },
                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)
                ) {
                    Text("Logout", maxLines = 1, softWrap = false)
                }
            }

            // 1. Patient Registration & Profile Card
            val profile = state.registeredProfile
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(14.dp),
                color = if (profile != null) {
                    MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.45f)
                } else {
                    MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.65f)
                }
            ) {
                Column(
                    modifier = Modifier.padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = if (profile != null) "Registered Patient Card" else "Patient Self-Registration",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = if (profile != null) {
                                    "ID: ${profile.patientId} • ${profile.age} yrs (${profile.gender}) • Blood: ${profile.bloodGroup}"
                                } else {
                                    "Register your name, address & phone to personalize prescriptions and find nearby clinics."
                                },
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Button(
                            onClick = viewModel::openRegistrationDialog,
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Text(
                                text = if (profile != null) "Edit Info" else "Register",
                                maxLines = 1,
                                softWrap = false
                            )
                        }
                    }

                    if (profile != null) {
                        Text(
                            text = "Address: ${profile.formattedAddress()}",
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.Medium
                        )
                        Text(
                            text = "Phone: ${profile.phoneNumber}" +
                                if (profile.emergencyContactPhone.isNotBlank()) {
                                    " • Emergency: ${profile.emergencyContactName} (${profile.emergencyContactPhone})"
                                } else {
                                    ""
                                },
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }

            // Search & Sync Bar
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedTextField(
                    value = state.lookupQuery,
                    onValueChange = viewModel::onLookupQueryChanged,
                    modifier = Modifier.weight(1f),
                    label = { Text("Search Rx or Checkup") },
                    singleLine = true
                )
                if (state.lookupQuery.isNotBlank()) {
                    OutlinedButton(
                        onClick = viewModel::clearLookupQuery,
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 12.dp)
                    ) {
                        Text("Clear", maxLines = 1, softWrap = false)
                    }
                }
                OutlinedButton(
                    onClick = viewModel::refreshRemoteRecords,
                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp)
                ) {
                    Text(if (state.isRefreshing) "..." else "Sync", maxLines = 1, softWrap = false)
                }
            }

            // Sync status banner
            state.syncStatusBanner?.let { banner ->
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.7f)
                ) {
                    Text(
                        text = banner,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }

            // PDF Export / Generation Banner
            state.pdfStatusBanner?.let { banner ->
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                    color = MaterialTheme.colorScheme.primaryContainer
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(12.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = banner,
                            style = MaterialTheme.typography.bodySmall,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onPrimaryContainer,
                            modifier = Modifier.weight(1f)
                        )
                        state.lastExportedPdfUri?.let { uri ->
                            OutlinedButton(
                                onClick = {
                                    val shareIntent = Intent(Intent.ACTION_SEND).apply {
                                        type = "application/pdf"
                                        putExtra(Intent.EXTRA_STREAM, uri)
                                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                    }
                                    runCatching {
                                        context.startActivity(
                                            Intent.createChooser(shareIntent, "Share / Open Prescription PDF")
                                        )
                                    }
                                },
                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp)
                            ) {
                                Text("Share PDF", maxLines = 1, softWrap = false)
                            }
                        }
                    }
                }
            }

            // 2. E-Prescription Section (real Doctor-issued prescriptions + Save as PDF)
            Column(modifier = Modifier.fillMaxWidth()) {
                Text(
                    text = "E-Prescription & PDF",
                    style = MaterialTheme.typography.titleLarge
                )
                val countLabel = if (state.lookupQuery.isNotBlank()) {
                    "Showing ${state.visiblePrescriptions.size} of ${state.allPrescriptions.size} prescription(s)"
                } else {
                    "${state.allPrescriptions.size} prescription(s) on record"
                }
                Text(
                    text = countLabel,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            val latestRxId = state.visiblePrescriptions.firstOrNull()?.prescriptionId
            state.currentPrescription?.let { activeRx ->
                val isLatest = latestRxId == activeRx.prescriptionId
                PrescriptionDetailCard(
                    rx = activeRx,
                    badgeLabel = if (isLatest) "ACTIVE RX" else "SELECTED RX",
                    isHighlighted = true,
                    onSelect = {},
                    onSavePdf = { viewModel.exportPrescriptionToPdf(activeRx) }
                )
            } ?: Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
                color = MaterialTheme.colorScheme.surfaceVariant
            ) {
                val isSearchMiss = state.lookupQuery.isNotBlank() && state.allPrescriptions.isNotEmpty()
                Column(
                    modifier = Modifier.padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text(
                        text = if (isSearchMiss) {
                            "No prescriptions match \"${state.lookupQuery.trim()}\". Clear the search to view all ${state.allPrescriptions.size} prescription(s)."
                        } else {
                            "No prescriptions issued yet. Once a doctor authorizes a prescription, tap Sync to download and export it as a PDF."
                        },
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    if (isSearchMiss) {
                        Button(
                            onClick = viewModel::clearLookupQuery,
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Text("Clear Search")
                        }
                    }
                }
            }

            // Past Prescriptions List
            if (state.pastPrescriptions.isNotEmpty()) {
                val isViewingLatest = state.currentPrescription?.prescriptionId == latestRxId
                Text(
                    text = if (isViewingLatest) {
                        "Past Prescriptions \u2014 Tap to Inspect (${state.pastPrescriptions.size})"
                    } else {
                        "Other Prescriptions \u2014 Tap to Inspect (${state.pastPrescriptions.size})"
                    },
                    style = MaterialTheme.typography.titleMedium
                )
                state.pastPrescriptions.forEach { oldRx ->
                    PrescriptionDetailCard(
                        rx = oldRx,
                        badgeLabel = if (oldRx.prescriptionId == latestRxId) "LATEST RX" else "PAST RX",
                        isHighlighted = false,
                        onSelect = { viewModel.selectPrescription(oldRx.prescriptionId) },
                        onSavePdf = { viewModel.exportPrescriptionToPdf(oldRx) }
                    )
                }
            }

            HorizontalDivider()

            // 3. Nearby Healthcare Providers & Emergency Contact Directory
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = "Nearby Healthcare Providers",
                    style = MaterialTheme.typography.titleLarge
                )
                Text(
                    text = state.registeredProfile?.let {
                        "Showing clinics & hospitals nearest to ${it.upazila}, ${it.district}"
                    } ?: "24/7 Upazila hospitals, union clinics & emergency contacts",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )

                OutlinedTextField(
                    value = state.providerAreaFilter,
                    onValueChange = viewModel::onProviderAreaFilterChanged,
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Filter by Upazila, District or Hospital") },
                    singleLine = true
                )

                state.filteredProviders.forEach { provider ->
                    NearbyProviderCard(
                        provider = provider,
                        onCallClick = {
                            val dialIntent = Intent(Intent.ACTION_DIAL, Uri.parse("tel:${provider.phoneNumber}"))
                            runCatching { context.startActivity(dialIntent) }
                        }
                    )
                }
            }

            HorizontalDivider()

            // 4. Selected Checkup Vitals Inspector
            state.selectedCheckup?.let { checkup ->
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(14.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f)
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
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = "Checkup Vitals • ${checkup.timestampLabel}",
                                    style = MaterialTheme.typography.titleMedium
                                )
                                Text(
                                    text = "Assigned Doctor: ${checkup.routedDoctorLabel}",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            TriageTierBadge(
                                tier = checkup.triageTier,
                                news2Score = checkup.news2Score
                            )
                        }

                        checkup.telemetry?.let { enc ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                VitalMetricCard(
                                    label = "SpO₂",
                                    value = "${enc.spo2Pct}",
                                    unit = "%",
                                    modifier = Modifier.weight(1f)
                                )
                                VitalMetricCard(
                                    label = "Heart Rate",
                                    value = "${enc.heartRateBpm}",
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
                                    value = "${enc.systolicBpMmHg}/${enc.diastolicBpMmHg}",
                                    unit = "mmHg",
                                    modifier = Modifier.weight(1f)
                                )
                                VitalMetricCard(
                                    label = "Temperature",
                                    value = "${enc.bodyTempC}",
                                    unit = "°C",
                                    modifier = Modifier.weight(1f)
                                )
                            }

                            Text(
                                text = "Respiratory Rate: ${enc.respiratoryRateBpm} bpm • Supplemental O₂: ${if (enc.supplementalOxygen) "Yes" else "No"} • Consciousness: ${enc.consciousnessAcvpu}",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            }

            // 5. Interactive Checkup History Timeline
            Text(
                text = "Checkup History — Tap to Inspect (${state.visibleCheckups.size})",
                style = MaterialTheme.typography.titleMedium
            )
            if (state.visibleCheckups.isEmpty()) {
                Text(
                    text = "No checkup records on this device yet.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            } else {
                state.visibleCheckups.forEachIndexed { index, item ->
                    val isSelected = item.encounterId == state.selectedCheckup?.encounterId
                    Surface(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { viewModel.selectCheckup(item.encounterId) },
                        shape = RoundedCornerShape(10.dp),
                        color = if (isSelected) {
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
                                Text(
                                    text = if (index == 0) "${item.patientName} • ${item.timestampLabel} (Latest)" else "${item.patientName} • ${item.timestampLabel}",
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = FontWeight.SemiBold
                                )
                                Text(
                                    text = "Doctor: ${item.routedDoctorLabel} • ${item.syncStatusLabel}",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = if (item.syncStatus == EncounterSyncStatus.REJECTED) {
                                        MaterialTheme.colorScheme.error
                                    } else {
                                        MaterialTheme.colorScheme.onSurfaceVariant
                                    }
                                )
                            }
                            TriageTierBadge(tier = item.triageTier, news2Score = item.news2Score)
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(16.dp))
        }
    }
}

@Composable
private fun PrescriptionDetailCard(
    rx: SavedPrescription,
    badgeLabel: String,
    isHighlighted: Boolean,
    onSelect: () -> Unit,
    onSavePdf: () -> Unit
) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onSelect),
        shape = RoundedCornerShape(12.dp),
        color = if (isHighlighted) {
            MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.55f)
        } else {
            MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.65f)
        }
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "Rx #${rx.prescriptionId.take(8).uppercase()} • ${rx.patientName}",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.weight(1f)
                )
                Surface(
                    shape = RoundedCornerShape(6.dp),
                    color = if (isHighlighted) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.secondary
                ) {
                    Text(
                        text = badgeLabel,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onPrimary,
                        maxLines = 1,
                        softWrap = false
                    )
                }
            }

            if (rx.patientAddress.isNotBlank()) {
                Text(
                    text = "Address: ${rx.patientAddress}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            Text(
                text = rx.drugAndStrength,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Bold
            )

            Text(
                text = "Dosage / Sig: ${rx.dosageSig}",
                style = MaterialTheme.typography.bodySmall,
                fontWeight = FontWeight.Medium
            )

            if (rx.clinicalNotes.isNotBlank()) {
                Text(
                    text = "Advice: ${rx.clinicalNotes}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "By ${rx.doctorName} [${rx.doctorId}]\n${formatIssuedAtLocal(rx.issuedAtIso)}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.weight(1f)
                )
                Button(
                    onClick = onSavePdf,
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                    shape = RoundedCornerShape(8.dp)
                ) {
                    Text("Save as PDF", maxLines = 1, softWrap = false)
                }
            }
        }
    }
}

private fun formatIssuedAtLocal(iso: String): String {
    val raw = iso.trim()
    if (raw.isEmpty()) return ""
    val instant = runCatching { java.time.Instant.parse(raw) }.getOrNull()
        ?: runCatching { java.time.OffsetDateTime.parse(raw).toInstant() }.getOrNull()
        ?: return raw.take(16).replace('T', ' ')
    val formatter = java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")
        .withZone(java.time.ZoneId.systemDefault())
    return formatter.format(instant)
}

@Composable
private fun NearbyProviderCard(
    provider: NearbyHealthcareProvider,
    onCallClick: () -> Unit
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(12.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(3.dp)
            ) {
                Text(
                    text = provider.facilityName,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = "${provider.providerType} • ${provider.distanceKm}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.primary,
                    fontWeight = FontWeight.SemiBold
                )
                Text(
                    text = "${provider.addressLine} (${provider.upazila})",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Text(
                    text = "${provider.availability} • Tel: ${provider.phoneNumber}",
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.Medium
                )
            }
            Button(
                onClick = onCallClick,
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
                shape = RoundedCornerShape(10.dp)
            ) {
                Text("Call", maxLines = 1, softWrap = false)
            }
        }
    }
}

@Composable
private fun PatientRegistrationDialog(
    form: PatientRegistrationFormState,
    onUpdateForm: ((PatientRegistrationFormState) -> PatientRegistrationFormState) -> Unit,
    onSave: () -> Unit,
    onDismiss: () -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.background,
        title = {
            Text("Patient Registration", style = MaterialTheme.typography.titleLarge)
        },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                form.validationError?.let { err ->
                    Text(
                        text = err,
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.bodySmall
                    )
                }
                OutlinedTextField(
                    value = form.fullName,
                    onValueChange = { v -> onUpdateForm { it.copy(fullName = v) } },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Full Name") },
                    singleLine = true
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = form.age,
                        onValueChange = { v -> onUpdateForm { it.copy(age = v) } },
                        modifier = Modifier.weight(1f),
                        label = { Text("Age (yrs)") },
                        singleLine = true
                    )
                    OutlinedTextField(
                        value = form.phoneNumber,
                        onValueChange = { v -> onUpdateForm { it.copy(phoneNumber = v) } },
                        modifier = Modifier.weight(1.6f),
                        label = { Text("Mobile Number") },
                        singleLine = true
                    )
                }

                Text("Gender", style = MaterialTheme.typography.labelMedium)
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    listOf("Male", "Female", "Other").forEach { g ->
                        FilterChip(
                            selected = form.gender.equals(g, ignoreCase = true),
                            onClick = { onUpdateForm { it.copy(gender = g) } },
                            label = { Text(g, maxLines = 1, softWrap = false) }
                        )
                    }
                }

                Text("Blood Group", style = MaterialTheme.typography.labelMedium)
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    listOf("O+", "A+", "B+", "AB+", "O-", "A-", "B-", "AB-").forEach { bg ->
                        FilterChip(
                            selected = form.bloodGroup == bg,
                            onClick = { onUpdateForm { it.copy(bloodGroup = bg) } },
                            label = { Text(bg, maxLines = 1, softWrap = false) }
                        )
                    }
                }

                OutlinedTextField(
                    value = form.villageOrWard,
                    onValueChange = { v -> onUpdateForm { it.copy(villageOrWard = v) } },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Village / House / Ward No.") },
                    singleLine = true
                )
                OutlinedTextField(
                    value = form.unionOrPourashava,
                    onValueChange = { v -> onUpdateForm { it.copy(unionOrPourashava = v) } },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Union / Pourashava") },
                    singleLine = true
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = form.upazila,
                        onValueChange = { v -> onUpdateForm { it.copy(upazila = v) } },
                        modifier = Modifier.weight(1f),
                        label = { Text("Upazila") },
                        singleLine = true
                    )
                    OutlinedTextField(
                        value = form.district,
                        onValueChange = { v -> onUpdateForm { it.copy(district = v) } },
                        modifier = Modifier.weight(1f),
                        label = { Text("District") },
                        singleLine = true
                    )
                }
                OutlinedTextField(
                    value = form.emergencyContactName,
                    onValueChange = { v -> onUpdateForm { it.copy(emergencyContactName = v) } },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Emergency Contact Name") },
                    singleLine = true
                )
                OutlinedTextField(
                    value = form.emergencyContactPhone,
                    onValueChange = { v -> onUpdateForm { it.copy(emergencyContactPhone = v) } },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Emergency Contact Phone") },
                    singleLine = true
                )
            }
        },
        confirmButton = {
            Button(onClick = onSave) {
                Text("Save Profile")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel")
            }
        }
    )
}
