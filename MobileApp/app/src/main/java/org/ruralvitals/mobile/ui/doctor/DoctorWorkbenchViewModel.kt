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
import org.ruralvitals.mobile.data.remote.CreateReferralRequest
import org.ruralvitals.mobile.data.remote.LoginRequest
import org.ruralvitals.mobile.data.security.ClinicalRole
import org.ruralvitals.mobile.data.security.UserSession
import org.ruralvitals.mobile.data.remote.ReferralView
import org.ruralvitals.mobile.data.remote.RuralVitalsApi
import org.ruralvitals.mobile.data.repository.OutboxRepository
import org.ruralvitals.mobile.data.security.SessionTokenStore
import org.ruralvitals.mobile.domain.model.ReferralItem
import org.ruralvitals.mobile.domain.model.TriageTier
import javax.inject.Inject

data class DoctorWorkbenchUiState(
    val activeDoctorId: String = "DOC-101",
    val doctorName: String = "Dr. A. Rahman",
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
    val pendingOutboxCount: Int = 0,
    val isLoading: Boolean = false,
    val isSyncing: Boolean = false,
    val isSubmittingAction: Boolean = false,
    val statusBanner: String? = null
) {
    val filteredReferrals: List<ReferralItem>
        get() = referrals.filter { item ->
            val tierOk = selectedTierFilter == null || (item.effectiveTier ?: item.initialTier) == selectedTierFilter
            val routedId = routingByEncounter[item.encounterId]?.routedDoctorId
            val poolOk = !onlyAssignedToMe || routedId.equals(activeDoctorId, ignoreCase = true)
            tierOk && poolOk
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
    private val ordersStore: ClinicalOrdersStore,
    private val tokenStore: SessionTokenStore
) : ViewModel() {

    @OptIn(ExperimentalSerializationApi::class)
    private val cbor = Cbor { ignoreUnknownKeys = true }

    private val _uiState = MutableStateFlow(
        DoctorWorkbenchUiState(
            activeDoctorId = "DOC-101",
            doctorName = formatDoctorName(tokenStore.getCurrentSession()?.fullName ?: "Dr. A. Rahman"),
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
            db.encounterDao().observeUnsynced().collectLatest { entities ->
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
        refreshReferrals()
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
        _uiState.update { it.copy(prescriptionDrugInput = value) }
    }

    fun onPrescriptionDosageChanged(value: String) {
        _uiState.update { it.copy(prescriptionDosageInput = value) }
    }

    fun applyQuickRxPreset(drug: String, sig: String) {
        _uiState.update {
            it.copy(
                prescriptionDrugInput = drug,
                prescriptionDosageInput = sig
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

            suspend fun ensureLiveDoctorToken(): Boolean {
                val existing = tokenStore.getAccessToken()
                if (!existing.isNullOrBlank() && existing != "offline-local-session") return true
                val loginRes = runCatching {
                    api.login(
                        LoginRequest(
                            identifier = "dr.rahman",
                            username = "dr.rahman",
                            password = "change_me_seed_doctor_password"
                        )
                    )
                }.getOrNull()
                val loginBody = loginRes?.takeIf { it.isSuccessful }?.body()?.data ?: return false
                val token = loginBody.accessToken.ifBlank { loginBody.access_token.orEmpty() }
                if (token.isBlank()) return false
                val u = loginBody.user
                tokenStore.saveSession(
                    UserSession(
                        userId = u?.userId ?: "doc-local-01",
                        username = u?.username ?: "dr.rahman",
                        fullName = u?.fullName ?: "Dr. A. Rahman",
                        role = ClinicalRole.DOCTOR,
                        facilityId = u?.facilityId,
                        facilityName = u?.facilityName,
                        bmdcRegNo = tokenStore.getCurrentSession()?.bmdcRegNo ?: "BMDC-A-54321",
                        accessToken = token,
                        refreshToken = loginBody.refreshToken.ifBlank { loginBody.refresh_token.orEmpty() },
                        lastAuthenticatedAtMillis = System.currentTimeMillis(),
                        enrolledDeviceId = tokenStore.getEnrolledDeviceId()
                    )
                )
                return true
            }

            ensureLiveDoctorToken()
            var response = runCatching { api.listReferrals(status = null) }.getOrNull()
            if (response?.code() == 401) {
                tokenStore.clearSession()
                if (ensureLiveDoctorToken()) {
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
                response == null -> "Offline: unable to reach backend for referrals"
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
                item.copy(
                    patientFullName = route.patientName,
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

        val rxDrug = currentState.prescriptionDrugInput.trim()
        val rxDose = currentState.prescriptionDosageInput.trim()
        val rawNotes = currentState.clinicalNoteInput.trim()
        val docDisplay = formatDoctorName(currentState.doctorName)
        val baseNote = rawNotes.ifEmpty { "Reviewed by $docDisplay [${currentState.activeDoctorId}]" }
        val tierLabel = (target.effectiveTier ?: target.initialTier ?: TriageTier.GREEN).name

        // Always persist prescription/care plan so the patient can view it in Patient Portal
        val resolvedDrugTitle = rxDrug.ifEmpty { "Clinical Care Plan & Follow-Up" }
        val resolvedDosage = rxDose.ifEmpty { "Follow physician instructions" }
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

        val fullDisposition = "$baseNote | Rx: $resolvedDrugTitle ($resolvedDosage)"
        val toFacility = currentState.targetFacilityInput.trim().takeIf { it.isNotEmpty() }

        viewModelScope.launch {
            _uiState.update { it.copy(isSubmittingAction = true, statusBanner = null) }
            val res = runCatching {
                api.createReferral(
                    CreateReferralRequest(
                        encounterId = target.encounterId,
                        toFacilityId = toFacility,
                        reason = fullDisposition
                    )
                )
            }.getOrNull()

            val prefix = if (res?.isSuccessful == true) "Dispatched" else "Saved"
            _uiState.update {
                it.copy(
                    isSubmittingAction = false,
                    prescriptionDrugInput = "",
                    prescriptionDosageInput = "",
                    clinicalNoteInput = "",
                    statusBanner = "$prefix E-Rx ($resolvedDrugTitle) by $docDisplay [${currentState.activeDoctorId}] — visible in Patient Portal"
                )
            }
            if (res?.isSuccessful == true) refreshReferrals()
        }
    }

    fun triggerManualSync() {
        viewModelScope.launch {
            _uiState.update { it.copy(isSyncing = true) }
            outboxRepository.enqueueImmediateSync()
            outboxRepository.pullServerDeltas()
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
}
