package org.ruralvitals.mobile.ui.chw

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.ruralvitals.mobile.data.hardware.BleLinkState
import org.ruralvitals.mobile.data.hardware.DualBleGattManager
import org.ruralvitals.mobile.data.hardware.NfcCardManager
import org.ruralvitals.mobile.data.hardware.NfcCardTapEvent
import org.ruralvitals.mobile.data.remote.RuralVitalsApi
import org.ruralvitals.mobile.data.local.ClinicalOrdersStore
import org.ruralvitals.mobile.data.local.DoctorDirectoryEntry
import org.ruralvitals.mobile.data.local.EncounterRoutingRecord
import org.ruralvitals.mobile.data.repository.OutboxRepository
import org.ruralvitals.mobile.data.security.SessionTokenStore
import org.ruralvitals.mobile.domain.model.News2Inputs
import org.ruralvitals.mobile.domain.model.VitalsFrame
import org.ruralvitals.mobile.domain.triage.DeterministicNews2Engine
import org.ruralvitals.mobile.domain.triage.TriageEvaluation
import java.time.Instant
import javax.inject.Inject

data class ChwTriageUiState(
    val chwDisplayName: String = "Community Caregiver",
    val facilityName: String = "Rural Community Clinic",
    val esp32State: BleLinkState = BleLinkState.DISCONNECTED,
    val bpCuffState: BleLinkState = BleLinkState.DISCONNECTED,
    val esp32MacInput: String = "AA:BB:CC:11:22:33",
    val bpMacInput: String = "AA:BB:CC:44:55:66",
    val boundCardUid: String = "",
    val patientId: String? = null,
    val patientName: String = "Walk-in Patient",
    val availableDoctors: List<DoctorDirectoryEntry> = emptyList(),
    val selectedDoctorId: String = "POOL-ALL",
    val doctorIdLookupInput: String = "",
    val showDoctorDirectory: Boolean = false,
    val isRegisteringPatient: Boolean = false,
    val regFullName: String = "",
    val regAgeSex: String = "",
    val regVillagePhone: String = "",
    val vitals: VitalsFrame = VitalsFrame(
        spo2Pct = 98,
        heartRateBpm = 76,
        bodyTempC = 36.8,
        systolicBpMmHg = 118,
        diastolicBpMmHg = 76,
        bpSource = "MANUAL_ENTRY",
        signalQualityIdx = 95,
        measuredAt = Instant.now().toString()
    ),
    val news2Inputs: News2Inputs = News2Inputs(
        respiratoryRateBpm = 16,
        supplementalOxygen = false,
        consciousnessAcvpu = "A"
    ),
    val liveEvaluation: TriageEvaluation,
    val pendingOutboxCount: Int = 0,
    val isSyncing: Boolean = false,
    val isSubmitting: Boolean = false,
    val isFetchingEsp32: Boolean = false,
    val statusBanner: String? = null,
    val lastCardWriteStatus: String? = null
)

@HiltViewModel
class ChwTriageViewModel @Inject constructor(
    private val bleManager: DualBleGattManager,
    private val nfcManager: NfcCardManager,
    private val news2Engine: DeterministicNews2Engine,
    private val outboxRepository: OutboxRepository,
    private val ordersStore: ClinicalOrdersStore,
    private val api: RuralVitalsApi,
    private val tokenStore: SessionTokenStore
) : ViewModel() {

    private val initialVitals = VitalsFrame(
        spo2Pct = 98,
        heartRateBpm = 76,
        bodyTempC = 36.8,
        systolicBpMmHg = 118,
        diastolicBpMmHg = 76,
        bpSource = "MANUAL_ENTRY",
        signalQualityIdx = 95,
        measuredAt = Instant.now().toString()
    )
    private val initialInputs = News2Inputs(
        respiratoryRateBpm = 16,
        supplementalOxygen = false,
        consciousnessAcvpu = "A"
    )

    private val _uiState = MutableStateFlow(
        ChwTriageUiState(
            chwDisplayName = tokenStore.getCurrentSession()?.fullName ?: "Community Caregiver",
            facilityName = tokenStore.getCurrentSession()?.facilityName ?: "Rural Community Clinic",
            vitals = initialVitals,
            news2Inputs = initialInputs,
            liveEvaluation = news2Engine.evaluate(initialVitals, initialInputs)
        )
    )
    val uiState: StateFlow<ChwTriageUiState> = _uiState.asStateFlow()

    init {
        viewModelScope.launch {
            bleManager.esp32State.collectLatest { state ->
                _uiState.update { it.copy(esp32State = state) }
            }
        }
        viewModelScope.launch {
            bleManager.bpCuffState.collectLatest { state ->
                _uiState.update { it.copy(bpCuffState = state) }
            }
        }
        viewModelScope.launch {
            bleManager.liveVitals.collectLatest { frame ->
                if (frame != null) {
                    updateVitals(frame)
                }
            }
        }
        viewModelScope.launch {
            ordersStore.doctors.collectLatest { docs ->
                _uiState.update { it.copy(availableDoctors = docs) }
            }
        }
        viewModelScope.launch {
            outboxRepository.observePendingCount().collectLatest { count ->
                _uiState.update { it.copy(pendingOutboxCount = count) }
            }
        }
        viewModelScope.launch {
            nfcManager.cardTapEvents.collectLatest { event ->
                handleNfcTap(event)
            }
        }
    }

    fun onEsp32MacChanged(mac: String) {
        _uiState.update { it.copy(esp32MacInput = mac) }
    }

    fun onBpMacChanged(mac: String) {
        _uiState.update { it.copy(bpMacInput = mac) }
    }

    fun connectPeripherals() {
        val current = _uiState.value
        if (current.esp32MacInput.isNotBlank()) {
            bleManager.connect(current.esp32MacInput.trim(), isBpCuff = false)
        }
        if (current.bpMacInput.isNotBlank()) {
            bleManager.connect(current.bpMacInput.trim(), isBpCuff = true)
        }
    }

    fun disconnectPeripherals() {
        bleManager.disconnectAll()
    }

    fun applyClinicalPreset(criticalRed: Boolean) {
        val frame = if (criticalRed) {
            VitalsFrame(
                spo2Pct = 89,
                heartRateBpm = 134,
                bodyTempC = 39.2,
                systolicBpMmHg = 86,
                diastolicBpMmHg = 54,
                bpSource = "BLE_SIM_CRITICAL",
                signalQualityIdx = 96,
                measuredAt = Instant.now().toString()
            )
        } else {
            VitalsFrame(
                spo2Pct = 98,
                heartRateBpm = 76,
                bodyTempC = 36.8,
                systolicBpMmHg = 118,
                diastolicBpMmHg = 76,
                bpSource = "BLE_SIM_NORMAL",
                signalQualityIdx = 98,
                measuredAt = Instant.now().toString()
            )
        }
        bleManager.injectSimulatedFrame(frame)
        if (criticalRed) {
            updateNews2Inputs(_uiState.value.news2Inputs.copy(respiratoryRateBpm = 26, supplementalOxygen = true))
        } else {
            updateNews2Inputs(_uiState.value.news2Inputs.copy(respiratoryRateBpm = 16, supplementalOxygen = false, consciousnessAcvpu = "A"))
        }
    }


    fun togglePatientRegistration() {
        _uiState.update { it.copy(isRegisteringPatient = !it.isRegisteringPatient) }
    }

    fun onRegFullNameChanged(v: String) { _uiState.update { it.copy(regFullName = v) } }
    fun onRegAgeSexChanged(v: String) { _uiState.update { it.copy(regAgeSex = v) } }
    fun onRegVillagePhoneChanged(v: String) { _uiState.update { it.copy(regVillagePhone = v) } }

    fun saveWalkInPatient() {
        val name = _uiState.value.regFullName.trim()
        if (name.isEmpty()) return
        val demo = _uiState.value.regAgeSex.trim()
        val contact = _uiState.value.regVillagePhone.trim()
        val label = listOfNotNull(
            name,
            demo.takeIf { it.isNotEmpty() },
            contact.takeIf { it.isNotEmpty() }
        ).joinToString(" • ")
        val generatedId = "PT-" + (System.currentTimeMillis() % 100000).toString().padStart(5, '0')
        _uiState.update {
            it.copy(
                patientId = generatedId,
                patientName = label,
                boundCardUid = contact.ifEmpty { generatedId },
                isRegisteringPatient = false,
                regFullName = "",
                regAgeSex = "",
                regVillagePhone = "",
                statusBanner = "Bound walk-in patient: $label ($generatedId)"
            )
        }
    }



    fun onDoctorIdLookupChanged(value: String) {
        _uiState.update { it.copy(doctorIdLookupInput = value) }
    }

    fun toggleDoctorDirectory() {
        _uiState.update { it.copy(showDoctorDirectory = !it.showDoctorDirectory) }
    }

    fun switchDoctorById() {
        val raw = _uiState.value.doctorIdLookupInput.trim()
        val matched = ordersStore.findOrRegisterDoctorById(raw) ?: return
        _uiState.update {
            it.copy(
                selectedDoctorId = matched.doctorId,
                doctorIdLookupInput = "",
                statusBanner = "Switched target physician to ${matched.fullName} (ID: ${matched.doctorId})"
            )
        }
    }

    fun selectTargetDoctor(doctorId: String) {
        _uiState.update { it.copy(selectedDoctorId = doctorId) }
    }

    fun onCardUidChanged(uid: String) {
        _uiState.update { it.copy(boundCardUid = uid.uppercase()) }
    }

    fun lookupPatientByCardUid() {
        val uid = _uiState.value.boundCardUid.trim()
        if (uid.isEmpty()) return
        viewModelScope.launch {
            val res = runCatching { api.listPatients(cardUid = uid) }.getOrNull()
            val match = res?.body()?.data?.data?.firstOrNull()
            if (match != null) {
                _uiState.update {
                    it.copy(
                        patientId = match.patientId,
                        patientName = match.fullName,
                        statusBanner = "Linked patient: ${match.fullName}"
                    )
                }
            } else {
                _uiState.update {
                    it.copy(
                        patientId = null,
                        patientName = "Offline Card ($uid)",
                        statusBanner = "Offline mode: Encounter will bind to card UID $uid"
                    )
                }
            }
        }
    }

    private fun handleNfcTap(event: NfcCardTapEvent) {
        val uid = event.uidHex.ifBlank { "NFC-TAG" }
        _uiState.update {
            it.copy(
                boundCardUid = uid,
                statusBanner = "NFC card detected ($uid) • ${event.payloadBytes.size}B NDEF read"
            )
        }
        lookupPatientByCardUid()
    }

    fun updateSpo2(delta: Int) {
        val v = _uiState.value.vitals
        updateVitals(v.copy(spo2Pct = (v.spo2Pct + delta).coerceIn(50, 100), measuredAt = Instant.now().toString()))
    }

    fun updateHeartRate(delta: Int) {
        val v = _uiState.value.vitals
        updateVitals(v.copy(heartRateBpm = (v.heartRateBpm + delta).coerceIn(25, 240), measuredAt = Instant.now().toString()))
    }

    fun updateSystolicBp(delta: Int) {
        val v = _uiState.value.vitals
        updateVitals(v.copy(systolicBpMmHg = (v.systolicBpMmHg + delta).coerceIn(50, 250), measuredAt = Instant.now().toString()))
    }

    fun updateBodyTemp(delta: Double) {
        val v = _uiState.value.vitals
        val rounded = kotlin.math.round((v.bodyTempC + delta).coerceIn(32.0, 43.0) * 10.0) / 10.0
        updateVitals(v.copy(bodyTempC = rounded, measuredAt = Instant.now().toString()))
    }

    fun updateRespiratoryRate(delta: Int) {
        val curr = _uiState.value.news2Inputs
        updateNews2Inputs(curr.copy(respiratoryRateBpm = (curr.respiratoryRateBpm + delta).coerceIn(4, 60)))
    }

    fun toggleSupplementalOxygen(enabled: Boolean) {
        updateNews2Inputs(_uiState.value.news2Inputs.copy(supplementalOxygen = enabled))
    }

    fun setAcvpu(level: String) {
        updateNews2Inputs(_uiState.value.news2Inputs.copy(consciousnessAcvpu = level))
    }

    private fun updateVitals(frame: VitalsFrame) {
        val eval = news2Engine.evaluate(frame, _uiState.value.news2Inputs)
        _uiState.update { it.copy(vitals = frame, liveEvaluation = eval) }
    }

    private fun updateNews2Inputs(inputs: News2Inputs) {
        val eval = news2Engine.evaluate(_uiState.value.vitals, inputs)
        _uiState.update { it.copy(news2Inputs = inputs, liveEvaluation = eval) }
    }

    fun recordAndEnqueueEncounter() {
        val current = _uiState.value
        if (current.isSubmitting) return

        viewModelScope.launch {
            _uiState.update { it.copy(isSubmitting = true, statusBanner = null, lastCardWriteStatus = null) }
            val result = outboxRepository.recordAndEnqueueEncounter(
                patientId = current.patientId,
                cardId = current.boundCardUid.takeIf { it.isNotBlank() },
                vitals = current.vitals,
                inputs = current.news2Inputs
            )

            val docEntry = current.availableDoctors.find { it.doctorId == current.selectedDoctorId }
            val routedDocName = docEntry?.fullName ?: "Shared Doctor Pool"
            val routedDocId = docEntry?.doctorId ?: "POOL-ALL"
            val routedSpec = docEntry?.specialty ?: "All Specialties"
            ordersStore.saveEncounterRouting(
                EncounterRoutingRecord(
                    encounterId = result.entity.encounterId,
                    patientId = current.patientId ?: "WALK-IN",
                    patientName = current.patientName,
                    routedDoctorId = routedDocId,
                    routedDoctorName = routedDocName,
                    routedSpecialty = routedSpec
                )
            )
            _uiState.update {
                it.copy(
                    isSubmitting = false,
                    statusBanner = "Signed & routed to $routedDocName [$routedDocId] • ${result.evaluation.tier.name} (${result.entity.encounterId.take(8)})"
                )
            }
        }
    }

    fun fetchEsp32SignedRecord() {
        val current = _uiState.value
        if (current.isFetchingEsp32) return
        val patientId = current.patientId
        if (patientId.isNullOrBlank() || runCatching { java.util.UUID.fromString(patientId) }.isFailure) {
            _uiState.update {
                it.copy(statusBanner = "ESP32 fetch needs a linked patient UUID (lookup by card first; walk-in PT- ids are not UUIDs)")
            }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isFetchingEsp32 = true, statusBanner = "Fetching signed record from ESP32 (0xFFE7)...") }
            try {
                val session = tokenStore.getCurrentSession()
                val rulesetId = outboxRepository.getActiveRulesetId()
                    ?: runCatching { api.getRuleset().body()?.data?.rulesetId }.getOrNull()
                val entity = bleManager.fetchEsp32SignedRecord(
                    patientId = patientId,
                    chwUserId = session?.userId,
                    facilityId = session?.facilityId,
                    rulesetId = rulesetId,
                    inputs = current.news2Inputs,
                    systolicBpMmHg = current.vitals.systolicBpMmHg,
                    diastolicBpMmHg = current.vitals.diastolicBpMmHg
                )
                _uiState.update {
                    it.copy(
                        isFetchingEsp32 = false,
                        statusBanner = "ESP32 signed encounter ${entity.encounterId.take(8)} queued in outbox; will upload + Ack (0xFFEF) on backend acceptance"
                    )
                }
            } catch (e: Exception) {
                _uiState.update {
                    it.copy(isFetchingEsp32 = false, statusBanner = "ESP32 fetch failed: ${e.message}")
                }
            }
        }
    }

    fun triggerManualSync() {
        viewModelScope.launch {
            _uiState.update { it.copy(isSyncing = true) }
            outboxRepository.enqueueImmediateSync()
            outboxRepository.pullServerDeltas()
            _uiState.update { it.copy(isSyncing = false) }
        }
    }
}
