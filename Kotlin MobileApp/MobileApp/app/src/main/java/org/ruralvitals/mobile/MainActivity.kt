package org.ruralvitals.mobile
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import dagger.hilt.android.AndroidEntryPoint
import org.ruralvitals.mobile.ui.RVTApp
import org.ruralvitals.mobile.ui.theme.RVTTheme
@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) { super.onCreate(savedInstanceState); setContent { RVTTheme { RVTApp() } } }
}
