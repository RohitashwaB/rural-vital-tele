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
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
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
import org.ruralvitals.mobile.data.security.ClinicalRole
import org.ruralvitals.mobile.data.security.SessionTokenStore
import org.ruralvitals.mobile.domain.model.TriageTier
import java.time.LocalDate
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
    val isSynced: Boolean,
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
    val upazila: String = "Char Rajibpur",
    val district: String = "Kurigram",
    val emergencyContactName: String = "",
    val emergencyContactPhone: String = "",
    val validationError: String? = null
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
    val isRefreshing: Boolean = false
) {
    val visiblePrescriptions: List<SavedPrescription>
        get() {
            val q = lookupQuery.trim()
            if (q.isEmpty()) return allPrescriptions
            return allPrescriptions.filter { rx ->
                rx.patientName.contains(q, ignoreCase = true) ||
                    rx.patientId.contains(q, ignoreCase = true) ||
                    rx.encounterId.contains(q, ignoreCase = true) ||
                    rx.drugAndStrength.contains(q, ignoreCase = true)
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
    private val api: RuralVitalsApi,
    private val tokenStore: SessionTokenStore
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
                    state.copy(
                        allPrescriptions = rxList,
                        selectedPrescriptionId = state.selectedPrescriptionId?.takeIf { id ->
                            rxList.any { it.prescriptionId == id }
                        } ?: rxList.firstOrNull()?.prescriptionId
                    )
                }
            }
        }
        viewModelScope.launch {
            db.encounterDao().observeAll().collectLatest { entities ->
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
                    val resolvedName = route?.patientName?.takeIf { it.isNotBlank() }
                        ?: parsedCbor?.patientName?.takeIf { it.isNotBlank() }
                        ?: enc.cardId?.takeIf { it.isNotBlank() }
                        ?: "Patient ${enc.patientId?.take(6).orEmpty()}"
                    PatientCheckupRecord(
                        encounterId = enc.encounterId,
                        patientId = enc.patientId ?: "WALK-IN",
                        timestampLabel = enc.recordedAtRtc.take(16).replace('T', ' '),
                        triageTier = tier,
                        news2Score = enc.news2TotalScore,
                        patientName = resolvedName,
                        routedDoctorLabel = route?.let { "${it.routedDoctorName} (${it.routedDoctorId})" } ?: "Clinic Physician",
                        isSynced = enc.synced,
                        telemetry = parsedCbor
                    )
                }
                _uiState.update { state ->
                    state.copy(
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
        _uiState.update {
            it.copy(
                showRegistrationDialog = true,
                regForm = it.regForm.copy(validationError = null)
            )
        }
    }

    fun closeRegistrationDialog() {
        _uiState.update { it.copy(showRegistrationDialog = false) }
    }

    fun updateRegistrationForm(transform: (PatientRegistrationFormState) -> PatientRegistrationFormState) {
        _uiState.update { it.copy(regForm = transform(it.regForm).copy(validationError = null)) }
    }

    fun submitPatientRegistration() {
        val form = _uiState.value.regForm
        val cleanName = form.fullName.trim()
        if (cleanName.isEmpty()) {
            _uiState.update {
                it.copy(regForm = it.regForm.copy(validationError = "Full name is required."))
            }
            return
        }
        val existingId = _uiState.value.registeredProfile?.patientId
            ?.takeIf { isValidUuid(it) }
            ?: UUID.randomUUID().toString()

        val profile = PatientRegistrationProfile(
            patientId = existingId,
            fullName = cleanName,
            age = form.age.trim(),
            gender = form.gender.trim().ifEmpty { "Unknown" },
            phoneNumber = form.phoneNumber.trim(),
            bloodGroup = form.bloodGroup.trim().ifEmpty { "UNKNOWN" },
            villageOrWard = form.villageOrWard.trim(),
            unionOrPourashava = form.unionOrPourashava.trim(),
            upazila = form.upazila.trim(),
            district = form.district.trim(),
            emergencyContactName = form.emergencyContactName.trim(),
            emergencyContactPhone = form.emergencyContactPhone.trim()
        )
        ordersStore.savePatientProfile(profile)
        _uiState.update {
            it.copy(
                showRegistrationDialog = false,
                syncStatusBanner = "Saved profile for ${profile.fullName} (${profile.patientId.take(8)})"
            )
        }

        // Best-effort sync to backend when an authenticated staff session is active
        val session = tokenStore.getCurrentSession()
        val canSyncToServer = session != null &&
            session.accessToken != "offline-local-session" &&
            session.role != ClinicalRole.PATIENT &&
            profile.phoneNumber.isNotBlank()
        if (canSyncToServer) {
            viewModelScope.launch {
                val ageInt = profile.age.toIntOrNull()?.coerceIn(0, 120) ?: 30
                val dob = LocalDate.now().minusYears(ageInt.toLong()).toString()
                val normalizedPhone = if (profile.phoneNumber.startsWith("01")) {
                    "+88${profile.phoneNumber}"
                } else {
                    profile.phoneNumber
                }
                val sex = when (profile.gender.uppercase()) {
                    "MALE" -> "MALE"
                    "FEMALE" -> "FEMALE"
                    "OTHER" -> "OTHER"
                    else -> "UNKNOWN"
                }
                val res = runCatching {
                    api.registerPatient(
                        RegisterPatientRequest(
                            patientId = profile.patientId,
                            fullName = profile.fullName,
                            dateOfBirth = dob,
                            sex = sex,
                            bloodGroup = mapBloodGroup(profile.bloodGroup),
                            phoneE164 = normalizedPhone,
                            villageName = profile.villageOrWard.ifBlank { "Rural Ward" },
                            upazila = profile.upazila.ifBlank { "Char Rajibpur" },
                            emergencyContactPhone = profile.emergencyContactPhone.takeIf { it.isNotBlank() },
                            nidOrBrn = null,
                            smsConsent = true,
                            phoneOwnership = "PERSONAL",
                            smsLanguage = "BN",
                            smsPin = null,
                            registeredFacilityId = session?.facilityId,
                            card = null
                        )
                    )
                }.getOrNull()
                if (res?.isSuccessful == true) {
                    _uiState.update {
                        it.copy(syncStatusBanner = "Registered & synced ${profile.fullName} to server.")
                    }
                }
            }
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
            val token = tokenStore.getAccessToken()
            val hasLiveSession = !token.isNullOrBlank() && token != "offline-local-session"
            if (!hasLiveSession) {
                val rxCount = ordersStore.prescriptions.value.size
                _uiState.update { state ->
                    state.copy(
                        isRefreshing = false,
                        syncStatusBanner = "Offline view • $rxCount prescription(s), ${state.allCheckups.size} checkup(s). Sign in to sync."
                    )
                }
                return@launch
            }

            _uiState.update { it.copy(isRefreshing = true) }
            val profileId = _uiState.value.registeredProfile?.patientId?.takeIf { isValidUuid(it) }
            val rxRes = runCatching { api.listPrescriptions(patientId = profileId) }.getOrNull()
            if (rxRes?.isSuccessful == true) {
                val mapped = rxRes.body()?.data.orEmpty().map { mapRemotePrescription(it) }
                ordersStore.upsertRemotePrescriptions(mapped)
                val totalRx = ordersStore.prescriptions.value.size
                _uiState.update { state ->
                    state.copy(
                        isRefreshing = false,
                        allPrescriptions = ordersStore.prescriptions.value,
                        syncStatusBanner = "Synced • $totalRx prescription(s), ${state.allCheckups.size} checkup(s)"
                    )
                }
            } else {
                val reason = when {
                    rxRes == null -> "Network unreachable"
                    rxRes.code() == 401 -> "Sign in again to sync"
                    rxRes.code() == 404 -> "No server patient profile linked yet"
                    else -> "HTTP ${rxRes.code()}"
                }
                val totalRx = ordersStore.prescriptions.value.size
                _uiState.update { state ->
                    state.copy(
                        isRefreshing = false,
                        syncStatusBanner = "Sync paused ($reason) • showing $totalRx local prescription(s)"
                    )
                }
            }
        }
    }

    private fun mapRemotePrescription(view: PrescriptionView): SavedPrescription {
        val diagObj = view.diagnosis as? JsonObject
        val diagTitle = diagObj?.get("diagnosisTitle")?.jsonPrimitive?.contentOrNull.orEmpty()
        val diagNotes = diagObj?.get("clinicalNotes")?.jsonPrimitive?.contentOrNull.orEmpty()
        val drugLines = mutableListOf<String>()
        val sigLines = mutableListOf<String>()
        view.items.orEmpty().forEachIndexed { idx, el ->
            val obj = el as? JsonObject ?: return@forEachIndexed
            val generic = obj["genericName"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val strength = obj["strengthLabel"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val sig = obj["dosageSchedule"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val days = obj["durationDays"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val meal = obj["mealInstruction"]?.jsonPrimitive?.contentOrNull.orEmpty()
            drugLines.add("${idx + 1}) $generic $strength".trim())
            sigLines.add("${idx + 1}) $sig${if (days.isNotBlank()) " for $days days" else ""}${if (meal.isNotBlank()) " ($meal)" else ""}")
        }
        val notes = listOfNotNull(
            diagTitle.takeIf { it.isNotBlank() }?.let { "Dx: $it" },
            view.doctorNotes?.takeIf { it.isNotBlank() },
            diagNotes.takeIf { it.isNotBlank() }
        ).joinToString(" • ")

        return SavedPrescription(
            prescriptionId = view.prescriptionId ?: UUID.randomUUID().toString(),
            encounterId = view.encounterId.orEmpty(),
            patientId = view.patientId.orEmpty(),
            patientName = _uiState.value.registeredProfile?.fullName
                ?: "Patient ${view.patientId?.take(6).orEmpty()}",
            doctorId = view.doctorUserId?.take(8).orEmpty(),
            doctorName = "Attending Physician",
            drugAndStrength = drugLines.joinToString("\n").ifBlank { view.prescriptionCode ?: "Prescription" },
            dosageSig = sigLines.joinToString("\n").ifBlank { "Follow physician instructions" },
            clinicalNotes = notes,
            triageTier = "ISSUED",
            issuedAtIso = view.issuedAt ?: ""
        )
    }

    private fun isValidUuid(raw: String): Boolean =
        runCatching { UUID.fromString(raw) }.isSuccess

    private fun mapBloodGroup(raw: String): String = when (raw.trim().uppercase()) {
        "A+" -> "A_POS"
        "A-" -> "A_NEG"
        "B+" -> "B_POS"
        "B-" -> "B_NEG"
        "AB+" -> "AB_POS"
        "AB-" -> "AB_NEG"
        "O+" -> "O_POS"
        "O-" -> "O_NEG"
        else -> "UNKNOWN"
    }
}
