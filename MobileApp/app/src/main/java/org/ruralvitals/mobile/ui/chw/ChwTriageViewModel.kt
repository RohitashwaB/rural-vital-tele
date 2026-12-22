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
import org.ruralvitals.mobile.data.hardware.BleSensorRole
import org.ruralvitals.mobile.data.hardware.DualBleGattManager
import org.ruralvitals.mobile.data.hardware.EcgStatus
import org.ruralvitals.mobile.data.hardware.NfcCardManager
import org.ruralvitals.mobile.data.hardware.NfcCardTapEvent
import org.ruralvitals.mobile.data.remote.RuralVitalsApi
import org.ruralvitals.mobile.data.local.ClinicalOrdersStore
import org.ruralvitals.mobile.data.local.DoctorDirectoryEntry
import org.ruralvitals.mobile.data.local.EncounterRoutingRecord
import org.ruralvitals.mobile.data.repository.AuthRepository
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
    val esp32DeviceLabel: String? = null,
    val bpCuffDeviceLabel: String? = null,
    val bleStatusDetail: String? = null,
    val esp32MacInput: String = "B0:3F:D3:5C:43:1A",
    val bpMacInput: String = "",
    val boundCardUid: String = "",
    val patientId: String? = null,
    val patientName: String = "Walk-in Patient",
    val walkInFullName: String? = null,
    val walkInPhone: String? = null,
    val walkInSex: String? = null,
    val walkInAge: Int? = null,
    val walkInVillage: String? = null,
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
    val ecgStatus: EcgStatus? = null,
    val isSimulatedVitals: Boolean = false,
    val glucoseMgDl: Int? = null,
    val pendingOutboxCount: Int = 0,
    val quarantinedCount: Int = 0,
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
    private val authRepository: AuthRepository,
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

    private var manualBpOverridden: Boolean = false
    private var lastFrameInjectedSim: Boolean = false
    private var hrFromEcg: Boolean = false

    val ecgRingBuffer get() = bleManager.ecgRingBuffer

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
            bleManager.esp32DeviceLabel.collectLatest { label ->
                _uiState.update { it.copy(esp32DeviceLabel = label) }
            }
        }
        viewModelScope.launch {
            bleManager.bpCuffDeviceLabel.collectLatest { label ->
                _uiState.update { it.copy(bpCuffDeviceLabel = label) }
            }
        }
        viewModelScope.launch {
            bleManager.lastBleEvent.collectLatest { msg ->
                _uiState.update { it.copy(bleStatusDetail = msg) }
            }
        }
        viewModelScope.launch {
            bleManager.liveVitals.collectLatest { frame ->
                if (frame != null) {
                    val isSim = lastFrameInjectedSim || frame.bpSource.startsWith("BLE_SIM_")
                    lastFrameInjectedSim = false
                    val hasBleBp = frame.systolicBpMmHg > 0 && frame.diastolicBpMmHg > 0
                    val merged = if (hasBleBp) {
                        if (!isSim) manualBpOverridden = false
                        frame
                    } else {
                        val prev = _uiState.value.vitals
                        frame.copy(
                            systolicBpMmHg = prev.systolicBpMmHg,
                            diastolicBpMmHg = prev.diastolicBpMmHg,
                            bpSource = if (prev.bpSource == "MANUAL_ENTRY") frame.bpSource else prev.bpSource
                        )
                    }
                    _uiState.update { it.copy(isSimulatedVitals = isSim) }
                    updateVitals(merged)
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
            outboxRepository.observeQuarantinedCount().collectLatest { qCount ->
                _uiState.update { it.copy(quarantinedCount = qCount) }
            }
        }
        viewModelScope.launch {
            bleManager.ecgStatus.collectLatest { st ->
                val prevSt = _uiState.value.ecgStatus
                _uiState.update { it.copy(ecgStatus = st) }
                val curr = _uiState.value
                if (st != null && !curr.isSimulatedVitals && curr.esp32State == BleLinkState.READY) {
                    if (!st.leadsOff && !st.settling && st.ecgHrBpm in 30..220) {
                        hrFromEcg = true
                        updateVitals(curr.vitals.copy(heartRateBpm = st.ecgHrBpm))
                    } else if ((st.leadsOff || st.settling) &&
                        (hrFromEcg || (prevSt != null && !prevSt.leadsOff && !prevSt.settling))
                    ) {
                        hrFromEcg = false
                        updateVitals(curr.vitals.copy(heartRateBpm = 0))
                    }
                }
            }
        }
        viewModelScope.launch {
            bleManager.glucoseMgDl.collectLatest { mg ->
                if (mg != null) {
                    _uiState.update { it.copy(glucoseMgDl = mg) }
                }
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

    fun connectSensor(name: String, macAddress: String, role: BleSensorRole) {
        val cleanMac = macAddress.trim().uppercase()
        if (cleanMac.isBlank()) return
        when (role) {
            BleSensorRole.BP_CUFF -> _uiState.update { it.copy(bpMacInput = cleanMac) }
            BleSensorRole.ESP32 -> _uiState.update { it.copy(esp32MacInput = cleanMac) }
            BleSensorRole.PULSE_OX, BleSensorRole.GLUCOMETER -> {}
        }
        bleManager.connect(cleanMac, role = role, deviceName = name)
    }

    init {
        viewModelScope.launch {
            tokenStore.sessionFlow.collect { session ->
                if (session != null) {
                    _uiState.update { state ->
                        state.copy(
                            chwDisplayName = session.fullName.ifBlank { state.chwDisplayName },
                            facilityName = session.facilityName?.takeIf { it.isNotBlank() } ?: state.facilityName
                        )
                    }
                }
            }
        }
    }

    fun reconnectEsp32() {
        val fallback = _uiState.value.esp32MacInput.trim()
        if (!bleManager.reconnectEsp32(fallback)) {
            _uiState.update { it.copy(statusBanner = "No ESP32 MAC configured — tap Pair BLE") }
        }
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
        manualBpOverridden = false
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
        manualBpOverridden = true
        lastFrameInjectedSim = true
        _uiState.update { it.copy(isSimulatedVitals = true) }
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
        val parsedAge = Regex("""\d{1,3}""").find(demo)?.value?.toIntOrNull()?.takeIf { it in 0..125 }
        val normalizedDemo = demo.uppercase()
        val parsedSex = when {
            Regex("""\bFEMALE\b""").containsMatchIn(normalizedDemo) ||
                Regex("""(?<![A-Z])F(?![A-Z])""").containsMatchIn(normalizedDemo) -> "FEMALE"
            Regex("""\bMALE\b""").containsMatchIn(normalizedDemo) ||
                Regex("""(?<![A-Z])M(?![A-Z])""").containsMatchIn(normalizedDemo) -> "MALE"
            Regex("""\bOTHER\b""").containsMatchIn(normalizedDemo) ||
                Regex("""(?<![A-Z])O(?![A-Z])""").containsMatchIn(normalizedDemo) -> "OTHER"
            else -> "UNKNOWN"
        }
        val parts = contact.split("/", ",").map { it.trim() }.filter { it.isNotEmpty() }
        val bdPhoneRegex = Regex("""(?:\+?88)?01[3-9]\d{8}""")
        val phonePart = parts.firstOrNull { bdPhoneRegex.matches(it.replace(Regex("""[\s-]"""), "")) }
            ?.replace(Regex("""[\s-]"""), "")
        val villagePart = parts.firstOrNull { it.replace(Regex("""[\s-]"""), "") != phonePart }
        val label = listOfNotNull(
            name,
            demo.takeIf { it.isNotEmpty() },
            contact.takeIf { it.isNotEmpty() }
        ).joinToString(" | ")
        val generatedId = java.util.UUID.randomUUID().toString()
        _uiState.update {
            it.copy(
                patientId = generatedId,
                patientName = label,
                walkInFullName = name,
                walkInPhone = phonePart,
                walkInSex = parsedSex,
                walkInAge = parsedAge,
                walkInVillage = villagePart,
                boundCardUid = "",
                isRegisteringPatient = false,
                regFullName = "",
                regAgeSex = "",
                regVillagePhone = "",
                statusBanner = "Bound walk-in patient: $label"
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
        val query = _uiState.value.boundCardUid.trim()
        if (query.isEmpty()) return
        viewModelScope.launch {
            val allRes = runCatching { api.listPatients(cardUid = null) }.getOrNull()
            val allPatients = allRes?.body()?.data.orEmpty()
            val normalizedPhone = if (query.startsWith("01")) "+88$query" else query
            val match = allPatients.firstOrNull { p ->
                p.patientId.equals(query, ignoreCase = true) ||
                    p.phoneE164.equals(normalizedPhone, ignoreCase = true)
            } ?: runCatching { api.listPatients(cardUid = query) }.getOrNull()?.body()?.data?.firstOrNull()

            if (match != null) {
                _uiState.update {
                    it.copy(
                        patientId = match.patientId,
                        patientName = match.fullName,
                        statusBanner = "Linked patient: ${match.fullName}"
                    )
                }
            } else if (runCatching { java.util.UUID.fromString(query) }.isSuccess) {
                _uiState.update {
                    it.copy(
                        patientId = query,
                        patientName = "Patient (${query.take(6)})",
                        statusBanner = "Bound patient UUID: $query"
                    )
                }
            } else {
                val generatedUuid = java.util.UUID.nameUUIDFromBytes("rvt:$normalizedPhone".toByteArray()).toString()
                _uiState.update {
                    it.copy(
                        patientId = generatedUuid,
                        patientName = "Walk-In ($query)",
                        walkInFullName = null,
                        walkInPhone = normalizedPhone.takeIf { p -> p.isNotEmpty() },
                        walkInSex = null,
                        walkInAge = null,
                        walkInVillage = null,
                        statusBanner = "Bound new patient ID for $query"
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
        _uiState.update { it.copy(isSimulatedVitals = true) }
        updateVitals(v.copy(spo2Pct = (v.spo2Pct + delta).coerceIn(50, 100), measuredAt = Instant.now().toString()))
    }

    fun updateHeartRate(delta: Int) {
        val v = _uiState.value.vitals
        val base = if (v.heartRateBpm > 0) v.heartRateBpm else 76
        _uiState.update { it.copy(isSimulatedVitals = true) }
        updateVitals(v.copy(heartRateBpm = (base + delta).coerceIn(25, 240), measuredAt = Instant.now().toString()))
    }

    fun updateSystolicBp(delta: Int) {
        manualBpOverridden = true
        val v = _uiState.value.vitals
        updateVitals(
            v.copy(
                systolicBpMmHg = (v.systolicBpMmHg + delta).coerceIn(50, 250),
                bpSource = "MANUAL_ENTRY",
                measuredAt = Instant.now().toString()
            )
        )
    }

    fun updateBodyTemp(delta: Double) {
        val v = _uiState.value.vitals
        val base = if (v.bodyTempC > 0.0) v.bodyTempC else 36.8
        _uiState.update { it.copy(isSimulatedVitals = true) }
        val rounded = kotlin.math.round((base + delta).coerceIn(32.0, 43.0) * 10.0) / 10.0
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
            val hasExplicitPatient = !current.patientId.isNullOrBlank()
            val resolvedPatientId = current.patientId ?: java.util.UUID.randomUUID().toString()
            val resolvedPatientName = if (hasExplicitPatient) {
                current.walkInFullName ?: current.patientName
            } else {
                ordersStore.nextDefaultPatientLabel()
            }
            val result = outboxRepository.recordAndEnqueueEncounter(
                patientId = resolvedPatientId,
                cardId = current.boundCardUid.takeIf { it.isNotBlank() },
                vitals = current.vitals,
                inputs = current.news2Inputs,
                patientName = resolvedPatientName,
                patientPhone = current.walkInPhone,
                patientSex = current.walkInSex,
                patientAge = current.walkInAge,
                villageName = current.walkInVillage
            )

            val docEntry = current.availableDoctors.find { it.doctorId == current.selectedDoctorId }
            val routedDocName = docEntry?.fullName ?: "Shared Doctor Pool"
            val routedDocId = docEntry?.doctorId ?: "POOL-ALL"
            val routedSpec = docEntry?.specialty ?: "All Specialties"
            ordersStore.saveEncounterRouting(
                EncounterRoutingRecord(
                    encounterId = result.entity.encounterId,
                    patientId = resolvedPatientId,
                    patientName = resolvedPatientName,
                    routedDoctorId = routedDocId,
                    routedDoctorName = routedDocName,
                    routedSpecialty = routedSpec
                )
            )
            _uiState.update {
                it.copy(
                    isSubmitting = false,
                    statusBanner = "Signed ($resolvedPatientName) & routed to $routedDocName [$routedDocId] • ${result.evaluation.tier.name} (${result.entity.encounterId.take(8)})"
                )
            }
        }
    }

    fun fetchEsp32SignedRecord() {
        val current = _uiState.value
        if (current.isFetchingEsp32) return
        val resolvedPatientId = resolvePatientUuidForEsp32(
            linkedPatientId = current.patientId,
            cardOrLookupInput = current.boundCardUid,
            fallbackLabel = current.patientName
        )
        viewModelScope.launch {
            _uiState.update { it.copy(isFetchingEsp32 = true, statusBanner = "Fetching signed record from ESP32 (0xFFE7)...") }
            try {
                val session = tokenStore.getCurrentSession()
                val rulesetId = outboxRepository.getActiveRulesetId()
                    ?: runCatching { api.getRuleset().body()?.data?.rulesetId }.getOrNull()
                val entity = bleManager.fetchEsp32SignedRecord(
                    patientId = resolvedPatientId,
                    chwUserId = session?.userId,
                    facilityId = session?.facilityId,
                    rulesetId = rulesetId,
                    inputs = current.news2Inputs,
                    systolicBpMmHg = current.vitals.systolicBpMmHg,
                    diastolicBpMmHg = current.vitals.diastolicBpMmHg,
                    manualBpOverride = manualBpOverridden,
                    glucoseMgDl = current.glucoseMgDl,
                    fallbackEsp32Mac = current.esp32MacInput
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

    companion object {
        /**
         * Resolves a valid 16-byte UUID string for ESP32 0xFFF0/0xFFE7:
         * 1. Linked server patient UUID if valid.
         * 2. Valid UUID typed into the card/ID lookup field.
         * 3. Deterministic UUID v3 from offline card UID or walk-in label.
         */
        fun resolvePatientUuidForEsp32(
            linkedPatientId: String?,
            cardOrLookupInput: String,
            fallbackLabel: String
        ): String {
            linkedPatientId?.trim()?.takeIf { it.isNotEmpty() }?.let { candidate ->
                if (runCatching { java.util.UUID.fromString(candidate) }.isSuccess) {
                    return candidate
                }
            }
            val lookup = cardOrLookupInput.trim()
            if (lookup.isNotEmpty() && runCatching { java.util.UUID.fromString(lookup) }.isSuccess) {
                return lookup
            }
            val seed = when {
                lookup.isNotEmpty() -> "rvt-offline-card:$lookup"
                !linkedPatientId.isNullOrBlank() -> "rvt-walkin:$linkedPatientId"
                else -> "rvt-walkin:${fallbackLabel.ifBlank { "default" }}"
            }
            return java.util.UUID.nameUUIDFromBytes(seed.toByteArray(Charsets.UTF_8)).toString()
        }
    }

    fun updateGlucoseMgDl(mgDl: Int?) {
        _uiState.update { it.copy(glucoseMgDl = mgDl?.takeIf { it in 20..900 }) }
    }

    fun retryQuarantinedSync() {
        viewModelScope.launch {
            _uiState.update { it.copy(isSyncing = true, statusBanner = "Re-queuing quarantined records...") }
            val requeued = outboxRepository.requeueQuarantined()
            val outcome = outboxRepository.pushPendingEncountersNow { id ->
                bleManager.sendRecordAck(id)
            }
            outboxRepository.pullServerDeltas()
            _uiState.update {
                it.copy(
                    isSyncing = false,
                    statusBanner = "Requeued $requeued • ${outcome.summary}"
                )
            }
        }
    }

    fun clearQuarantinedRecords() {
        viewModelScope.launch {
            val cleared = outboxRepository.clearQuarantined()
            _uiState.update { it.copy(statusBanner = "Cleared $cleared legacy quarantined record(s)") }
        }
    }

    fun triggerManualSync() {
        viewModelScope.launch {
            _uiState.update { it.copy(isSyncing = true, statusBanner = "Syncing outbox with backend...") }
            val outcome = outboxRepository.pushPendingEncountersNow { id ->
                bleManager.sendRecordAck(id)
            }
            outboxRepository.pullServerDeltas()
            outboxRepository.enqueueImmediateSync()
            _uiState.update { it.copy(isSyncing = false, statusBanner = outcome.summary) }
        }
    }

    fun logout(onLoggedOut: () -> Unit) {
        viewModelScope.launch {
            authRepository.logout()
            onLoggedOut()
        }
    }
}
