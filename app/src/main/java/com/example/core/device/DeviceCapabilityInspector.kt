package com.example.core.device

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.StatFs
import com.example.core.model.DeviceCapabilityReport

/**
 * Reads actual Android hardware telemetry without fabricating local AI model readiness.
 */
object DeviceCapabilityInspector {

    fun inspect(context: Context): DeviceCapabilityReport {
        val appContext = context.applicationContext
        val activityManager = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val memoryInfo = ActivityManager.MemoryInfo()
        activityManager?.getMemoryInfo(memoryInfo)

        val totalRamMb = (memoryInfo.totalMem / (1024L * 1024L)).coerceAtLeast(0L)
        val availableRamMb = (memoryInfo.availMem / (1024L * 1024L)).coerceAtLeast(0L)
        val isLowRam = activityManager?.isLowRamDevice ?: false
        val cpuCores = Runtime.getRuntime().availableProcessors().coerceAtLeast(1)

        val availableStorageMb = runCatching {
            val stat = StatFs(appContext.filesDir.absolutePath)
            (stat.availableBytes / (1024L * 1024L)).coerceAtLeast(0L)
        }.getOrDefault(0L)

        return classify(
            totalRamMb = totalRamMb,
            availableRamMb = availableRamMb,
            availableStorageMb = availableStorageMb,
            cpuCores = cpuCores,
            isLowRamDevice = isLowRam,
            sdkInt = Build.VERSION.SDK_INT
        )
    }

    internal fun classify(
        totalRamMb: Long,
        availableRamMb: Long,
        availableStorageMb: Long,
        cpuCores: Int,
        isLowRamDevice: Boolean,
        sdkInt: Int
    ): DeviceCapabilityReport {
        val (tier, explanation) = when {
            isLowRamDevice || totalRamMb < 3_500L || availableStorageMb < 1_500L -> {
                "cloud_preferred" to "Cloud inference recommended. Device memory or free storage is tight; no local LLM is bundled."
            }
            totalRamMb >= 7_500L && availableRamMb >= 2_500L && availableStorageMb >= 4_000L && cpuCores >= 6 -> {
                "small_local_possible" to "Hardware can likely run a compact quantized model in the future, but ACI currently routes through cloud/endpoint adapters (no local weights bundled)."
            }
            else -> {
                "tiny_quantized_possible" to "Hardware could support very small offline helpers (e.g., OCR/TTS or tiny models). Heavy reasoning stays on cloud/endpoint adapters."
            }
        }
        return DeviceCapabilityReport(
            totalRamMb = totalRamMb,
            availableRamMb = availableRamMb,
            availableStorageMb = availableStorageMb,
            cpuCores = cpuCores,
            isLowRamDevice = isLowRamDevice,
            sdkInt = sdkInt,
            recommendedTier = tier,
            explanation = explanation
        )
    }
}
