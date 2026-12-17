package org.ruralvitals.mobile.ui.patient

import android.net.Uri
import android.util.Base64
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.cbor.Cbor
import kotlinx.serialization.decodeFromByteArray
import org.ruralvitals.mobile.data.crypto.CanonicalEncounterCbor
import org.ruralvitals.mobile.data.local.AppDatabase
import org.ruralvitals.mobile.data.local.ClinicalOrdersStore
import org.ruralvitals.mobile.data.local.NearbyHealthcareProvider
import org.ruralvitals.mobile.data.local.PatientRegistrationProfile
import org.ruralvitals.mobile.data.local.SavedPrescription
import org.ruralvitals.mobile.data.pdf.PrescriptionPdfGenerator
import org.ruralvitals.mobile.data.remote.PrescriptionView
import org.ruralvitals.mobile.data.remote.RegisterPatientRequest
import org.ruralvitals.mobile.data.remote.RuralVitalsApi
import org.ruralvitals.mobile.data.remote.UpdatePatientRequest
import org.ruralvitals.mobile.domain.model.TriageTier
import java.util.UUID
import javax.inject.Inject

data class PatientCheckupRecord(
    val encounterId: String,
    val patientId: String,
    val timestampLabel: String,
    val triageTier: TriageTier,
    val news2Score: Int,
    val patientName: String,
    val routedDoctorLabel: String,
    val telemetry: CanonicalEncounterCbor?
)

data class PatientRegistrationFormState(
    val fullName: String = "",
    val age: String = "",
    val gender: String = "Male",
    val phoneNumber: String = "",
    val bloodGroup: String = "O+",
    val villageOrWard: String = "",
    val unionOrPourashava: String = "",
    val upazila: String = "",
    val district: String = "Chattogram",
    val emergencyContactName: String = "",
    val emergencyContactPhone: String = ""
)

data class PatientPortalUiState(
    val lookupQuery: String = "",
    val registeredProfile: PatientRegistrationProfile? = null,
    val regForm: PatientRegistrationFormState = PatientRegistrationFormState(),
    val showRegistrationDialog: Boolean = false,
    val patientName: String = "Patient Health Record",
    val allCheckups: List<PatientCheckupRecord> = emptyList(),
    val selectedEncounterId: String? = null,
    val allPrescriptions: List<SavedPrescription> = emptyList(),
    val selectedPrescriptionId: String? = null,
    val nearbyProviders: List<NearbyHealthcareProvider> = emptyList(),
    val providerAreaFilter: String = "",
    val pdfStatusBanner: String? = null,
    val lastExportedPdfUri: Uri? = null,
    val syncStatusBanner: String? = null,
    val syncError: String? = null,
    val isRefreshing: Boolean = false
) {
    val visiblePrescriptions: List<SavedPrescription>
        get() {
            val q = lookupQuery.trim().removePrefix("#").trim()
            if (q.isEmpty()) return allPrescriptions
            return allPrescriptions.filter { rx ->
                rx.prescriptionId.contains(q, ignoreCase = true) ||
                    rx.encounterId.contains(q, ignoreCase = true) ||
                    rx.patientName.contains(q, ignoreCase = true) ||
                    rx.patientId.contains(q, ignoreCase = true) ||
                    rx.drugAndStrength.contains(q, ignoreCase = true) ||
                    rx.dosageSig.contains(q, ignoreCase = true) ||
                    rx.doctorName.contains(q, ignoreCase = true) ||
                    rx.doctorId.contains(q, ignoreCase = true)
            }
        }

    val currentPrescription: SavedPrescription?
        get() = visiblePrescriptions.find { it.prescriptionId == selectedPrescriptionId }
            ?: visiblePrescriptions.firstOrNull()

    val pastPrescriptions: List<SavedPrescription>
        get() {
            val activeId = currentPrescription?.prescriptionId
            return visiblePrescriptions.filterNot { it.prescriptionId == activeId }
        }

    val visibleCheckups: List<PatientCheckupRecord>
        get() {
            val q = lookupQuery.trim()
            if (q.isEmpty()) return allCheckups
            return allCheckups.filter { chk ->
                chk.patientName.contains(q, ignoreCase = true) ||
                    chk.patientId.contains(q, ignoreCase = true) ||
                    chk.encounterId.contains(q, ignoreCase = true)
            }
        }

    val selectedCheckup: PatientCheckupRecord?
        get() = visibleCheckups.find { it.encounterId == selectedEncounterId }
            ?: visibleCheckups.firstOrNull()

    val filteredProviders: List<NearbyHealthcareProvider>
        get() {
            val areaQuery = providerAreaFilter.trim()
            val registeredUpazila = registeredProfile?.upazila?.trim().orEmpty()
            val list = if (areaQuery.isEmpty()) {
                nearbyProviders
            } else {
                nearbyProviders.filter { p ->
                    p.facilityName.contains(areaQuery, ignoreCase = true) ||
                        p.upazila.contains(areaQuery, ignoreCase = true) ||
                        p.district.contains(areaQuery, ignoreCase = true) ||
                        p.providerType.contains(areaQuery, ignoreCase = true)
                }
            }
            return if (registeredUpazila.isNotEmpty()) {
                list.sortedByDescending { p ->
                    p.upazila.equals(registeredUpazila, ignoreCase = true) ||
                        p.upazila.equals("All Upazilas", ignoreCase = true)
                }
            } else {
                list
            }
        }
}

@HiltViewModel
class PatientPortalViewModel @Inject constructor(
    private val db: AppDatabase,
    private val ordersStore: ClinicalOrdersStore,
    private val pdfGenerator: PrescriptionPdfGenerator,
    private val api: RuralVitalsApi
) : ViewModel() {

    @OptIn(ExperimentalSerializationApi::class)
    private val cbor = Cbor { ignoreUnknownKeys = true }

    private val _uiState = MutableStateFlow(PatientPortalUiState())
    val uiState: StateFlow<PatientPortalUiState> = _uiState.asStateFlow()

    init {
        viewModelScope.launch {
            ordersStore.patientProfile.collectLatest { profile ->
                _uiState.update { state ->
                    val form = if (profile != null) {
                        PatientRegistrationFormState(
                            fullName = profile.fullName,
                            age = profile.age,
                            gender = profile.gender,
                            phoneNumber = profile.phoneNumber,
                            bloodGroup = profile.bloodGroup,
                            villageOrWard = profile.villageOrWard,
                            unionOrPourashava = profile.unionOrPourashava,
                            upazila = profile.upazila,
                            district = profile.district,
                            emergencyContactName = profile.emergencyContactName,
                            emergencyContactPhone = profile.emergencyContactPhone
                        )
                    } else {
                        state.regForm
                    }
                    state.copy(
                        registeredProfile = profile,
                        regForm = form,
                        patientName = profile?.fullName ?: state.patientName
                    )
                }
            }
        }
        viewModelScope.launch {
            ordersStore.nearbyProviders.collectLatest { providers ->
                _uiState.update { it.copy(nearbyProviders = providers) }
            }
        }
        viewModelScope.launch {
            ordersStore.prescriptions.collectLatest { rxList ->
                _uiState.update { state ->
                    val resolvedName = state.registeredProfile?.fullName
                        ?: rxList.firstOrNull()?.patientName
                        ?: state.patientName
                    state.copy(
                        allPrescriptions = rxList,
                        patientName = resolvedName,
                        selectedPrescriptionId = state.selectedPrescriptionId?.takeIf { id ->
                            rxList.any { it.prescriptionId == id }
                        } ?: rxList.firstOrNull()?.prescriptionId
                    )
                }
            }
        }
        viewModelScope.launch {
            db.encounterDao().observeUnsynced().collectLatest { entities ->
                val routings = ordersStore.routings.value
                val records = entities.map { enc ->
                    val parsedCbor = enc.cborPayloadB64?.takeIf { it.isNotBlank() }?.let { b64 ->
                        runCatching {
                            val bytes = Base64.decode(b64, Base64.DEFAULT)
                            @OptIn(ExperimentalSerializationApi::class)
                            cbor.decodeFromByteArray<CanonicalEncounterCbor>(bytes)
                        }.getOrNull()
                    }
                    val route = routings[enc.encounterId]
                    val tier = runCatching { TriageTier.valueOf(enc.triageTier.uppercase()) }
                        .getOrDefault(TriageTier.GREEN)
                    PatientCheckupRecord(
                        encounterId = enc.encounterId,
                        patientId = enc.patientId ?: "WALK-IN",
                        timestampLabel = enc.recordedAtRtc.take(16).replace('T', ' '),
                        triageTier = tier,
                        news2Score = enc.news2TotalScore,
                        patientName = ordersStore.patientProfile.value?.fullName
                            ?: route?.patientName
                            ?: enc.cardId
                            ?: enc.patientId
                            ?: "Walk-in Patient",
                        routedDoctorLabel = route?.let { "${it.routedDoctorName} (${it.routedDoctorId})" } ?: "Clinic Physician",
                        telemetry = parsedCbor
                    )
                }
                _uiState.update { state ->
                    val latestName = state.registeredProfile?.fullName
                        ?: records.firstOrNull()?.patientName
                        ?: state.patientName
                    state.copy(
                        patientName = latestName,
                        allCheckups = records,
                        selectedEncounterId = state.selectedEncounterId?.takeIf { id ->
                            records.any { it.encounterId == id }
                        } ?: records.firstOrNull()?.encounterId
                    )
                }
            }
        }
        refreshRemoteRecords()
    }

    fun openRegistrationDialog() {
        _uiState.update { it.copy(showRegistrationDialog = true) }
    }

    fun closeRegistrationDialog() {
        _uiState.update { it.copy(showRegistrationDialog = false) }
    }

    fun updateRegistrationForm(transform: (PatientRegistrationFormState) -> PatientRegistrationFormState) {
        _uiState.update { it.copy(regForm = transform(it.regForm)) }
    }

    fun fillSampleRegistrationForm() {
        _uiState.update {
            it.copy(
                regForm = PatientRegistrationFormState(
                    fullName = "Ayesha Siddiqua",
                    age = "29",
                    gender = "Female",
                    phoneNumber = "+8801819554433",
                    bloodGroup = "B+",
                    villageOrWard = "Ward 04, Uttar Fatehpur",
                    unionOrPourashava = "Fatehpur Union",
                    upazila = "",
                    district = "Chattogram",
                    emergencyContactName = "Kamal Uddin (Spouse)",
                    emergencyContactPhone = "+8801711889900"
                )
            )
        }
    }

    private fun isValidUuid(raw: String?): Boolean =
        !raw.isNullOrBlank() && runCatching { UUID.fromString(raw) }.isSuccess

    private fun normalizeBdPhone(raw: String): String {
        val cleaned = raw.trim().replace(Regex("[\\s-]"), "")
        return when {
            cleaned.startsWith("+") -> cleaned
            cleaned.startsWith("880") -> "+$cleaned"
            cleaned.startsWith("01") -> "+88$cleaned"
            else -> cleaned
        }
    }

    fun submitPatientRegistration() {
        val form = _uiState.value.regForm
        val cleanName = form.fullName.trim()
        if (cleanName.length < 2) {
            _uiState.update {
                it.copy(syncError = "Full name must be at least 2 characters", syncStatusBanner = null)
            }
            return
        }
        if (form.phoneNumber.trim().isEmpty()) {
            _uiState.update {
                it.copy(syncError = "Mobile number is required", syncStatusBanner = null)
            }
            return
        }

        val priorId = _uiState.value.registeredProfile?.patientId
        val hasBackendUuid = isValidUuid(priorId)
        val targetPatientId = if (hasBackendUuid) priorId!! else UUID.randomUUID().toString()
        val normalizedPhone = normalizeBdPhone(form.phoneNumber)
        val normalizedEmergency = form.emergencyContactPhone.trim().takeIf { it.isNotEmpty() }?.let(::normalizeBdPhone)

        val profile = PatientRegistrationProfile(
            patientId = targetPatientId,
            fullName = cleanName,
            age = form.age.trim().ifEmpty { "30" },
            gender = form.gender.trim().ifEmpty { "Female" },
            phoneNumber = normalizedPhone,
            bloodGroup = form.bloodGroup.trim().ifEmpty { "O+" },
            villageOrWard = form.villageOrWard.trim(),
            unionOrPourashava = form.unionOrPourashava.trim(),
            upazila = form.upazila.trim().ifEmpty { "" },
            district = form.district.trim().ifEmpty { "" },
            emergencyContactName = form.emergencyContactName.trim(),
            emergencyContactPhone = normalizedEmergency.orEmpty()
        )

        viewModelScope.launch {
            _uiState.update { it.copy(syncError = null, syncStatusBanner = "Saving patient profile...") }
            try {
                val dob = java.time.LocalDate.now().minusYears((profile.age.toIntOrNull() ?: 30).toLong()).toString()
                val sex = when (profile.gender.lowercase()) {
                    "male" -> "MALE"
                    "female" -> "FEMALE"
                    else -> "OTHER"
                }
                val village = form.villageOrWard.trim().ifEmpty { "Rural" }
                val upazila = form.upazila.trim().ifEmpty { "" }

                var res = if (hasBackendUuid) {
                    runCatching {
                        api.updatePatient(
                            id = targetPatientId,
                            body = UpdatePatientRequest(
                                full_name = cleanName,
                                date_of_birth = dob,
                                sex = sex,
                                blood_group = profile.bloodGroup,
                                phone_e164 = normalizedPhone,
                                village_name = village,
                                upazila = upazila,
                                emergency_contact_phone = normalizedEmergency
                            )
                        )
                    }.getOrNull()
                } else {
                    null
                }

                if (!hasBackendUuid || res?.code() == 404) {
                    res = runCatching {
                        api.registerPatient(
                            RegisterPatientRequest(
                                patientId = targetPatientId,
                                fullName = cleanName,
                                dateOfBirth = dob,
                                sex = sex,
                                bloodGroup = profile.bloodGroup,
                                phoneE164 = normalizedPhone,
                                villageName = village,
                                upazila = upazila,
                                emergencyContactPhone = normalizedEmergency,
                                nidOrBrn = null,
                                smsConsent = false,
                                phoneOwnership = "PERSONAL",
                                smsLanguage = "BN",
                                smsPin = null,
                                registeredFacilityId = null,
                                card = null
                            )
                        )
                    }.getOrNull()
                }

                if (res?.isSuccessful == true) {
                    val backendPatient = res.body()?.data
                    val savedProfile = if (backendPatient != null) {
                        profile.copy(patientId = backendPatient.patientId, fullName = backendPatient.fullName)
                    } else {
                        profile
                    }
                    ordersStore.savePatientProfile(savedProfile)
                    _uiState.update {
                        it.copy(
                            showRegistrationDialog = false,
                            registeredProfile = savedProfile,
                            patientName = savedProfile.fullName,
                            syncError = null,
                            syncStatusBanner = "Saved ${savedProfile.fullName} on backend - showing nearby providers in ${savedProfile.upazila}"
                        )
                    }
                } else {
                    ordersStore.savePatientProfile(profile)
                    val httpCode = res?.code()
                    val bodyErr = runCatching { res?.errorBody()?.string()?.take(140) }.getOrNull()?.takeIf { it.isNotBlank() }
                    _uiState.update {
                        it.copy(
                            showRegistrationDialog = false,
                            registeredProfile = profile,
                            patientName = profile.fullName,
                            syncError = if (httpCode == null) {
                                "Offline - saved locally, will sync when online"
                            } else {
                                "Registration failed (HTTP $httpCode)" + (bodyErr?.let { ": $it" } ?: "") + " - saved locally"
                            },
                            syncStatusBanner = null
                        )
                    }
                }
            } catch (e: Exception) {
                ordersStore.savePatientProfile(profile)
                _uiState.update {
                    it.copy(
                        showRegistrationDialog = false,
                        registeredProfile = profile,
                        patientName = profile.fullName,
                        syncError = "Registration error: ${e.message ?: e.javaClass.simpleName} - saved locally",
                        syncStatusBanner = null
                    )
                }
            }
        }
    }

    fun generateFakePrescriptionNow() {
        val latest = _uiState.value.selectedCheckup
        val vitalsText = latest?.telemetry?.let { t ->
            "SpO2 ${t.spo2Pct}% | HR ${t.heartRateBpm} bpm | BP ${t.systolicBpMmHg}/${t.diastolicBpMmHg} mmHg | Temp ${t.bodyTempC}°C | RR ${t.respiratoryRateBpm}/min (NEWS2: ${latest.news2Score})"
        } ?: "SpO2 98% | HR 76 bpm | BP 118/76 mmHg | Temp 36.9°C | RR 16/min (NEWS2: 0)"

        val created = ordersStore.generateSamplePrescription(
            vitalsSummary = vitalsText,
            triageTier = latest?.triageTier?.name ?: "GREEN"
        )
        _uiState.update {
            it.copy(
                selectedPrescriptionId = created.prescriptionId,
                pdfStatusBanner = "Generated e-prescription (${created.prescriptionId.take(8).uppercase()}). Tap 'Save as PDF' to download."
            )
        }
    }

    fun exportPrescriptionToPdf(rx: SavedPrescription) {
        viewModelScope.launch {
            val profile = _uiState.value.registeredProfile
            val providers = _uiState.value.filteredProviders
            val result = withContext(Dispatchers.IO) {
                pdfGenerator.exportPrescriptionPdf(rx, profile, providers)
            }
            if (result.success) {
                _uiState.update {
                    it.copy(
                        pdfStatusBanner = "Saved PDF: ${result.displayLocation}",
                        lastExportedPdfUri = result.fileUri
                    )
                }
            } else {
                _uiState.update {
                    it.copy(
                        pdfStatusBanner = "PDF export failed: ${result.errorMessage}",
                        lastExportedPdfUri = null
                    )
                }
            }
        }
    }

    fun onLookupQueryChanged(value: String) {
        _uiState.update { it.copy(lookupQuery = value) }
    }

    fun clearLookupQuery() {
        _uiState.update { it.copy(lookupQuery = "") }
    }

    fun onProviderAreaFilterChanged(value: String) {
        _uiState.update { it.copy(providerAreaFilter = value) }
    }

    fun selectPrescription(prescriptionId: String) {
        _uiState.update { it.copy(selectedPrescriptionId = prescriptionId) }
    }

    fun selectCheckup(encounterId: String) {
        _uiState.update { it.copy(selectedEncounterId = encounterId) }
    }

    fun refreshRemoteRecords() {
        viewModelScope.launch {
            _uiState.update { it.copy(isRefreshing = true, syncError = null) }
            try {
                val profile = _uiState.value.registeredProfile
                val patientId = profile?.patientId
                val localRx = ordersStore.prescriptions.value

                var backendPrescriptions: List<PrescriptionView> = emptyList()
                var rxError: String? = null
                val canQueryBackend = isValidUuid(patientId)

                if (canQueryBackend) {
                    val rxRes = runCatching {
                        api.listPrescriptions(patientId = patientId, page = 1, limit = 50)
                    }.getOrNull()
                    when {
                        rxRes == null -> rxError = "Offline - showing ${localRx.size} local prescription(s)"
                        rxRes.isSuccessful -> backendPrescriptions = rxRes.body()?.data.orEmpty()
                        else -> rxError = "Rx sync failed (HTTP ${rxRes.code()}) - showing ${localRx.size} local prescription(s)"
                    }
                }

                runCatching { api.listReferrals(status = null) }

                val merged = mergePrescriptions(localRx, backendPrescriptions, profile?.fullName)
                val preferredName = profile?.fullName?.takeIf {
                    it.isNotBlank() && !it.startsWith("Offline Card") && !it.startsWith("Walk-in")
                }

                _uiState.update { state ->
                    state.copy(
                        isRefreshing = false,
                        allPrescriptions = merged,
                        syncError = rxError,
                        syncStatusBanner = if (rxError == null) {
                            if (canQueryBackend) {
                                "Synced - ${merged.size} prescription(s), ${state.allCheckups.size} checkup(s) on record"
                            } else {
                                "Local - ${merged.size} prescription(s) (register patient online to sync backend Rx)"
                            }
                        } else {
                            null
                        },
                        patientName = preferredName ?: state.patientName
                    )
                }
            } catch (e: Exception) {
                _uiState.update {
                    it.copy(
                        isRefreshing = false,
                        syncError = "Sync failed: ${e.message ?: e.javaClass.simpleName}",
                        syncStatusBanner = null
                    )
                }
            }
        }
    }

    private fun mergePrescriptions(
        local: List<SavedPrescription>,
        backend: List<PrescriptionView>,
        registeredFullName: String?
    ): List<SavedPrescription> {
        val preferredName = registeredFullName?.takeIf {
            it.isNotBlank() && !it.startsWith("Offline Card") && !it.startsWith("Walk-in")
        }
        val byKey = linkedMapOf<String, SavedPrescription>()
        local.forEach { rx ->
            val cleanRx = if (
                preferredName != null &&
                (rx.patientName.isBlank() || rx.patientName == "Patient" || rx.patientName.startsWith("Walk-in") || rx.patientName.startsWith("Offline Card"))
            ) {
                rx.copy(patientName = preferredName).also { ordersStore.savePrescription(it) }
            } else {
                rx
            }
            val key = cleanRx.encounterId.ifBlank { cleanRx.prescriptionId }
            byKey[key] = cleanRx
        }
        val rxNoteRegex = Regex("""Rx:\s*([^(|]+)(?:\(([^)]+)\))?""")
        backend.forEach { b ->
            val key = b.encounterId.orEmpty().ifBlank { b.prescriptionId.orEmpty() }
            if (key.isBlank()) return@forEach
            if (!byKey.containsKey(key)) {
                val match = b.doctorNotes?.let { rxNoteRegex.find(it) }
                val drugSummary = match?.groupValues?.getOrNull(1)?.trim()?.takeIf { it.isNotEmpty() } ?: "Prescription"
                val sigSummary = match?.groupValues?.getOrNull(2)?.trim()?.takeIf { it.isNotEmpty() } ?: "Follow physician instructions"
                val rx = SavedPrescription(
                    prescriptionId = b.prescriptionId.orEmpty(),
                    encounterId = b.encounterId.orEmpty(),
                    patientId = b.patientId.orEmpty(),
                    patientName = preferredName ?: b.patientId?.let { "Patient ${it.take(8)}" } ?: "Patient",
                    doctorId = b.doctorUserId.orEmpty(),
                    doctorName = "Dr. ${b.doctorUserId.orEmpty().take(8)}",
                    drugAndStrength = drugSummary,
                    dosageSig = sigSummary,
                    clinicalNotes = b.doctorNotes.orEmpty(),
                    triageTier = "GREEN",
                    issuedAtIso = b.issuedAt.orEmpty()
                )
                ordersStore.savePrescription(rx)
                byKey[key] = rx
            }
        }
        return byKey.values.toList()
    }
}