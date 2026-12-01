package org.ruralvitals.mobile

import android.app.Application
import androidx.hilt.HiltAndroidApp
import androidx.work.Configuration
import androidx.work.impl.WorkManagerInitializer

@HiltAndroidApp
class RuralVitalsApp : Application(), Configuration.Provider {
    override fun getWorkManagerConfiguration(): Configuration =
        Configuration.Builder()
            .setMinimumLoggingLevel(java.util.logging.Level.INFO)
            .build()
}
