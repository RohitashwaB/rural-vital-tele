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
import org.ruralvitals.mobile.data.config.ServerConfigStore
import org.ruralvitals.mobile.data.repository.AuthOutcome
import org.ruralvitals.mobile.data.repository.AuthRepository
import org.ruralvitals.mobile.data.security.ClinicalRole
import org.ruralvitals.mobile.data.security.SessionTokenStore
import org.ruralvitals.mobile.data.security.UserSession
import javax.inject.Inject

data class LoginUiState(
    val identifier: String = "",
    val password: String = "",
    val rememberCredentials: Boolean = true,
    val savedSession: UserSession? = null,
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

    private val _uiState = MutableStateFlow(
        run {
            val savedIdentifier = tokenStore.getSavedIdentifier()
            val cachedSession = authRepository.getCachedValidSession()
                ?.takeIf { it.accessToken != "offline-local-session" }
            LoginUiState(
                identifier = savedIdentifier.orEmpty(),
                password = "",
                rememberCredentials = true,
                savedSession = cachedSession
            )
        }
    )
    val uiState: StateFlow<LoginUiState> = _uiState.asStateFlow()

    fun onIdentifierChanged(value: String) {
        _uiState.update { it.copy(identifier = value, errorMessage = null) }
    }

    fun onPasswordChanged(value: String) {
        _uiState.update { it.copy(password = value, errorMessage = null) }
    }

    fun onRememberCredentialsChanged(enabled: Boolean) {
        _uiState.update { it.copy(rememberCredentials = enabled) }
        if (!enabled) {
            tokenStore.clearSavedIdentifier()
        }
    }

    fun quickFillChwUsername() {
        _uiState.update { it.copy(identifier = "chw.hasina", errorMessage = null) }
    }

    fun continueSavedSession() {
        val saved = _uiState.value.savedSession ?: return
        _uiState.update { it.copy(authenticatedSession = saved, errorMessage = null) }
    }

    fun forgetSavedLogin() {
        tokenStore.clearSavedIdentifier()
        tokenStore.clearSession()
        _uiState.update {
            it.copy(
                identifier = "",
                password = "",
                rememberCredentials = false,
                savedSession = null,
                errorMessage = null
            )
        }
    }

    fun onNavigationHandled() {
        _uiState.update { it.copy(authenticatedSession = null) }
    }

    fun launchRoleWorkspace(role: ClinicalRole) {
        val cached = _uiState.value.savedSession
        if (cached != null && cached.role == role) {
            _uiState.update { it.copy(authenticatedSession = cached, errorMessage = null) }
            return
        }
        val fallbackSession = when (role) {
            ClinicalRole.CAREGIVER -> UserSession(
                userId = "chw-local-01",
                username = "chw.local",
                fullName = "CHW (Offline)",
                role = ClinicalRole.CAREGIVER,
                facilityId = null,
                facilityName = "Offline Community Clinic",
                bmdcRegNo = null,
                accessToken = "offline-local-session",
                refreshToken = "",
                lastAuthenticatedAtMillis = System.currentTimeMillis(),
                enrolledDeviceId = tokenStore.getEnrolledDeviceId()
            )
            ClinicalRole.DOCTOR -> UserSession(
                userId = "doc-local-01",
                username = "doc.local",
                fullName = "Doctor (Offline)",
                role = ClinicalRole.DOCTOR,
                facilityId = null,
                facilityName = "Offline Referral Desk",
                bmdcRegNo = null,
                accessToken = "offline-local-session",
                refreshToken = "",
                lastAuthenticatedAtMillis = System.currentTimeMillis(),
                enrolledDeviceId = tokenStore.getEnrolledDeviceId()
            )
            ClinicalRole.PATIENT -> UserSession(
                userId = "patient-local-01",
                username = "patient.local",
                fullName = "Patient Health Record",
                role = ClinicalRole.PATIENT,
                facilityId = null,
                facilityName = null,
                bmdcRegNo = null,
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

    fun submitLogin() {
        val current = _uiState.value
        if (current.isLoading) return

        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            when (val outcome = authRepository.login(current.identifier, current.password)) {
                is AuthOutcome.Authenticated -> {
                    if (current.rememberCredentials) {
                        tokenStore.saveSavedIdentifier(current.identifier)
                    } else {
                        tokenStore.clearSavedIdentifier()
                    }
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            savedSession = outcome.session,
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
            ClinicalRole.PATIENT -> "" to ""
        }
        if (username.isBlank() || password.isBlank()) {
            val missingKey = when (role) {
                ClinicalRole.CAREGIVER -> "rvt.dev.chw.username / rvt.dev.chw.password"
                ClinicalRole.DOCTOR -> "rvt.dev.doctor.username / rvt.dev.doctor.password"
                ClinicalRole.PATIENT -> "patient account credentials"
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
