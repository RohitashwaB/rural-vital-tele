package org.ruralvitals.mobile.ui.doctor

import android.util.Base64
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.launch
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.cbor.Cbor
import kotlinx.serialization.decodeFromByteArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import org.ruralvitals.mobile.data.crypto.CanonicalEncounterCbor
import org.ruralvitals.mobile.data.local.AppDatabase
import org.ruralvitals.mobile.data.local.ClinicalOrdersStore
import org.ruralvitals.mobile.data.local.DoctorDirectoryEntry
import org.ruralvitals.mobile.data.local.EncounterRoutingRecord
import org.ruralvitals.mobile.data.local.SavedPrescription
import org.ruralvitals.mobile.data.remote.ApiEnvelope
import org.ruralvitals.mobile.data.remote.CreatePrescriptionRequest
import org.ruralvitals.mobile.data.remote.CreatePrescriptionDiagnosis
import org.ruralvitals.mobile.data.remote.CreatePrescriptionItem
import org.ruralvitals.mobile.data.remote.CreateReferralRequest
import org.ruralvitals.mobile.data.remote.DrugFormularyView
import org.ruralvitals.mobile.data.remote.FacilityView
import org.ruralvitals.mobile.data.remote.LoginRequest
import org.ruralvitals.mobile.data.remote.PrescriptionView
import org.ruralvitals.mobile.data.remote.RefreshRequest
import org.ruralvitals.mobile.data.remote.ReferralView
import org.ruralvitals.mobile.data.remote.RuralVitalsApi
import org.ruralvitals.mobile.data.repository.AuthRepository
import org.ruralvitals.mobile.data.repository.OutboxRepository
import org.ruralvitals.mobile.data.security.ClinicalRole
import org.ruralvitals.mobile.data.security.UserSession
import org.ruralvitals.mobile.data.security.SessionTokenStore
import org.ruralvitals.mobile.domain.model.ReferralItem
import org.ruralvitals.mobile.domain.model.TriageTier
import retrofit2.Response
import javax.inject.Inject

data class DoctorWorkbenchUiState(
    val activeDoctorId: String = "",
    val doctorName: String = "",
    val doctorSpecialty: String = "General Medicine",
    val bmdcRegNo: String? = null,
    val availableDoctors: List<DoctorDirectoryEntry> = emptyList(),
    val doctorIdSwitchInput: String = "",
    val selectedTierFilter: TriageTier? = null,
    val onlyAssignedToMe: Boolean = false,
    val referrals: List<ReferralItem> = emptyList(),
    val routingByEncounter: Map<String, EncounterRoutingRecord> = emptyMap(),
    val encounterTelemetry: Map<String, CanonicalEncounterCbor> = emptyMap(),
    val issuedPrescriptions: List<SavedPrescription> = emptyList(),
    val selectedReferral: ReferralItem? = null,
    val prescriptionDrugInput: String = "",
    val prescriptionDosageInput: String = "",
    val clinicalNoteInput: String = "",
    val targetFacilityInput: String = "",
    val availableFacilities: List<FacilityView> = emptyList(),
    val selectedFacility: FacilityView? = null,
    val drugInputError: String? = null,
    val dosageInputError: String? = null,
    val facilityInputError: String? = null,
    val prescriptionError: String? = null,
    val pendingOutboxCount: Int = 0,
    val isLoading: Boolean = false,
    val isSyncing: Boolean = false,
    val isSubmittingAction: Boolean = false,
    val statusBanner: String? = null
) {
    val poolReferrals: List<ReferralItem>
        get() = referrals.filter { item ->
            val routedId = routingByEncounter[item.encounterId]?.routedDoctorId
            !onlyAssignedToMe || routedId.equals(activeDoctorId, ignoreCase = true)
        }

    val filteredReferrals: List<ReferralItem>
        get() = poolReferrals.filter { item ->
            selectedTierFilter == null || (item.effectiveTier ?: item.initialTier) == selectedTierFilter
        }

    val directAssignedCount: Int
        get() = referrals.count { item ->
            routingByEncounter[item.encounterId]?.routedDoctorId.equals(activeDoctorId, ignoreCase = true)
        }

    val selectedTelemetry: CanonicalEncounterCbor?
        get() = selectedReferral?.encounterId?.let { encounterTelemetry[it] }
}

@HiltViewModel
class DoctorWorkbenchViewModel @Inject constructor(
    private val api: RuralVitalsApi,
    private val db: AppDatabase,
    private val outboxRepository: OutboxRepository,
    private val authRepository: AuthRepository,
    private val ordersStore: ClinicalOrdersStore,
    private val tokenStore: SessionTokenStore
) : ViewModel() {

    @OptIn(ExperimentalSerializationApi::class)
    private val cbor = Cbor { ignoreUnknownKeys = true }

    private val _uiState = MutableStateFlow(
        DoctorWorkbenchUiState(
            activeDoctorId = tokenStore.getCurrentSession()?.userId ?: "",
            doctorName = formatDoctorName(tokenStore.getCurrentSession()?.fullName ?: ""),
            bmdcRegNo = tokenStore.getCurrentSession()?.bmdcRegNo
        )
    )
    val uiState: StateFlow<DoctorWorkbenchUiState> = _uiState.asStateFlow()

    private var remoteCache: List<ReferralItem> = emptyList()
    private var localCache: List<ReferralItem> = emptyList()

    init {
        viewModelScope.launch {
            outboxRepository.observePendingCount().collectLatest { count ->
                _uiState.update { it.copy(pendingOutboxCount = count) }
            }
        }
        viewModelScope.launch {
            ordersStore.doctors.collectLatest { docs ->
                val selectable = docs.filterNot { it.doctorId.equals("POOL-ALL", ignoreCase = true) }
                _uiState.update { it.copy(availableDoctors = selectable) }
            }
        }
        viewModelScope.launch {
            ordersStore.routings.collectLatest { routingMap ->
                _uiState.update { it.copy(routingByEncounter = routingMap) }
                rebuildMergedQueue()
            }
        }
        viewModelScope.launch {
            ordersStore.prescriptions.collectLatest { rxList ->
                _uiState.update { it.copy(issuedPrescriptions = rxList) }
            }
        }
        viewModelScope.launch {
            db.encounterDao().observeAll().collectLatest { entities ->
                val decodedMap = mutableMapOf<String, CanonicalEncounterCbor>()
                val routingMap = ordersStore.routings.value
                localCache = entities.map { enc ->
                    if (!enc.cborPayloadB64.isNullOrBlank()) {
                        runCatching {
                            val bytes = Base64.decode(enc.cborPayloadB64, Base64.DEFAULT)
                            @OptIn(ExperimentalSerializationApi::class)
                            val parsed = cbor.decodeFromByteArray<CanonicalEncounterCbor>(bytes)
                            decodedMap[enc.encounterId] = parsed
                        }
                    }
                    val route = routingMap[enc.encounterId]
                    val displayPatient = route?.patientName
                        ?: enc.cardId?.let { "Patient $it" }
                        ?: "Walk-in Patient (${enc.encounterId.take(6)})"
                    val routeTag = route?.let { "Routed: ${it.routedDoctorId}" } ?: "Shared Pool"
                    val tier = runCatching { TriageTier.valueOf(enc.triageTier) }.getOrDefault(TriageTier.GREEN)
                    ReferralItem(
                        referralId = "LOCAL-${enc.encounterId.take(8)}",
                        encounterId = enc.encounterId,
                        patientId = enc.patientId ?: "WALK-IN",
                        patientFullName = displayPatient,
                        initialTier = tier,
                        effectiveTier = tier,
                        status = routeTag,
                        referredAt = enc.recordedAtRtc,
                        news2TotalScore = enc.news2TotalScore
                    )
                }
                _uiState.update { it.copy(encounterTelemetry = it.encounterTelemetry + decodedMap) }
                rebuildMergedQueue()
            }
        }
        loadFacilities()
        refreshReferrals()
    }

    fun logout(onLoggedOut: () -> Unit) {
        viewModelScope.launch {
            authRepository.logout()
            onLoggedOut()
        }
    }

    private suspend fun ensureLiveDoctorAuth(): Boolean {
        val existing = tokenStore.getAccessToken()
        return !existing.isNullOrBlank() && existing != "offline-local-session"
    }

    private val refreshMutex = Mutex()

    private suspend fun refreshDoctorSession(failedAccessToken: String? = null): Boolean =
        refreshMutex.withLock {
            val currentAccess = tokenStore.getAccessToken()
            if (!failedAccessToken.isNullOrBlank() && !currentAccess.isNullOrBlank() && currentAccess != failedAccessToken) {
                return@withLock true
            }
            val refreshToken = tokenStore.getRefreshToken()
                ?.takeIf { it.isNotBlank() && it != "offline-local-session" }
                ?: return@withLock false
            val response = runCatching { api.refresh(RefreshRequest(refreshToken = refreshToken)) }
                .getOrNull() ?: return@withLock false
            if (response.isSuccessful) {
                val payload = response.body()?.data
                val newAccess = payload?.accessToken?.ifBlank { payload.access_token.orEmpty() }.orEmpty()
                val newRefresh = payload?.refreshToken?.ifBlank { payload.refresh_token.orEmpty() }.orEmpty()
                if (newAccess.isNotBlank()) {
                    tokenStore.updateTokens(
                        accessToken = newAccess,
                        refreshToken = newRefresh.ifBlank { refreshToken }
                    )
                    return@withLock true
                }
            }
            if (response.code() == 401 || response.code() == 403) {
                tokenStore.clearSession()
            }
            false
        }

    private fun loadFacilities() {
        viewModelScope.launch {
            ensureLiveDoctorAuth()
            val facToken = tokenStore.getAccessToken()
            var res = runCatching { api.listFacilities() }.getOrNull()
            if (res?.code() == 401) {
                if (refreshDoctorSession(facToken)) {
                    res = runCatching { api.listFacilities() }.getOrNull()
                }
            }
            val facilities = res
                ?.takeIf { it.isSuccessful }
                ?.body()
                ?.data
                .orEmpty()
            _uiState.update { it.copy(availableFacilities = facilities) }
        }
    }

    fun onFacilitySelected(facility: FacilityView?) {
        _uiState.update {
            it.copy(
                selectedFacility = facility,
                targetFacilityInput = facility?.name ?: "",
                facilityInputError = null
            )
        }
    }

    private fun validatePrescriptionInputs(): Boolean {
        val state = _uiState.value
        val drug = state.prescriptionDrugInput.trim()
        val dose = state.prescriptionDosageInput.trim()
        var drugErr: String? = null
        var doseErr: String? = null
        if (drug.length < 2) drugErr = "Enter a valid medication (2+ characters)"
        if (dose.length < 2) doseErr = "Enter a valid dosage/frequency (2+ characters)"
        _uiState.update {
            it.copy(drugInputError = drugErr, dosageInputError = doseErr, prescriptionError = null)
        }
        return drugErr == null && doseErr == null
    }

    fun onDoctorIdSwitchInputChanged(value: String) {
        _uiState.update { it.copy(doctorIdSwitchInput = value) }
    }

    fun switchActiveDoctorById() {
        val raw = _uiState.value.doctorIdSwitchInput.trim()
        val matched = ordersStore.findOrRegisterDoctorById(raw) ?: return
        selectActiveDoctor(matched)
    }

    fun selectActiveDoctor(doctor: DoctorDirectoryEntry) {
        _uiState.update { state ->
            val updated = state.copy(
                activeDoctorId = doctor.doctorId,
                doctorName = formatDoctorName(doctor.fullName),
                doctorSpecialty = doctor.specialty,
                doctorIdSwitchInput = "",
                statusBanner = "Active doctor switched to ${formatDoctorName(doctor.fullName)} [${doctor.doctorId}]"
            )
            val nextFiltered = updated.filteredReferrals
            updated.copy(
                selectedReferral = updated.selectedReferral?.takeIf { sel ->
                    nextFiltered.any { it.encounterId == sel.encounterId }
                } ?: nextFiltered.firstOrNull()
            )
        }
    }

    fun selectTierFilter(tier: TriageTier?) {
        _uiState.update { state ->
            val updated = state.copy(selectedTierFilter = tier)
            val nextFiltered = updated.filteredReferrals
            updated.copy(
                selectedReferral = updated.selectedReferral?.takeIf { sel ->
                    nextFiltered.any { it.encounterId == sel.encounterId }
                } ?: nextFiltered.firstOrNull()
            )
        }
    }

    fun setOnlyAssignedToMe(assignedOnly: Boolean) {
        _uiState.update { state ->
            val updated = state.copy(onlyAssignedToMe = assignedOnly)
            val nextFiltered = updated.filteredReferrals
            updated.copy(
                selectedReferral = updated.selectedReferral?.takeIf { sel ->
                    nextFiltered.any { it.encounterId == sel.encounterId }
                } ?: nextFiltered.firstOrNull()
            )
        }
    }

    fun selectReferral(item: ReferralItem?) {
        _uiState.update {
            it.copy(
                selectedReferral = item,
                prescriptionDrugInput = "",
                prescriptionDosageInput = "",
                clinicalNoteInput = "",
                statusBanner = null
            )
        }
    }

    fun onPrescriptionDrugChanged(value: String) {
        _uiState.update { it.copy(prescriptionDrugInput = value, drugInputError = null, prescriptionError = null) }
    }

    fun onPrescriptionDosageChanged(value: String) {
        _uiState.update { it.copy(prescriptionDosageInput = value, dosageInputError = null, prescriptionError = null) }
    }

    fun applyQuickRxPreset(drug: String, sig: String) {
        _uiState.update {
            it.copy(
                prescriptionDrugInput = drug,
                prescriptionDosageInput = sig,
                drugInputError = null,
                dosageInputError = null,
                prescriptionError = null
            )
        }
    }

    fun onClinicalNoteChanged(value: String) {
        _uiState.update { it.copy(clinicalNoteInput = value) }
    }

    fun onTargetFacilityChanged(value: String) {
        _uiState.update { it.copy(targetFacilityInput = value) }
    }

    fun refreshReferrals() {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true) }

            val existing = tokenStore.getAccessToken()
            val hasLiveToken = !existing.isNullOrBlank() && existing != "offline-local-session"
            var response = if (hasLiveToken) {
                runCatching { api.listReferrals(status = null) }.getOrNull()
            } else {
                null
            }
            if (response?.code() == 401 && hasLiveToken) {
                if (refreshDoctorSession(existing)) {
                    response = runCatching { api.listReferrals(status = null) }.getOrNull()
                }
            }

            val fetched = response
                ?.takeIf { it.isSuccessful }
                ?.body()
                ?.data
                ?.map(::mapReferralView)
                .orEmpty()

            val errorBanner = when {
                !hasLiveToken -> "Sign in with doctor credentials to load remote referrals"
                response == null -> "Offline: unable to reach backend for referrals"
                response.code() == 401 -> "Session expired — please sign in again"
                !response.isSuccessful -> "Referral sync failed (HTTP ${response.code()})"
                else -> null
            }

            remoteCache = fetched
            _uiState.update { it.copy(isLoading = false, statusBanner = errorBanner ?: it.statusBanner) }
            rebuildMergedQueue()
        }
    }

    private fun rebuildMergedQueue() {
        val routingMap = ordersStore.routings.value
        val merged = (remoteCache + localCache).distinctBy { it.encounterId }.map { item ->
            val route = routingMap[item.encounterId]
            if (route != null) {
                val routeName = route.patientName.trim()
                val remoteName = item.patientFullName?.trim().orEmpty()
                val isRoutePlaceholder = routeName.isBlank() ||
                    routeName.startsWith("Walk-in", ignoreCase = true) ||
                    routeName.startsWith("Offline Card", ignoreCase = true)
                val isRemoteReal = remoteName.isNotBlank() &&
                    !remoteName.startsWith("Walk-in", ignoreCase = true) &&
                    !remoteName.startsWith("Offline Card", ignoreCase = true)
                val resolvedName = if (isRoutePlaceholder && isRemoteReal) {
                    remoteName
                } else {
                    routeName.ifBlank { item.patientFullName }
                }
                item.copy(
                    patientFullName = resolvedName,
                    status = "Routed: ${route.routedDoctorId}"
                )
            } else {
                item
            }
        }
        val sorted = sortByClinicalAcuity(merged)
        _uiState.update { state ->
            val updated = state.copy(referrals = sorted)
            val nextFiltered = updated.filteredReferrals
            updated.copy(
                selectedReferral = state.selectedReferral?.let { prev ->
                    nextFiltered.find { it.encounterId == prev.encounterId }
                } ?: nextFiltered.firstOrNull()
            )
        }
    }

    fun escalateOrIssueReferral() {
        val currentState = _uiState.value
        val target = currentState.selectedReferral ?: currentState.filteredReferrals.firstOrNull()
        if (target == null) {
            _uiState.update {
                it.copy(statusBanner = "Select a patient encounter from the queue above first.")
            }
            return
        }
        if (currentState.isSubmittingAction) return

        if (!validatePrescriptionInputs()) return

        val rxDrug = currentState.prescriptionDrugInput.trim()
        val rxDose = currentState.prescriptionDosageInput.trim()
        val rawNotes = currentState.clinicalNoteInput.trim()
        val docDisplay = formatDoctorName(currentState.doctorName)
        val baseNote = rawNotes.ifEmpty { "Reviewed by $docDisplay [${currentState.activeDoctorId}]" }
        val tierLabel = (target.effectiveTier ?: target.initialTier ?: TriageTier.GREEN).name

        val resolvedDrugTitle = rxDrug.ifEmpty { "Clinical Care Plan & Follow-Up" }
        val resolvedDosage = rxDose.ifEmpty { "Follow physician instructions" }
        val fullDisposition = "$baseNote | Rx: $resolvedDrugTitle ($resolvedDosage)"
        val toFacilityId = currentState.selectedFacility?.facility_id

        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    isSubmittingAction = true,
                    statusBanner = null,
                    drugInputError = null,
                    prescriptionError = null
                )
            }

            // Persist prescription to backend API
            var prescriptionRes: Response<ApiEnvelope<PrescriptionView>>? = null
            var rxLocalNote: String? = null
            val isEncounterUuid = runCatching { java.util.UUID.fromString(target.encounterId) }.isSuccess
            var matchedDrugId: String? = null
            var matchedGeneric: String? = null
            if (isEncounterUuid) {
                ensureLiveDoctorAuth()
                val searchToken = rxDrug.split(Regex("\\s+")).firstOrNull()?.takeIf { it.length >= 2 }
                var formularyRes = runCatching { api.listFormulary(search = searchToken, essentialOnly = false) }.getOrNull()
                if (formularyRes?.code() == 401) {
                    if (refreshDoctorSession()) {
                        formularyRes = runCatching { api.listFormulary(search = searchToken, essentialOnly = false) }.getOrNull()
                    }
                }
                var drugs = formularyRes?.takeIf { it.isSuccessful }?.body()?.data.orEmpty()
                if (drugs.isEmpty()) {
                    val fallbackRes = runCatching { api.listFormulary(search = null, essentialOnly = false) }.getOrNull()
                    drugs = fallbackRes?.takeIf { it.isSuccessful }?.body()?.data.orEmpty()
                }
                val matchedDrug = findMatchingFormularyDrug(rxDrug, drugs)
                matchedDrugId = matchedDrug?.drugId?.takeIf {
                    runCatching { java.util.UUID.fromString(it) }.isSuccess
                }
                matchedGeneric = matchedDrug?.genericName
                if (matchedDrugId == null) {
                    val errMsg = if (drugs.isEmpty()) {
                        "Could not verify \"$rxDrug\" against the formulary. Check connection and select a formulary drug."
                    } else {
                        "\"$rxDrug\" was not found in the formulary. Pick a formulary drug before submitting."
                    }
                    _uiState.update {
                        it.copy(
                            isSubmittingAction = false,
                            drugInputError = errMsg,
                            prescriptionError = errMsg,
                            statusBanner = errMsg
                        )
                    }
                    return@launch
                }
            }

            // Persist prescription/care plan locally only after formulary validation succeeds
            ordersStore.savePrescription(
                SavedPrescription(
                    encounterId = target.encounterId,
                    patientId = target.patientId,
                    patientName = target.patientFullName ?: "Patient",
                    doctorId = currentState.activeDoctorId,
                    doctorName = docDisplay,
                    drugAndStrength = resolvedDrugTitle,
                    dosageSig = resolvedDosage,
                    clinicalNotes = baseNote,
                    triageTier = tierLabel
                )
            )

            if (isEncounterUuid && matchedDrugId != null) {
                val lowerDrug = rxDrug.lowercase()
                val rxNotes = buildString {
                    append("Rx: ")
                    append(resolvedDrugTitle)
                    append(" (")
                    append(resolvedDosage)
                    append(")")
                    if (matchedGeneric != null && !lowerDrug.contains(matchedGeneric.lowercase())) {
                        append(" [formulary match: ")
                        append(matchedGeneric)
                        append("]")
                    }
                    append(" | ")
                    append(baseNote)
                }.take(3900)
                val dxTitle = rawNotes.ifEmpty { "Clinical Assessment & Telemedicine Review" }.take(190)
                val req = CreatePrescriptionRequest(
                    encounter_id = target.encounterId,
                    diagnosis = CreatePrescriptionDiagnosis(
                        icd10_code = "Z00.0",
                        diagnosis_title = if (dxTitle.length >= 2) dxTitle else "Clinical Assessment",
                        clinical_notes = baseNote.take(3900)
                    ),
                    items = listOf(
                        CreatePrescriptionItem(
                            drug_id = matchedDrugId,
                            dosage_schedule = resolvedDosage.take(64),
                            duration_days = 7,
                            quantity_dispensed = 7
                        )
                    ),
                    doctor_notes = rxNotes,
                    valid_days = 7
                )
                prescriptionRes = runCatching { api.createPrescription(req) }.getOrNull()
                if (prescriptionRes?.code() == 401) {
                    if (refreshDoctorSession()) {
                        prescriptionRes = runCatching { api.createPrescription(req) }.getOrNull()
                    }
                }
            } else if (!isEncounterUuid) {
                rxLocalNote = "Encounter pending sync (local ID)"
            }

            // Create referral on backend
            var referralRes: Response<ApiEnvelope<ReferralView>>? = null
            if (isEncounterUuid) {
                ensureLiveDoctorAuth()
                referralRes = runCatching {
                    api.createReferral(
                        CreateReferralRequest(
                            encounterId = target.encounterId,
                            toFacilityId = toFacilityId,
                            reason = fullDisposition.take(500).takeIf { it.length >= 3 }
                        )
                    )
                }.getOrNull()
                if (referralRes?.code() == 401) {
                    if (refreshDoctorSession()) {
                        referralRes = runCatching {
                            api.createReferral(
                                CreateReferralRequest(
                                    encounterId = target.encounterId,
                                    toFacilityId = toFacilityId,
                                    reason = fullDisposition.take(500).takeIf { it.length >= 3 }
                                )
                            )
                        }.getOrNull()
                    }
                }
            }

            val rxOk = prescriptionRes?.isSuccessful == true
            val refOk = referralRes?.isSuccessful == true
            val prefix = when {
                rxOk && refOk -> "Dispatched"
                rxOk || refOk -> "Partially dispatched"
                else -> "Saved locally"
            }
            val rxCode = prescriptionRes?.code()
            val refCode = referralRes?.code()
            val rxErrMsg = if (!rxOk) {
                val bodyErr = formatApiError(runCatching { prescriptionRes?.errorBody()?.string() }.getOrNull())
                when {
                    rxCode != null -> "Rx HTTP $rxCode" + (bodyErr?.let { ": $it" } ?: "")
                    rxLocalNote != null -> rxLocalNote
                    else -> "Rx offline"
                }
            } else null
            val refErrMsg = if (!refOk) {
                val bodyErr = formatApiError(runCatching { referralRes?.errorBody()?.string() }.getOrNull())
                when {
                    refCode != null -> "Referral HTTP $refCode" + (bodyErr?.let { ": $it" } ?: "")
                    !isEncounterUuid -> "Referral pending encounter sync"
                    else -> "Referral offline"
                }
            } else null
            val errors = listOfNotNull(rxErrMsg, refErrMsg)
            val detail = if (errors.isNotEmpty()) " (${errors.joinToString("; ")})" else ""
            _uiState.update {
                it.copy(
                    isSubmittingAction = false,
                    prescriptionDrugInput = "",
                    prescriptionDosageInput = "",
                    clinicalNoteInput = "",
                    selectedFacility = null,
                    targetFacilityInput = "",
                    statusBanner = "$prefix E-Rx ($resolvedDrugTitle) by $docDisplay [${currentState.activeDoctorId}]$detail - visible in Patient Portal",
                    prescriptionError = rxErrMsg
                )
            }
            if (refOk || rxOk) refreshReferrals()
        }
    }

    private fun formatApiError(rawBody: String?): String? {
        val text = rawBody?.trim().orEmpty()
        if (text.isEmpty()) return null
        val parsed = runCatching {
            val obj = org.json.JSONObject(text)
            val msg = obj.optString("message").trim()
            val details = obj.optJSONObject("meta")?.optJSONArray("details")
            val detailStr = if (details != null && details.length() > 0) {
                (0 until details.length()).mapNotNull { idx ->
                    val item = details.optJSONObject(idx) ?: return@mapNotNull null
                    val path = item.optString("path").trim()
                    val dMsg = item.optString("message").trim()
                    when {
                        path.isNotEmpty() && dMsg.isNotEmpty() -> "$path: $dMsg"
                        dMsg.isNotEmpty() -> dMsg
                        else -> null
                    }
                }.joinToString(", ")
            } else {
                ""
            }
            when {
                msg.isNotEmpty() && detailStr.isNotEmpty() -> "$msg ($detailStr)"
                detailStr.isNotEmpty() -> detailStr
                msg.isNotEmpty() -> msg
                else -> text
            }
        }.getOrDefault(text)
        return parsed.take(180)
    }
    fun triggerManualSync() {
        viewModelScope.launch {
            _uiState.update { it.copy(isSyncing = true) }
            outboxRepository.enqueueImmediateSync()
            outboxRepository.pullServerDeltas()
            if (_uiState.value.availableFacilities.isEmpty()) loadFacilities()
            refreshReferrals()
            _uiState.update { it.copy(isSyncing = false) }
        }
    }

    private fun formatDoctorName(raw: String): String {
        val trimmed = raw.trim()
        return if (trimmed.startsWith("Dr.", ignoreCase = true)) trimmed else "Dr. $trimmed"
    }

    private fun mapReferralView(view: ReferralView): ReferralItem {
        val patientObj = view.patient as? JsonObject
        val extractedName = patientObj?.get("fullName")?.jsonPrimitive?.contentOrNull
            ?: patientObj?.get("full_name")?.jsonPrimitive?.contentOrNull
        val initTier = view.initialTier?.let { raw ->
            runCatching { TriageTier.valueOf(raw.uppercase()) }.getOrNull()
        }
        val effTier = view.effectiveTier?.let { raw ->
            runCatching { TriageTier.valueOf(raw.uppercase()) }.getOrNull()
        } ?: initTier

        return ReferralItem(
            referralId = view.referralId ?: view.encounterId.orEmpty(),
            encounterId = view.encounterId.orEmpty(),
            patientId = view.patientId.orEmpty(),
            patientFullName = extractedName ?: "Patient ${view.patientId?.take(6).orEmpty()}",
            initialTier = initTier,
            effectiveTier = effTier,
            status = view.status ?: "PENDING",
            referredAt = view.referredAt,
            news2TotalScore = view.news2TotalScore
        )
    }

    private fun sortByClinicalAcuity(items: List<ReferralItem>): List<ReferralItem> {
        fun tierWeight(tier: TriageTier?): Int = when (tier) {
            TriageTier.RED -> 0
            TriageTier.YELLOW -> 1
            TriageTier.GREEN -> 2
            null -> 3
        }
        return items.sortedWith(
            compareBy<ReferralItem> { tierWeight(it.effectiveTier ?: it.initialTier) }
                .thenByDescending { it.news2TotalScore ?: -1 }
        )
    }

    companion object {
        internal fun findMatchingFormularyDrug(
            rxDrug: String,
            drugs: List<DrugFormularyView>
        ): DrugFormularyView? {
            val lowerDrug = rxDrug.trim().lowercase()
            if (lowerDrug.isEmpty()) return null
            val searchToken = lowerDrug.split(Regex("\\s+")).firstOrNull()?.takeIf { it.length >= 2 }
            return drugs.firstOrNull { d ->
                val gen = d.genericName?.lowercase().orEmpty()
                val brand = d.brandExample?.lowercase().orEmpty()
                (gen.isNotBlank() && (lowerDrug.contains(gen) || (searchToken != null && gen.contains(searchToken)))) ||
                    (brand.isNotBlank() && (lowerDrug.contains(brand) || (searchToken != null && brand.contains(searchToken))))
            }
        }
    }
}
