package org.ruralvitals.mobile.ui.patient

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable
fun PatientPortalScreen(viewModel: PatientPortalViewModel) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()

    Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(modifier = Modifier.padding(16.dp)) {
            Text(text = "My Health Card Portal", style = MaterialTheme.typography.headlineMedium)
            state.patientName?.let { name ->
                Text(text = "Patient: $name")
            }
            Text(text = "Vitals Timeline: ${state.vitalsTimeline.size} entries")
            Text(text = "Active Prescriptions: ${state.activePrescriptions.size}")
        }
    }
}
