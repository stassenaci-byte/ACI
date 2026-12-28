package com.example.ui.components

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.TransactionTooLargeException
import androidx.core.content.ContextCompat

sealed class ClipboardCopyResult {
    data class Success(val charCount: Int) : ClipboardCopyResult()
    data class Failure(val reason: String) : ClipboardCopyResult()
}

/**
 * Reliable, honest clipboard helper compatible with Compose UI 1.7.x (BOM 2024.09.00)
 * and Android API 24–37+. Never reports success when content is empty, clipboard is
 * unavailable, payload exceeds Binder safety limits, or write verification fails.
 */
object AciClipboard {
    // Stay well below Android's ~1 MB Binder transaction limit.
    private const val MAX_CLIPBOARD_BYTES = 400_000

    fun resolveClipboardManager(context: Context): ClipboardManager? {
        return ContextCompat.getSystemService(context, ClipboardManager::class.java)
            ?: (context.applicationContext?.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager)
            ?: (context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager)
    }

    fun copyPlainText(
        context: Context,
        label: String,
        text: String,
        clipboardManager: ClipboardManager? = resolveClipboardManager(context)
    ): ClipboardCopyResult {
        if (text.isEmpty()) {
            return ClipboardCopyResult.Failure("Nothing to copy.")
        }
        val byteSize = text.toByteArray(Charsets.UTF_8).size
        if (byteSize > MAX_CLIPBOARD_BYTES) {
            return ClipboardCopyResult.Failure(
                "Text is too large for clipboard (${byteSize / 1024} KB). Select a shorter section to copy."
            )
        }
        val manager = clipboardManager
            ?: return ClipboardCopyResult.Failure("Clipboard service is unavailable on this device.")

        return try {
            val clip = ClipData.newPlainText(label, text)
            manager.setPrimaryClip(clip)

            // Verify write honestly when Android permits immediate readback.
            val readbackResult = runCatching {
                val primary = manager.primaryClip
                if (primary != null && primary.itemCount > 0) {
                    val copied = primary.getItemAt(0).coerceToText(context)?.toString()
                    copied == text
                } else {
                    manager.hasPrimaryClip()
                }
            }.getOrNull()

            when (readbackResult) {
                false -> ClipboardCopyResult.Failure("System clipboard did not accept the copied text.")
                else -> ClipboardCopyResult.Success(charCount = text.length)
            }
        } catch (_: TransactionTooLargeException) {
            ClipboardCopyResult.Failure("Text is too large for the Android clipboard. Select a shorter section.")
        } catch (_: SecurityException) {
            ClipboardCopyResult.Failure("Clipboard access was denied by the system.")
        } catch (ex: RuntimeException) {
            ClipboardCopyResult.Failure(ex.localizedMessage?.takeIf { it.isNotBlank() } ?: "Could not copy text.")
        }
    }
}
