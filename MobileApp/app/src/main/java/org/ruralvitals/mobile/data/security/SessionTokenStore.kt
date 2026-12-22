package org.ruralvitals.mobile.data.security

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.security.KeyStore
import javax.inject.Inject
import javax.inject.Singleton

enum class ClinicalRole {
    CAREGIVER,
    DOCTOR,
    PATIENT;

    companion object {
        fun fromBackend(raw: String?): ClinicalRole = when (raw?.uppercase()) {
            "DOCTOR", "PHYSICIAN", "MEDICAL_OFFICER" -> DOCTOR
            "PATIENT" -> PATIENT
            else -> CAREGIVER
        }
    }
}

data class UserSession(
    val userId: String,
    val username: String,
    val fullName: String,
    val role: ClinicalRole,
    val facilityId: String?,
    val facilityName: String?,
    val bmdcRegNo: String?,
    val accessToken: String,
    val refreshToken: String,
    val lastAuthenticatedAtMillis: Long,
    val enrolledDeviceId: String?
)

@Singleton
class SessionTokenStore internal constructor(
    private val prefs: SharedPreferences
) {
    @Inject
    constructor(@ApplicationContext context: Context) : this(
        openOrRecreateEncryptedPrefs(
            createEncrypted = { createEncryptedPrefs(context) },
            wipeCorrupted = { wipeCorruptedKeyAndPrefs(context) }
        )
    )

    companion object {
        private const val PREFS_NAME = "rural_vitals_secure_session"
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        const val OFFLINE_GRACE_MILLIS = 72L * 60L * 60L * 1000L // 72-hour offline grace window

        private const val KEY_ACCESS_TOKEN = "access_token"
        private const val KEY_REFRESH_TOKEN = "refresh_token"
        private const val KEY_USER_ID = "user_id"
        private const val KEY_USERNAME = "username"
        private const val KEY_FULL_NAME = "full_name"
        private const val KEY_ROLE = "role"
        private const val KEY_FACILITY_ID = "facility_id"
        private const val KEY_FACILITY_NAME = "facility_name"
        private const val KEY_BMDC = "bmdc_reg_no"
        private const val KEY_AUTH_TS = "last_auth_ts"
        private const val KEY_DEVICE_ID = "enrolled_device_id"
        private const val KEY_SAVED_IDENTIFIER = "saved_identifier"
        internal const val KEY_SAVED_PASSWORD = "saved_password" // legacy purge only
        private const val KEY_REMEMBER_CREDS = "remember_creds"

        private fun createEncryptedPrefs(context: Context): SharedPreferences {
            val masterKey = MasterKey.Builder(context)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            return EncryptedSharedPreferences.create(
                context,
                PREFS_NAME,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            )
        }

        private fun wipeCorruptedKeyAndPrefs(context: Context) {
            runCatching { context.deleteSharedPreferences(PREFS_NAME) }
            runCatching {
                val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
                if (ks.containsAlias(MasterKey.DEFAULT_MASTER_KEY_ALIAS)) {
                    ks.deleteEntry(MasterKey.DEFAULT_MASTER_KEY_ALIAS)
                }
            }
        }

        internal fun openOrRecreateEncryptedPrefs(
            createEncrypted: () -> SharedPreferences,
            wipeCorrupted: () -> Unit
        ): SharedPreferences {
            return try {
                createEncrypted()
            } catch (_: Exception) {
                wipeCorrupted()
                try {
                    createEncrypted()
                } catch (retryEx: Exception) {
                    throw IllegalStateException(
                        "Unable to initialize encrypted session storage",
                        retryEx
                    )
                }
            }
        }
    }

    init {
        if (prefs.contains(KEY_SAVED_PASSWORD)) {
            prefs.edit().remove(KEY_SAVED_PASSWORD).apply()
        }
    }

    private val _sessionFlow = MutableStateFlow(readSessionFromPrefs())
    val sessionFlow: StateFlow<UserSession?> = _sessionFlow.asStateFlow()

    fun getCurrentSession(): UserSession? = _sessionFlow.value

    fun getAccessToken(): String? = prefs.getString(KEY_ACCESS_TOKEN, null)?.takeIf { it.isNotBlank() }

    fun getRefreshToken(): String? = prefs.getString(KEY_REFRESH_TOKEN, null)?.takeIf { it.isNotBlank() }

    fun getEnrolledDeviceId(): String? = prefs.getString(KEY_DEVICE_ID, null)?.takeIf { it.isNotBlank() }

    fun hasValidOfflineSession(nowMillis: Long = System.currentTimeMillis()): Boolean {
        val session = _sessionFlow.value ?: return false
        if (session.accessToken.isBlank()) return false
        return (nowMillis - session.lastAuthenticatedAtMillis) <= OFFLINE_GRACE_MILLIS
    }

    fun saveSession(session: UserSession) {
        prefs.edit()
            .putString(KEY_ACCESS_TOKEN, session.accessToken)
            .putString(KEY_REFRESH_TOKEN, session.refreshToken)
            .putString(KEY_USER_ID, session.userId)
            .putString(KEY_USERNAME, session.username)
            .putString(KEY_FULL_NAME, session.fullName)
            .putString(KEY_ROLE, session.role.name)
            .putString(KEY_FACILITY_ID, session.facilityId)
            .putString(KEY_FACILITY_NAME, session.facilityName)
            .putString(KEY_BMDC, session.bmdcRegNo)
            .putLong(KEY_AUTH_TS, session.lastAuthenticatedAtMillis)
            .remove(KEY_SAVED_PASSWORD)
            .apply()
        if (!session.enrolledDeviceId.isNullOrBlank()) {
            prefs.edit().putString(KEY_DEVICE_ID, session.enrolledDeviceId).apply()
        }
        _sessionFlow.value = readSessionFromPrefs()
    }

    fun updateTokens(accessToken: String, refreshToken: String) {
        prefs.edit()
            .putString(KEY_ACCESS_TOKEN, accessToken)
            .putString(KEY_REFRESH_TOKEN, refreshToken)
            .putLong(KEY_AUTH_TS, System.currentTimeMillis())
            .apply()
        _sessionFlow.value = readSessionFromPrefs()
    }

    fun saveEnrolledDeviceId(deviceId: String) {
        prefs.edit().putString(KEY_DEVICE_ID, deviceId).apply()
        _sessionFlow.value = readSessionFromPrefs()
    }

    fun saveSavedIdentifier(identifier: String) {
        prefs.edit()
            .putString(KEY_SAVED_IDENTIFIER, identifier.trim())
            .remove(KEY_SAVED_PASSWORD)
            .putBoolean(KEY_REMEMBER_CREDS, true)
            .apply()
    }

    fun getSavedIdentifier(): String? {
        if (!prefs.getBoolean(KEY_REMEMBER_CREDS, true)) return null
        return prefs.getString(KEY_SAVED_IDENTIFIER, null)?.takeIf { it.isNotBlank() }
    }

    fun clearSavedIdentifier() {
        prefs.edit()
            .remove(KEY_SAVED_IDENTIFIER)
            .remove(KEY_SAVED_PASSWORD)
            .putBoolean(KEY_REMEMBER_CREDS, false)
            .apply()
    }

    fun updateUserProfile(
        fullName: String? = null,
        facilityId: String?,
        facilityName: String?
    ) {
        val editor = prefs.edit()
        if (!fullName.isNullOrBlank()) editor.putString(KEY_FULL_NAME, fullName)
        if (!facilityId.isNullOrBlank()) editor.putString(KEY_FACILITY_ID, facilityId)
        if (!facilityName.isNullOrBlank()) editor.putString(KEY_FACILITY_NAME, facilityName)
        editor.apply()
        _sessionFlow.value = readSessionFromPrefs()
    }

    fun clearSession() {
        val preservedDeviceId = getEnrolledDeviceId()
        val preservedIdentifier = getSavedIdentifier()
        val preservedRemember = prefs.getBoolean(KEY_REMEMBER_CREDS, true)
        prefs.edit().clear().apply()
        val editor = prefs.edit().putBoolean(KEY_REMEMBER_CREDS, preservedRemember)
        if (!preservedDeviceId.isNullOrBlank()) {
            editor.putString(KEY_DEVICE_ID, preservedDeviceId)
        }
        if (!preservedIdentifier.isNullOrBlank()) {
            editor.putString(KEY_SAVED_IDENTIFIER, preservedIdentifier)
        }
        editor.remove(KEY_SAVED_PASSWORD).apply()
        _sessionFlow.value = null
    }

    private fun readSessionFromPrefs(): UserSession? {
        val access = prefs.getString(KEY_ACCESS_TOKEN, null) ?: return null
        val userId = prefs.getString(KEY_USER_ID, null) ?: return null
        return UserSession(
            userId = userId,
            username = prefs.getString(KEY_USERNAME, "") ?: "",
            fullName = prefs.getString(KEY_FULL_NAME, "") ?: "",
            role = ClinicalRole.fromBackend(prefs.getString(KEY_ROLE, null)),
            facilityId = prefs.getString(KEY_FACILITY_ID, null),
            facilityName = prefs.getString(KEY_FACILITY_NAME, null),
            bmdcRegNo = prefs.getString(KEY_BMDC, null),
            accessToken = access,
            refreshToken = prefs.getString(KEY_REFRESH_TOKEN, "") ?: "",
            lastAuthenticatedAtMillis = prefs.getLong(KEY_AUTH_TS, 0L),
            enrolledDeviceId = prefs.getString(KEY_DEVICE_ID, null)
        )
    }
}
