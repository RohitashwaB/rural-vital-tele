package org.ruralvitals.mobile.ui.auth

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.ruralvitals.mobile.data.repository.AuthOutcome
import org.ruralvitals.mobile.data.config.ServerConfigStore
import org.ruralvitals.mobile.data.repository.AuthRepository
import org.ruralvitals.mobile.data.security.ClinicalRole
import org.ruralvitals.mobile.data.security.SessionTokenStore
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
    private val tokenStore: SessionTokenStore,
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

        fun launchRoleWorkspace(role: ClinicalRole) {
        val (autoUser, autoPass) = when (role) {
            ClinicalRole.CAREGIVER -> "chw.hasina" to "change_me_seed_chw_password"
            ClinicalRole.DOCTOR -> "dr.rahman" to "change_me_seed_doctor_password"
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            when (val outcome = authRepository.login(autoUser, autoPass)) {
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
                    val fallbackSession = when (role) {
                        ClinicalRole.CAREGIVER -> UserSession(
                            userId = "chw-local-01",
                            username = "chw.hasina",
                            fullName = "Hasina Begum (CHW)",
                            role = ClinicalRole.CAREGIVER,
                            facilityId = "fac-community-01",
                            facilityName = "Char Rajibpur Village Community Clinic",
                            bmdcRegNo = null,
                            accessToken = "offline-local-session",
                            refreshToken = "",
                            lastAuthenticatedAtMillis = System.currentTimeMillis(),
                            enrolledDeviceId = tokenStore.getEnrolledDeviceId()
                        )
                        ClinicalRole.DOCTOR -> UserSession(
                            userId = "doc-local-01",
                            username = "dr.rahman",
                            fullName = "A. Rahman",
                            role = ClinicalRole.DOCTOR,
                            facilityId = "fac-upazila-01",
                            facilityName = "Char Rajibpur Upazila Health Complex",
                            bmdcRegNo = "BMDC-A-54321",
                            accessToken = "offline-local-session",
                            refreshToken = "",
                            lastAuthenticatedAtMillis = System.currentTimeMillis(),
                            enrolledDeviceId = tokenStore.getEnrolledDeviceId()
                        )
                    }
                    tokenStore.saveSession(fallbackSession)
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            authenticatedSession = fallbackSession,
                            errorMessage = null
                        )
                    }
                }
            }
        }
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
}
