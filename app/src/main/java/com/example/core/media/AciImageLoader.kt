package com.example.core.media

import android.content.Context
import coil.ImageLoader
import coil.request.CachePolicy
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Shared Coil ImageLoader configured with a descriptive User-Agent (required by
 * Wikimedia Commons, which rejects default OkHttp User-Agents with HTTP 403),
 * explicit timeouts, and per-hop HTTPS SSRF validation.
 */
object AciImageLoader {
    const val USER_AGENT = "ACI-Android/1.2 (+https://github.com/stassenaci-byte/ACI)"

    @Volatile
    private var instance: ImageLoader? = null

    fun createOkHttpClient(): OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .addInterceptor(SafeImageRedirectAndUserAgentInterceptor())
        .build()

    fun get(context: Context): ImageLoader {
        return instance ?: synchronized(this) {
            instance ?: ImageLoader.Builder(context.applicationContext)
                .okHttpClient { createOkHttpClient() }
                .crossfade(true)
                .memoryCachePolicy(CachePolicy.ENABLED)
                .diskCachePolicy(CachePolicy.ENABLED)
                .respectCacheHeaders(false)
                .build()
                .also { instance = it }
        }
    }

    private class SafeImageRedirectAndUserAgentInterceptor : Interceptor {
        override fun intercept(chain: Interceptor.Chain): Response {
            var currentUrl = chain.request().url.toString()
            var hops = 0
            val maxRedirects = 3

            while (true) {
                if (!ImageUrlSafety.isSafeHttpsUrl(currentUrl)) {
                    throw IOException("Blocked unsafe image URL: non-HTTPS or restricted host.")
                }
                val req = chain.request().newBuilder()
                    .url(currentUrl)
                    .header("User-Agent", USER_AGENT)
                    .header("Accept", "image/jpeg,image/png,image/webp,image/gif,image/*;q=0.8")
                    .build()
                val response = chain.proceed(req)
                if (response.code in listOf(301, 302, 303, 307, 308)) {
                    val location = response.header("Location")
                    response.close()
                    if (location.isNullOrBlank()) {
                        throw IOException("Image redirect missing Location header (HTTP ${response.code}).")
                    }
                    hops += 1
                    if (hops > maxRedirects) {
                        throw IOException("Too many image redirects (max $maxRedirects).")
                    }
                    val resolved = req.url.resolve(location)?.toString()
                        ?: throw IOException("Invalid image redirect URL.")
                    currentUrl = resolved
                    continue
                }
                return response
            }
        }
    }
}
