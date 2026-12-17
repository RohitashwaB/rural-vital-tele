package org.ruralvitals.mobile.ui.auth

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.ruralvitals.mobile.BuildConfig
import org.ruralvitals.mobile.data.repository.AuthOutcome
import org.ruralvitals.mobile.data.config.ServerConfigStore
import org.ruralvitals.mobile.data.repository.AuthRepository
import org.ruralvitals.mobile.data.security.ClinicalRole
import org.ruralvitals.mobile.data.security.UserSession
import javax.inject.Inject

data class LoginUiState(
    val identifier: String = "",
    val password: String = "",
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
    val authenticatedSession: UserSession? = null
)

@HiltViewModel
class LoginViewModel @Inject constructor(
    private val authRepository: AuthRepository,
    val serverConfigStore: ServerConfigStore
) : ViewModel() {

    private val _uiState = MutableStateFlow(LoginUiState())
    val uiState: StateFlow<LoginUiState> = _uiState.asStateFlow()

    fun onIdentifierChanged(value: String) {
        _uiState.update { it.copy(identifier = value, errorMessage = null) }
    }

    fun onPasswordChanged(value: String) {
        _uiState.update { it.copy(password = value, errorMessage = null) }
    }

    fun submitLogin() {
        val current = _uiState.value
        if (current.isLoading) return

        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            when (val outcome = authRepository.login(current.identifier, current.password)) {
                is AuthOutcome.Authenticated -> {
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            authenticatedSession = outcome.session,
                            errorMessage = null
                        )
                    }
                }
                is AuthOutcome.Error -> {
                    _uiState.update {
                        it.copy(isLoading = false, errorMessage = outcome.message)
                    }
                }
            }
        }
    }

    fun quickLoginAs(role: ClinicalRole) {
        if (!BuildConfig.DEBUG) {
            _uiState.update { it.copy(errorMessage = "Dev quick-login is only available in debug builds.") }
            return
        }
        val (username, password) = when (role) {
            ClinicalRole.CAREGIVER -> BuildConfig.DEV_CHW_USERNAME to BuildConfig.DEV_CHW_PASSWORD
            ClinicalRole.DOCTOR -> BuildConfig.DEV_DOCTOR_USERNAME to BuildConfig.DEV_DOCTOR_PASSWORD
        }
        if (username.isBlank() || password.isBlank()) {
            val missingKey = when (role) {
                ClinicalRole.CAREGIVER -> "rvt.dev.chw.username / rvt.dev.chw.password"
                ClinicalRole.DOCTOR -> "rvt.dev.doctor.username / rvt.dev.doctor.password"
            }
            _uiState.update {
                it.copy(errorMessage = "Dev credentials not configured. Set $missingKey in MobileApp/local.properties.")
            }
            return
        }
        _uiState.update {
            it.copy(identifier = username, password = password, errorMessage = null)
        }
        submitLogin()
    }
}
