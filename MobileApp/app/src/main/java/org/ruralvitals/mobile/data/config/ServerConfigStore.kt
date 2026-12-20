package org.ruralvitals.mobile.data.config

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class ServerConfigStore @Inject constructor(
    @ApplicationContext context: Context
) {
    companion object {
        const val DEFAULT_BASE_URL = "https://rural-vital-backend.vercel.app/api/v1/"
        private val LEGACY_LOCAL_URLS = setOf(
            "http://127.0.0.1:4000/api/v1/",
            "http://10.0.2.2:4000/api/v1/",
            "http://localhost:4000/api/v1/"
        )
    }

    private val prefs = context.getSharedPreferences("rural_vitals_server_cfg", Context.MODE_PRIVATE)

    private val _baseUrl = MutableStateFlow(loadInitialUrl())
    val baseUrl: StateFlow<String> = _baseUrl.asStateFlow()

    private fun loadInitialUrl(): String {
        val saved = prefs.getString("base_url", null)?.trim()
        if (saved.isNullOrBlank() || saved in LEGACY_LOCAL_URLS) {
            prefs.edit().putString("base_url", DEFAULT_BASE_URL).apply()
            return DEFAULT_BASE_URL
        }
        return if (saved.endsWith("/")) saved else "$saved/"
    }

    fun updateBaseUrl(rawUrl: String) {
        val normalized = rawUrl.trim().let {
            if (it.endsWith("/")) it else "$it/"
        }
        if (normalized.startsWith("http://") || normalized.startsWith("https://")) {
            prefs.edit().putString("base_url", normalized).apply()
            _baseUrl.value = normalized
        }
    }
}
