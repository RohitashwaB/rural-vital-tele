package org.ruralvitals.mobile.ui.navigation

import androidx.hilt.navigation.compose.hiltNavGraphViewModel
import androidx.lifecycle.ViewModel
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import org.ruralvitals.mobile.ui.chw.ChwTriageScreen
import org.ruralvitals.mobile.ui.patient.PatientPortalScreen
import org.ruralvitals.mobile.ui.chw.ChwTriageViewModel
import org.ruralvitals.mobile.ui.patient.PatientPortalViewModel

enum class AppRoute {
    LOGIN, CHW_TRIAGE, PATIENT_PORTAL
}

@Composable
fun RuralVitalsNavHost() {
    val navController = rememberNavController()
    Surface(modifier = Modifier.fillMaxSize()) {
        NavHost(navController = navController, startDestination = AppRoute.LOGIN.name) {
            composable(AppRoute.LOGIN.name) {
                // Login screen placeholder
                androidx.compose.material3.Text(text = "Login")
            }
            composable(AppRoute.CHW_TRIAGE.name) {
                val viewModel: ChwTriageViewModel = hiltNavGraphViewModel()
                ChwTriageScreen(viewModel = viewModel)
            }
            composable(AppRoute.PATIENT_PORTAL.name) {
                val viewModel: PatientPortalViewModel = hiltNavGraphViewModel()
                PatientPortalScreen(viewModel = viewModel)
            }
        }
    }
}
