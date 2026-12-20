package org.ruralvitals.mobile.data.repository

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.ruralvitals.mobile.data.local.AppDatabase
import org.ruralvitals.mobile.data.local.CachedRulesetEntity
import org.ruralvitals.mobile.data.remote.EnrollDeviceRequest
import org.ruralvitals.mobile.data.remote.LoginRequest
import org.ruralvitals.mobile.data.remote.LogoutRequest
import org.ruralvitals.mobile.data.remote.RuralVitalsApi
import org.ruralvitals.mobile.data.security.AndroidKeystoreDeviceSigner
import org.ruralvitals.mobile.data.security.ClinicalRole
import org.ruralvitals.mobile.data.security.SessionTokenStore
import org.ruralvitals.mobile.data.security.UserSession
import javax.inject.Inject
import javax.inject.Singleton

sealed interface AuthOutcome {
    data class Authenticated(val session: UserSession) : AuthOutcome
    data class Error(val message: String) : AuthOutcome
}

@Singleton
class AuthRepository @Inject constructor(
    private val api: RuralVitalsApi,
    private val db: AppDatabase,
    private val json: Json,
    private val tokenStore: SessionTokenStore,
    private val deviceSigner: AndroidKeystoreDeviceSigner
) {
    fun getCachedValidSession(): UserSession? =
        if (tokenStore.hasValidOfflineSession()) tokenStore.getCurrentSession() else null

    suspend fun login(identifier: String, password: String): AuthOutcome {
        val trimmedId = identifier.trim()
        if (trimmedId.isEmpty() || password.isEmpty()) {
            return AuthOutcome.Error("Username/phone and password are required.")
        }

        val hardwareSerial = deviceSigner.getHardwareSerial()
        val response = runCatching {
            api.login(
                LoginRequest(
                    identifier = trimmedId,
                    username = trimmedId,
                    password = password,
                    deviceFingerprint = hardwareSerial
                )
            )
        }.getOrElse { err ->
            return AuthOutcome.Error("Network unreachable: ${err.localizedMessage ?: "Check connection"}")
        }

        if (!response.isSuccessful) {
            return AuthOutcome.Error("Authentication failed (HTTP ${response.code()})")
        }

        val payload = response.body()?.data
            ?: return AuthOutcome.Error(response.body()?.message ?: "Empty login response")

        val access = payload.accessToken.ifBlank { payload.access_token.orEmpty() }
        val refresh = payload.refreshToken.ifBlank { payload.refresh_token.orEmpty() }
        if (access.isBlank()) {
            return AuthOutcome.Error("Server did not return an access token.")
        }

        val user = payload.user
        val role = ClinicalRole.fromBackend(user?.role ?: payload.role)
        val session = UserSession(
            userId = user?.userId ?: trimmedId,
            username = user?.username ?: trimmedId,
            fullName = user?.fullName ?: trimmedId,
            role = role,
            facilityId = user?.facilityId,
            facilityName = user?.facilityName,
            bmdcRegNo = user?.bmdcRegNo,
            accessToken = access,
            refreshToken = refresh,
            lastAuthenticatedAtMillis = System.currentTimeMillis(),
            enrolledDeviceId = tokenStore.getEnrolledDeviceId()
        )
        tokenStore.saveSession(session)

        // Ensure EC P-256 hardware keypair exists, enroll device, and cache active ruleset
        ensureDeviceEnrolled(session)
        cacheActiveRuleset()

        return AuthOutcome.Authenticated(tokenStore.getCurrentSession() ?: session)
    }

    private suspend fun cacheActiveRuleset() {
        runCatching {
            val res = api.getRuleset()
            val ruleset = res.takeIf { it.isSuccessful }?.body()?.data ?: return
            db.rulesetDao().upsert(
                CachedRulesetEntity(
                    versionTag = ruleset.versionTag,
                    rulesetJson = json.encodeToString(ruleset),
                    sha256Digest = ruleset.sha256Digest,
                    cachedAtMillis = System.currentTimeMillis()
                )
            )
        }
    }

    suspend fun ensureDeviceEnrolled(session: UserSession? = tokenStore.getCurrentSession()): String? {
        val activeSession = session ?: return null
        if (activeSession.accessToken == "offline-local-session") return null
        deviceSigner.ensureKeyPairExists()
        val facilityId = activeSession.facilityId?.takeIf { it.isNotBlank() } ?: return null

        return runCatching {
            val res = api.enrollDevice(
                EnrollDeviceRequest(
                    hardwareSerial = deviceSigner.getHardwareSerial(),
                    assignedFacilityId = facilityId,
                    assignedChwId = if (activeSession.role == ClinicalRole.CAREGIVER) activeSession.userId else null,
                    publicKeyPem = deviceSigner.getPublicKeyPem(),
                    firmwareVersion = "android-1.0.0"
                )
            )
            val enrolledId = res.body()?.data?.deviceId
            if (res.isSuccessful && !enrolledId.isNullOrBlank()) {
                tokenStore.saveEnrolledDeviceId(enrolledId)
                enrolledId
            } else {
                null
            }
        }.getOrNull()
    }

    suspend fun logout() {
        val refresh = tokenStore.getRefreshToken()
        if (!refresh.isNullOrBlank()) {
            runCatching { api.logout(LogoutRequest(refreshToken = refresh)) }
        }
        tokenStore.clearSession()
    }
}
