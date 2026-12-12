package org.ruralvitals.mobile

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import dagger.hilt.android.AndroidEntryPoint
import org.ruralvitals.mobile.data.hardware.NfcCardManager
import org.ruralvitals.mobile.ui.navigation.RuralVitalsNavHost
import org.ruralvitals.mobile.ui.theme.RuralVitalsTheme
import javax.inject.Inject

@AndroidEntryPoint
class MainActivity : ComponentActivity() {

    @Inject lateinit var nfcCardManager: NfcCardManager

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        intent?.let { nfcCardManager.processIntent(it) }
        setContent {
            RuralVitalsTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    RuralVitalsNavHost()
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        val intent = Intent(this, javaClass).apply {
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            PendingIntent.FLAG_MUTABLE
        } else {
            0
        }
        val pendingIntent = PendingIntent.getActivity(this, 0, intent, flags)
        nfcCardManager.enableForegroundDispatch(this, pendingIntent)
    }

    override fun onPause() {
        nfcCardManager.disableForegroundDispatch(this)
        super.onPause()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        nfcCardManager.processIntent(intent)
    }
}
