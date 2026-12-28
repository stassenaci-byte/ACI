package com.example.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.BrokenImage
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import coil.compose.SubcomposeAsyncImage
import coil.request.ImageRequest
import com.example.core.media.ImageUrlSafety

/**
 * Reusable remote HTTPS image component with SSRF URL validation, automatic
 * fallback from thumbnailUrl to originalUrl, visible loading indicator, explicit
 * broken-image error state, and tap-to-retry.
 */
@Composable
fun AciRemoteImage(
    thumbnailUrl: String?,
    originalUrl: String?,
    contentDescription: String,
    modifier: Modifier = Modifier,
    contentScale: ContentScale = ContentScale.Crop,
    testTagPrefix: String = "remote_image"
) {
    val context = LocalContext.current
    val candidates = remember(thumbnailUrl, originalUrl) {
        listOfNotNull(
            ImageUrlSafety.normalizeSafeHttpsUrl(thumbnailUrl),
            ImageUrlSafety.normalizeSafeHttpsUrl(originalUrl)
        ).distinct()
    }

    var attemptIndex by remember(candidates) { mutableIntStateOf(0) }
    var retryNonce by remember(candidates) { mutableIntStateOf(0) }

    if (candidates.isEmpty()) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = modifier
                .background(MaterialTheme.colorScheme.surfaceVariant)
                .testTag("${testTagPrefix}_blocked")
        ) {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp),
                modifier = Modifier.padding(8.dp)
            ) {
                Icon(
                    imageVector = Icons.Outlined.BrokenImage,
                    contentDescription = "Unsafe image URL blocked",
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(20.dp)
                )
                Text(
                    text = "Blocked URL",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center
                )
            }
        }
        return
    }

    val safeIdx = attemptIndex.coerceIn(0, candidates.lastIndex)
    val activeUrl = candidates[safeIdx]
    val hasFallback = safeIdx < candidates.lastIndex

    val request = remember(activeUrl, retryNonce) {
        ImageRequest.Builder(context)
            .data(activeUrl)
            .crossfade(true)
            .setParameter("retry_nonce", retryNonce, memoryCacheKey = null)
            .build()
    }

    SubcomposeAsyncImage(
        model = request,
        contentDescription = contentDescription,
        contentScale = contentScale,
        modifier = modifier.testTag(testTagPrefix),
        loading = {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .fillMaxSize()
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .testTag("${testTagPrefix}_loading")
            ) {
                CircularProgressIndicator(
                    strokeWidth = 2.dp,
                    modifier = Modifier.size(20.dp)
                )
            }
        },
        error = {
            if (hasFallback) {
                LaunchedEffect(activeUrl, retryNonce) {
                    attemptIndex = safeIdx + 1
                }
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .fillMaxSize()
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .testTag("${testTagPrefix}_loading")
                ) {
                    CircularProgressIndicator(
                        strokeWidth = 2.dp,
                        modifier = Modifier.size(20.dp)
                    )
                }
            } else {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .fillMaxSize()
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .minimumInteractiveComponentSize()
                        .clickable {
                            attemptIndex = 0
                            retryNonce += 1
                        }
                        .testTag("${testTagPrefix}_error")
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                        modifier = Modifier.padding(6.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Refresh,
                            contentDescription = "Tap to retry loading image",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.size(18.dp)
                        )
                        Text(
                            text = "Tap to retry",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            textAlign = TextAlign.Center
                        )
                    }
                }
            }
        }
    )
}
