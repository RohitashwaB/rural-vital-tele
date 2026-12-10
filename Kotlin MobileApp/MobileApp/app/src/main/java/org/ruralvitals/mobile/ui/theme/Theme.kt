package org.ruralvitals.mobile.ui.theme
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
private val Teal=Color(0xFF087F8C)
private val Scheme=lightColorScheme(primary=Teal,secondary=Color(0xFF2563EB),background=Color(0xFFF5F7FA),surface=Color.White,onBackground=Color(0xFF172033),onSurface=Color(0xFF172033))
@Composable fun RVTTheme(content:@Composable ()->Unit){ MaterialTheme(colorScheme=Scheme,typography=Typography(),content=content) }
