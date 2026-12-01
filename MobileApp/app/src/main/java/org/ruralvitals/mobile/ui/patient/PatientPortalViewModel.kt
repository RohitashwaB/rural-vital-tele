package org.ruralvitals.mobile.ui.patient

import androidx.lifecycle.ViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class PatientPortalUiState(
    val patientName: String? = null,
    val vitalsTimeline: List<String> = emptyList(),
    val activePrescriptions: List<String> = emptyList()
)

class PatientPortalViewModel : ViewModel() {
    private val _uiState = MutableStateFlow(PatientPortalUiState())
    val uiState: StateFlow<PatientPortalUiState> = _uiState.asStateFlow()
}
