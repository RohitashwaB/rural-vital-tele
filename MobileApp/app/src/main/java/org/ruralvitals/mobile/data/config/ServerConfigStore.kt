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
    private val prefs = context.getSharedPreferences("rural_vitals_server_cfg", Context.MODE_PRIVATE)

    private val _baseUrl = MutableStateFlow(
        prefs.getString("base_url", "http://127.0.0.1:4000/api/v1/") ?: "http://127.0.0.1:4000/api/v1/"
    )
    val baseUrl: StateFlow<String> = _baseUrl.asStateFlow()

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
