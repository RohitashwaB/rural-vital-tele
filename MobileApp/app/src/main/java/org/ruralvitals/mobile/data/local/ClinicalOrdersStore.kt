package org.ruralvitals.mobile.data.local

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.time.Instant
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

@Serializable
data class DoctorDirectoryEntry(
    val doctorId: String,
    val fullName: String,
    val specialty: String,
    val facilityName: String = "",
    val isOnDuty: Boolean = true
)

@Serializable
data class SavedPrescription(
    val prescriptionId: String = UUID.randomUUID().toString(),
    val encounterId: String,
    val patientId: String,
    val patientName: String,
    val patientAgeGender: String = "",
    val patientPhone: String = "",
    val patientAddress: String = "",
    val doctorId: String,
    val doctorName: String,
    val drugAndStrength: String,
    val dosageSig: String,
    val clinicalNotes: String,
    val triageTier: String,
    val vitalsSummary: String = "",
    val issuedAtIso: String = Instant.now().toString()
)

@Serializable
data class EncounterRoutingRecord(
    val encounterId: String,
    val patientId: String,
    val patientName: String,
    val routedDoctorId: String,
    val routedDoctorName: String,
    val routedSpecialty: String
)

@Serializable
data class PatientRegistrationProfile(
    val patientId: String,
    val fullName: String,
    val age: String,
    val gender: String,
    val phoneNumber: String,
    val bloodGroup: String,
    val villageOrWard: String,
    val unionOrPourashava: String,
    val upazila: String,
    val district: String,
    val emergencyContactName: String,
    val emergencyContactPhone: String,
    val registeredAtIso: String = Instant.now().toString()
) {
    fun formattedAddress(): String {
        return listOf(villageOrWard, unionOrPourashava, upazila, district)
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .joinToString(", ")
            .ifEmpty { "" }
    }
}

@Serializable
data class NearbyHealthcareProvider(
    val providerId: String,
    val facilityName: String,
    val providerType: String,
    val contactPerson: String,
    val phoneNumber: String,
    val upazila: String,
    val district: String,
    val addressLine: String,
    val distanceKm: String,
    val availability: String
)

@Serializable
private data class DoctorListWrapper(
    val items: List<DoctorDirectoryEntry> = emptyList()
)

@Serializable
private data class PrescriptionListWrapper(
    val items: List<SavedPrescription> = emptyList()
)

@Serializable
private data class RoutingMapWrapper(
    val items: Map<String, EncounterRoutingRecord> = emptyMap()
)

@Serializable
private data class ProviderListWrapper(
    val items: List<NearbyHealthcareProvider> = emptyList()
)

@Singleton
class ClinicalOrdersStore @Inject constructor(
    @ApplicationContext context: Context
) {
    private val prefs = context.getSharedPreferences("rural_vitals_clinical_orders", Context.MODE_PRIVATE)
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val defaultDoctors = emptyList<DoctorDirectoryEntry>()

    private val defaultProviders = emptyList<NearbyHealthcareProvider>()

    private val _doctors = MutableStateFlow(loadDoctors())
    val doctors = _doctors.asStateFlow()

    private val _prescriptions = MutableStateFlow(loadPrescriptions())
    val prescriptions = _prescriptions.asStateFlow()

    private val _routings = MutableStateFlow(loadRoutings())
    val routings = _routings.asStateFlow()

    private val _patientProfile = MutableStateFlow(loadPatientProfile())
    val patientProfile = _patientProfile.asStateFlow()

    private val _nearbyProviders = MutableStateFlow(loadProviders())
    val nearbyProviders = _nearbyProviders.asStateFlow()

    fun findOrRegisterDoctorById(rawId: String): DoctorDirectoryEntry? {
        val cleanId = rawId.trim().uppercase()
        if (cleanId.isEmpty()) return null
        return _doctors.value.find { it.doctorId.equals(cleanId, ignoreCase = true) }
    }

    fun saveEncounterRouting(record: EncounterRoutingRecord) {
        val cleaned = record.copy(patientName = normalizeMojibake(record.patientName))
        val updated = _routings.value.toMutableMap()
        updated[cleaned.encounterId] = cleaned
        _routings.value = updated
        prefs.edit().putString("routings_json", json.encodeToString(RoutingMapWrapper(updated))).apply()
    }

    fun savePrescription(rx: SavedPrescription) {
        val profile = _patientProfile.value
        val enrichedRx = rx.copy(
            patientName = if (rx.patientName.isBlank() || rx.patientName == "Patient" || rx.patientName.startsWith("Walk-in") || rx.patientName.startsWith("Offline Card")) {
                profile?.fullName ?: rx.patientName
            } else {
                rx.patientName
            },
            patientId = if (rx.patientId.isBlank() || rx.patientId == "WALK-IN") {
                profile?.patientId ?: rx.patientId
            } else {
                rx.patientId
            },
            patientAgeGender = rx.patientAgeGender.ifBlank {
                profile?.let { "${it.age} yrs / ${it.gender}" }.orEmpty()
            },
            patientPhone = rx.patientPhone.ifBlank { profile?.phoneNumber.orEmpty() },
            patientAddress = rx.patientAddress.ifBlank { profile?.formattedAddress().orEmpty() }
        )
        val updated = listOf(enrichedRx) + _prescriptions.value
        _prescriptions.value = updated
        prefs.edit().putString("prescriptions_json", json.encodeToString(PrescriptionListWrapper(updated))).apply()
    }

    fun generateSamplePrescription(
        vitalsSummary: String = "SpO2 97% | HR 78 bpm | BP 120/78 mmHg | Temp 37.2°C | RR 16/min (NEWS2: 0)",
        triageTier: String = "GREEN"
    ): SavedPrescription {
        val profile = _patientProfile.value
        val sampleTemplates = listOf(
            Triple(
                "1) Tab. Paracetamol 500mg\n2) Cap. Amoxicillin 500mg\n3) Oral Rehydration Salts (ORS)",
                "1) 1 tab every 6 hours after meals for 3 days (if fever > 38°C)\n2) 1 cap 3 times daily for 5 days\n3) 1 sachet dissolved in 500ml clean water after loose motion",
                "Drink plenty of clean boiled water, rest for 48 hours, and return immediately if breathing difficulty or high fever develops."
            ),
            Triple(
                "1) Tab. Azithromycin 500mg\n2) Tab. Cetirizine 10mg\n3) Tab. Omeprazole 20mg",
                "1) 1 tab once daily for 3 days\n2) 1 tab at bedtime for 5 days\n3) 1 cap 30 mins before breakfast for 7 days",
                "Complete full 3-day antibiotic course. Follow up at Union Sub-Center or via Tele-Triage in 3 days."
            ),
            Triple(
                "1) Tab. Amlodipine 5mg\n2) Tab. Losartan Potassium 50mg\n3) Low-Sodium Diet Plan",
                "1) 1 tab once daily in the morning\n2) 1 tab once daily at night\n3) Restrict added table salt; walk 30 mins daily",
                "Monitor blood pressure twice weekly at local Community Clinic. Contact on-duty physician if BP exceeds 160/100 mmHg."
            )
        )
        val sampleIndex = _prescriptions.value.size + 1
        val (drugs, sig, notes) = sampleTemplates[(sampleIndex - 1) % sampleTemplates.size]
        val assignedDoc = _doctors.value.firstOrNull { it.isOnDuty }

        val rx = SavedPrescription(
            encounterId = "RX-DEMO-${UUID.randomUUID().toString().take(8).uppercase()}",
            patientId = profile?.patientId ?: "PT-UNKNOWN",
            patientName = profile?.fullName ?: "Patient (Unregistered)",
            patientAgeGender = profile?.let { "${it.age} yrs / ${it.gender}" } ?: "",
            patientPhone = profile?.phoneNumber ?: "",
            patientAddress = profile?.formattedAddress() ?: "",
            doctorId = assignedDoc?.doctorId ?: "",
            doctorName = assignedDoc?.fullName ?: "",
            drugAndStrength = drugs,
            dosageSig = sig,
            clinicalNotes = notes,
            triageTier = triageTier,
            vitalsSummary = vitalsSummary
        )
        savePrescription(rx)
        return rx
    }

    fun savePatientProfile(profile: PatientRegistrationProfile) {
        _patientProfile.value = profile
        prefs.edit().putString("patient_profile_json", json.encodeToString(profile)).apply()
    }

    fun addCustomProvider(provider: NearbyHealthcareProvider) {
        val updated = listOf(provider) + _nearbyProviders.value
        _nearbyProviders.value = updated
        prefs.edit().putString("providers_json", json.encodeToString(ProviderListWrapper(updated))).apply()
    }

    private fun loadDoctors(): List<DoctorDirectoryEntry> {
        val raw = prefs.getString("doctors_json", null) ?: return defaultDoctors
        val parsed = runCatching { json.decodeFromString<DoctorListWrapper>(raw).items }.getOrNull()
        return if (parsed.isNullOrEmpty()) defaultDoctors else parsed
    }

    private fun loadPrescriptions(): List<SavedPrescription> {
        val raw = prefs.getString("prescriptions_json", null) ?: return emptyList()
        return runCatching { json.decodeFromString<PrescriptionListWrapper>(raw).items }.getOrDefault(emptyList())
    }

    private fun loadRoutings(): Map<String, EncounterRoutingRecord> {
        val raw = prefs.getString("routings_json", null) ?: return emptyMap()
        val loaded = runCatching { json.decodeFromString<RoutingMapWrapper>(raw).items }.getOrDefault(emptyMap())
        var changed = false
        val cleaned = loaded.mapValues { (_, rec) ->
            val fixedName = normalizeMojibake(rec.patientName)
            if (fixedName != rec.patientName) {
                changed = true
                rec.copy(patientName = fixedName)
            } else {
                rec
            }
        }
        if (changed) {
            prefs.edit().putString("routings_json", json.encodeToString(RoutingMapWrapper(cleaned))).apply()
        }
        return cleaned
    }

    private fun normalizeMojibake(value: String): String =
        value
            .replace("\u00C3\u0192\u00C2\u00A2\u00C3\u00A2\u00E2\u20AC\u0161\u00C2\u00AC\u00C3\u201A\u00C2\u00A2", "\u2022")
            .replace("\u00C3\u0192\u00C2\u00A2\u00C3\u00A2\u00E2\u20AC\u0161\u00C2\u00AC\u00C3\u00A2\u00E2\u201A\u00AC\u00C2\u009D", "\u2014")
            .replace("\u00C3\u00A2\u00E2\u201A\u00AC\u00C2\u00A2", "\u2022")
            .replace("\u00C3\u00A2\u00E2\u201A\u00AC\u00E2\u20AC\u009D", "\u2014")
            .replace("\u00E2\u20AC\u00A2", "\u2022")
            .replace("\u00E2\u20AC\u201D", "\u2014")

    private fun loadPatientProfile(): PatientRegistrationProfile? {
        val raw = prefs.getString("patient_profile_json", null) ?: return null
        return runCatching { json.decodeFromString<PatientRegistrationProfile>(raw) }.getOrNull()
    }

    private fun loadProviders(): List<NearbyHealthcareProvider> {
        val raw = prefs.getString("providers_json", null) ?: return defaultProviders
        val parsed = runCatching { json.decodeFromString<ProviderListWrapper>(raw).items }.getOrNull()
        return if (parsed.isNullOrEmpty()) defaultProviders else parsed
    }
}
