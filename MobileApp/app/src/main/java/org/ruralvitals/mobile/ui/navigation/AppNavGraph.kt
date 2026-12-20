package org.ruralvitals.mobile.ui.navigation

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import org.ruralvitals.mobile.data.security.ClinicalRole
import org.ruralvitals.mobile.ui.auth.LoginScreen
import org.ruralvitals.mobile.ui.auth.LoginViewModel
import org.ruralvitals.mobile.ui.chw.ChwTriageScreen
import org.ruralvitals.mobile.ui.chw.ChwTriageViewModel
import org.ruralvitals.mobile.ui.doctor.DoctorWorkbenchScreen
import org.ruralvitals.mobile.ui.doctor.DoctorWorkbenchViewModel
import org.ruralvitals.mobile.ui.patient.PatientPortalScreen
import org.ruralvitals.mobile.ui.patient.PatientPortalViewModel

enum class AppRoute {
    LOGIN,
    CHW_TRIAGE,
    DOCTOR_WORKBENCH,
    PATIENT_PORTAL
}

@Composable
fun RuralVitalsNavHost() {
    val navController = rememberNavController()
    Surface(modifier = Modifier.fillMaxSize()) {
        NavHost(navController = navController, startDestination = AppRoute.LOGIN.name) {
            composable(AppRoute.LOGIN.name) {
                val viewModel: LoginViewModel = hiltViewModel()
                LoginScreen(
                    viewModel = viewModel,
                    onOpenPatientPortal = {
                        navController.navigate(AppRoute.PATIENT_PORTAL.name) { launchSingleTop = true }
                    },
                    onAuthenticated = { role ->
                        val destination = when (role) {
                            ClinicalRole.CAREGIVER -> AppRoute.CHW_TRIAGE.name
                            ClinicalRole.DOCTOR -> AppRoute.DOCTOR_WORKBENCH.name
                            ClinicalRole.PATIENT -> AppRoute.PATIENT_PORTAL.name
                        }
                        navController.navigate(destination) {
                            launchSingleTop = true
                        }
                    }
                )
            }
            composable(AppRoute.CHW_TRIAGE.name) {
                val viewModel: ChwTriageViewModel = hiltViewModel()
                ChwTriageScreen(viewModel = viewModel)
            }
            composable(AppRoute.DOCTOR_WORKBENCH.name) {
                val viewModel: DoctorWorkbenchViewModel = hiltViewModel()
                DoctorWorkbenchScreen(viewModel = viewModel)
            }
            composable(AppRoute.PATIENT_PORTAL.name) {
                val viewModel: PatientPortalViewModel = hiltViewModel()
                PatientPortalScreen(
                    viewModel = viewModel,
                    onBackToLanding = { navController.popBackStack() }
                )
            }
        }
    }
}
