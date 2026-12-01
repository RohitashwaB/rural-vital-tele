package org.ruralvitals.mobile.ui.chw

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.ruralvitals.mobile.domain.model.TriageTier
import org.ruralvitals.mobile.domain.model.VitalsFrame
import org.ruralvitals.mobile.domain.model.News2Inputs

data class ChwTriageUiState(
    val liveVitals: VitalsFrame? = null,
    val news2TotalScore: Int = 0,
    val triageTier: TriageTier = TriageTier.GREEN,
    val isSyncing: Boolean = false,
    val pendingCount: Int = 0,
    val error: String? = null
)

class ChwTriageViewModel : ViewModel() {

    private val _uiState = MutableStateFlow(ChwTriageUiState())
    val uiState: StateFlow<ChwTriageUiState> = _uiState.asStateFlow()

    fun onLiveVitalsReceived(vitals: VitalsFrame) {
        viewModelScope.launch {
            _uiState.update { it.copy(liveVitals = vitals) }
        }
    }

    fun onManualInputs(inputs: News2Inputs, tier: TriageTier, score: Int) {
        viewModelScope.launch {
            _uiState.update { it.copy(news2TotalScore = score, triageTier = tier) }
        }
    }

    fun refreshPendingCount() {
        viewModelScope.launch {
            // would call repository
        }
    }
}
