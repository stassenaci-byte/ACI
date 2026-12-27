package com.example.core.notifications

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.example.core.model.OpportunityAlertItem

/**
 * Local Android notification dispatcher for opportunity alerts with duplicate suppression.
 * Never crashes if POST_NOTIFICATIONS is denied on Android 13+ or in unit-test environments.
 */
object OpportunityNotifier {
    const val CHANNEL_ID = "aci_opportunity_alerts"
    private const val CHANNEL_NAME = "ACI Opportunity Alerts"
    private const val PREFS_NAME = "aci_opportunity_notifier_prefs"
    private const val KEY_NOTIFIED_IDS = "notified_dedupe_keys"
    private const val MAX_STORED_KEYS = 200

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                ?: return
            val existing = manager.getNotificationChannel(CHANNEL_ID)
            if (existing == null) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    CHANNEL_NAME,
                    NotificationManager.IMPORTANCE_DEFAULT
                ).apply {
                    description = "Alerts for new eligible opportunities, reopened listings, and expiring saved tasks."
                }
                manager.createNotificationChannel(channel)
            }
        }
    }

    fun hasNotificationPermission(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    fun shouldNotify(dedupeKey: String, alreadyNotified: Set<String>): Boolean {
        return dedupeKey.isNotBlank() && dedupeKey !in alreadyNotified
    }

    fun dispatchNewAlerts(context: Context, alerts: List<OpportunityAlertItem>): Int {
        if (alerts.isEmpty()) return 0
        ensureChannel(context)
        if (!hasNotificationPermission(context)) return 0

        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val seen = prefs.getStringSet(KEY_NOTIFIED_IDS, emptySet())?.toMutableSet() ?: mutableSetOf()
        val manager = NotificationManagerCompat.from(context)
        var posted = 0

        for (alert in alerts.filter { !it.isRead }) {
            if (!shouldNotify(alert.dedupeKey, seen)) continue
            val priority = when (alert.severity) {
                "warning" -> NotificationCompat.PRIORITY_HIGH
                "important" -> NotificationCompat.PRIORITY_DEFAULT
                else -> NotificationCompat.PRIORITY_LOW
            }
            val notification = NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(alert.title.take(80))
                .setContentText(alert.body.take(180))
                .setStyle(NotificationCompat.BigTextStyle().bigText(alert.body))
                .setPriority(priority)
                .setAutoCancel(true)
                .build()
            try {
                manager.notify(alert.dedupeKey.hashCode(), notification)
                seen.add(alert.dedupeKey)
                posted++
            } catch (_: SecurityException) {
                return posted
            }
        }

        if (posted > 0) {
            val trimmed = if (seen.size > MAX_STORED_KEYS) {
                seen.toList().takeLast(MAX_STORED_KEYS).toSet()
            } else {
                seen
            }
            prefs.edit().putStringSet(KEY_NOTIFIED_IDS, trimmed).apply()
        }
        return posted
    }
}
