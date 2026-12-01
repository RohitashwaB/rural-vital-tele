package org.ruralvitals.mobile

import android.content.Intent
import android.nfc.NfcAdapter
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.material3.Surface
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalContext
import org.ruralvitals.mobile.ui.navigation.AppNavGraph
import org.ruralvitals.mobile.ui.navigation.RuralVitalsNavHost

class MainActivity : ComponentActivity() {

    private lateinit var nfcAdapter: NfcAdapter

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        nfcAdapter = NfcAdapter.getDefaultAdapter(this)
        setContent {
            MaterialTheme {
                Surface(modifier = androidx.compose.ui.Modifier.fillMaxSize()) {
                    RuralVitalsNavHost()
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        enableForegroundDispatch()
    }

    override fun onPause() {
        disableForegroundDispatch()
        super.onPause()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleNfcIntent(intent)
    }

    private fun enableForegroundDispatch() {
        nfcAdapter?.let { adapter ->
            val intent = Intent(this, javaClass).apply {
                addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            adapter.enableForegroundDispatch(
                this, intent, null, null
            )
        }
    }

    private fun disableForegroundDispatch() {
        nfcAdapter?.disableForegroundDispatch(this)
    }

    private fun handleNfcIntent(intent: Intent) {
        if (NfcAdapter.ACTION_NDEF_DISCOVERED == intent.action) {
            intent.getParcelableArrayExtra<NdefRecord>(NfcAdapter.EXTRA_NDEF_MESSAGES)
                ?.firstOrNull()?.let { records ->
                    records.forEach { record ->
                        // Handled by NfcCardManager via ViewModel
                    }
                }
        }
    }
}

@Composable
fun NfcForegroundDispatchHook(
    onNdefReceived: (ByteArray) -> Unit
) {
    val context = LocalContext.current
    val updated = rememberUpdatedState(onNdefReceived)
    DisposableEffect(context) {
        val adapter = android.nfc.NfcAdapter.getDefaultAdapter(context)
        onDispose {
            // no-op hook; dispatch wired in MainActivity
        }
    }
}
