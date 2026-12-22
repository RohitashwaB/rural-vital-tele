package org.ruralvitals.mobile.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.ruralvitals.mobile.data.local.EncounterSyncStatus
import org.ruralvitals.mobile.data.local.SavedPrescription
import org.ruralvitals.mobile.data.remote.DrugFormularyView
import org.ruralvitals.mobile.data.security.ClinicalRole
import org.ruralvitals.mobile.domain.model.TriageTier
import org.ruralvitals.mobile.ui.chw.ChwTriageViewModel
import org.ruralvitals.mobile.ui.doctor.DoctorWorkbenchViewModel
import org.ruralvitals.mobile.ui.patient.PatientCheckupRecord
import org.ruralvitals.mobile.ui.patient.PatientPortalUiState

class DemoSystemCheckTest {

    @Test
    fun patientRoleMapsCorrectlyFromBackend() {
        assertEquals(ClinicalRole.PATIENT, ClinicalRole.fromBackend("PATIENT"))
        assertEquals(ClinicalRole.PATIENT, ClinicalRole.fromBackend("patient"))
        assertEquals(ClinicalRole.DOCTOR, ClinicalRole.fromBackend("DOCTOR"))
        assertEquals(ClinicalRole.CAREGIVER, ClinicalRole.fromBackend("CAREGIVER"))
    }

    @Test
    fun defaultPatientUuidNeverUsesRahimaSeedUuid() {
        val resolved = ChwTriageViewModel.resolvePatientUuidForEsp32(
            linkedPatientId = null,
            cardOrLookupInput = "",
            fallbackLabel = "Patient #001"
        )
        assertNotEquals("11111111-1111-4111-8111-111111111111", resolved)
    }

    @Test
    fun patientPortalFiltersCheckupsAndPrescriptions() {
        val chk1 = PatientCheckupRecord(
            encounterId = "enc-001",
            patientId = "pat-001",
            timestampLabel = "2026-12-20 12:00",
            triageTier = TriageTier.RED,
            news2Score = 8,
            patientName = "Patient #001",
            routedDoctorLabel = "Dr. A. Rahman",
            syncStatus = EncounterSyncStatus.SYNCED,
            telemetry = null
        )
        val rx1 = SavedPrescription(
            prescriptionId = "rx-001",
            encounterId = "enc-001",
            patientId = "pat-001",
            patientName = "Patient #001",
            doctorId = "doc-1",
            doctorName = "Attending Physician",
            drugAndStrength = "Paracetamol 500 mg",
            dosageSig = "1+0+1 for 3 days",
            clinicalNotes = "Rest",
            triageTier = "ISSUED"
        )
        val state = PatientPortalUiState(
            allCheckups = listOf(chk1),
            allPrescriptions = listOf(rx1),
            lookupQuery = "Paracetamol"
        )
        assertEquals(1, state.visiblePrescriptions.size)
        assertEquals("rx-001", state.currentPrescription?.prescriptionId)
        assertEquals(0, state.visibleCheckups.size)
        assertNull(state.selectedCheckup)
    }

    @Test
    fun formularyLookupNeverFallsBackToFirstDrug() {
        val drugs = listOf(
            DrugFormularyView(
                drugId = "00000000-0000-4000-8000-000000000001",
                genericName = "Amoxicillin",
                brandExample = "Moxacil",
                dosageForm = "Capsule",
                strengthLabel = "500mg",
                defaultSigCode = "1+1+1",
                isEssentialList = true
            ),
            DrugFormularyView(
                drugId = "00000000-0000-4000-8000-000000000002",
                genericName = "Paracetamol",
                brandExample = "Napa",
                dosageForm = "Tablet",
                strengthLabel = "500mg",
                defaultSigCode = "1+0+1",
                isEssentialList = true
            )
        )
        assertEquals(
            "00000000-0000-4000-8000-000000000002",
            DoctorWorkbenchViewModel.findMatchingFormularyDrug("Paracetamol 500mg", drugs)?.drugId
        )
        assertEquals(
            "00000000-0000-4000-8000-000000000002",
            DoctorWorkbenchViewModel.findMatchingFormularyDrug("Napa Extra", drugs)?.drugId
        )
        assertNull(DoctorWorkbenchViewModel.findMatchingFormularyDrug("Amoxcillin 500mg", drugs))
        assertNull(DoctorWorkbenchViewModel.findMatchingFormularyDrug("UnknownDrug 10mg", drugs))
        assertNull(DoctorWorkbenchViewModel.findMatchingFormularyDrug("Paracetamol 500mg", emptyList()))
    }
}
