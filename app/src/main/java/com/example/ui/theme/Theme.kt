package com.example.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp

private val AciDarkColorScheme = darkColorScheme(
    primary = AciBluePrimary,
    onPrimary = AciOnBlue,
    primaryContainer = AciBlueContainer,
    onPrimaryContainer = AciBlueBright,
    secondary = AciBlueBright,
    onSecondary = AciOnBlue,
    secondaryContainer = CharcoalElevated,
    onSecondaryContainer = TextPrimary,
    tertiary = StatusVerified,
    onTertiary = AciOnBlue,
    tertiaryContainer = StatusVerifiedContainer,
    onTertiaryContainer = StatusVerified,
    background = CharcoalBase,
    onBackground = TextPrimary,
    surface = CharcoalSurface,
    onSurface = TextPrimary,
    surfaceVariant = CharcoalElevated,
    onSurfaceVariant = TextSecondary,
    surfaceContainerLowest = CharcoalVoid,
    surfaceContainerLow = CharcoalBase,
    surfaceContainer = CharcoalSurface,
    surfaceContainerHigh = CharcoalElevated,
    surfaceContainerHighest = CharcoalHighest,
    outline = CharcoalHairline,
    outlineVariant = CharcoalHairlineSubtle,
    error = StatusError,
    onError = CharcoalVoid,
    errorContainer = StatusErrorContainer,
    onErrorContainer = StatusError
)

val AciShapes = Shapes(
    extraSmall = RoundedCornerShape(6.dp),
    small = RoundedCornerShape(10.dp),
    medium = RoundedCornerShape(14.dp),
    large = RoundedCornerShape(18.dp),
    extraLarge = RoundedCornerShape(24.dp)
)

@Composable
fun AciTheme(
    content: @Composable () -> Unit
) {
    MaterialTheme(
        colorScheme = AciDarkColorScheme,
        typography = AciTypography,
        shapes = AciShapes,
        content = content
    )
}
