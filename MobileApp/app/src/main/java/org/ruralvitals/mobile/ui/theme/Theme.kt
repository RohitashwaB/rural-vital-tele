package org.ruralvitals.mobile.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import org.ruralvitals.mobile.domain.model.TriageTier

private val LightClinicalColorScheme = lightColorScheme(
    primary = ClinicalTealPrimary,
    onPrimary = ClinicalTealOnPrimary,
    primaryContainer = ClinicalTealContainer,
    onPrimaryContainer = ClinicalTealOnContainer,
    secondary = ClinicalSlateSecondary,
    onSecondary = ClinicalSlateOnSecondary,
    secondaryContainer = ClinicalSlateContainer,
    onSecondaryContainer = ClinicalSlateOnContainer,
    tertiary = ClinicalBlueTertiary,
    onTertiary = ClinicalBlueOnTertiary,
    tertiaryContainer = ClinicalBlueContainer,
    onTertiaryContainer = ClinicalBlueOnContainer,
    background = Color(0xFFFFFFFF),
    onBackground = Color(0xFF0F172A),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF0F172A),
    surfaceVariant = Color(0xFFF1F5F9),
    onSurfaceVariant = Color(0xFF475569),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFFFFFFF),
    surfaceContainer = Color(0xFFF8FAFC),
    surfaceContainerHigh = Color(0xFFF1F5F9),
    surfaceContainerHighest = Color(0xFFE2E8F0),
    outline = ClinicalOutlineLight
)

@Immutable
data class TriageColors(
    val redSolid: Color = TriageRedBg,
    val redContainer: Color = TriageRedContainer,
    val onRedContainer: Color = TriageRedOnContainer,
    val yellowSolid: Color = TriageYellowBg,
    val yellowContainer: Color = TriageYellowContainer,
    val onYellowContainer: Color = TriageYellowOnContainer,
    val greenSolid: Color = TriageGreenBg,
    val greenContainer: Color = TriageGreenContainer,
    val onGreenContainer: Color = TriageGreenOnContainer
) {
    fun colorsFor(tier: TriageTier): Triple<Color, Color, Color> = when (tier) {
        TriageTier.RED -> Triple(redSolid, redContainer, onRedContainer)
        TriageTier.YELLOW -> Triple(yellowSolid, yellowContainer, onYellowContainer)
        TriageTier.GREEN -> Triple(greenSolid, greenContainer, onGreenContainer)
    }
}

val LocalTriageColors = staticCompositionLocalOf { TriageColors() }

@Composable
@Suppress("UNUSED_PARAMETER")
fun RuralVitalsTheme(
    darkTheme: Boolean = false,
    content: @Composable () -> Unit
) {
    CompositionLocalProvider(LocalTriageColors provides TriageColors()) {
        MaterialTheme(
            colorScheme = LightClinicalColorScheme,
            typography = ClinicalTypography,
            content = content
        )
    }
}
