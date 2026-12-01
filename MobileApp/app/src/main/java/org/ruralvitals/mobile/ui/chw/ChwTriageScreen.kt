package org.ruralvitals.mobile.ui.chw

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import org.ruralvitals.mobile.domain.model.TriageTier

@Composable
fun ChwTriageScreen(viewModel: ChwTriageViewModel) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()

    Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(modifier = Modifier.padding(16.dp)) {
            Text(text = "CHW Triage Workspace", style = MaterialTheme.typography.headlineMedium)
            Text(text = "NEWS2 Score: ${state.news2TotalScore}")
            Text(text = "Tier: ${state.triageTier.name}")
            state.liveVitals?.let { v ->
                Text(text = "SpO2: ${v.spo2Pct}%  HR: ${v.heartRateBpm}bpm  Temp: ${v.bodyTempC}°C")
            }
            Text(text = "Pending sync: ${state.pendingCount}")
        }
    }
}
