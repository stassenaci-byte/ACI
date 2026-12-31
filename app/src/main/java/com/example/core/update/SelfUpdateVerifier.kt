package com.example.core.update

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.example.BuildConfig
import com.example.core.network.UpdateManifestDto
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest

object SelfUpdateVerifier {
    private const val STORAGE_HEADROOM_BYTES = 20L * 1024L * 1024L
    private val SHA256_REGEX = Regex("^[0-9a-fA-F]{64}$")
    private val APK_FILENAME_REGEX = Regex("^[A-Za-z0-9._-]{1,120}\\.apk$")
    private val TAG_REGEX = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")
    private val VERSION_NAME_REGEX = Regex("^[A-Za-z0-9._+-]{1,64}$")
    private val ZIP_MAGIC = byteArrayOf(0x50, 0x4B, 0x03, 0x04)

    fun validateManifest(
        manifest: UpdateManifestDto,
        expectedApplicationId: String = BuildConfig.APPLICATION_ID
    ): String? {
        if (manifest.schemaVersion != 1) {
            return "Unsupported update manifest schema (${manifest.schemaVersion})."
        }
        if (manifest.applicationId != expectedApplicationId) {
            return "Update package ID (${manifest.applicationId}) does not match installed ACI ($expectedApplicationId)."
        }
        if (manifest.versionName.isBlank() || !VERSION_NAME_REGEX.matches(manifest.versionName) || manifest.versionName.contains("..")) {
            return "Update manifest has invalid version_name."
        }
        if (manifest.versionCode <= 0) {
            return "Update manifest has invalid version_code (${manifest.versionCode})."
        }
        if (!TAG_REGEX.matches(manifest.tagName) || manifest.tagName.contains("..")) {
            return "Update manifest has invalid release tag."
        }
        if (!APK_FILENAME_REGEX.matches(manifest.apkFilename) || manifest.apkFilename.contains("..")) {
            return "Update manifest has invalid APK filename."
        }
        if (manifest.apkSizeBytes <= 0L) {
            return "Update manifest has invalid APK size."
        }
        if (!SHA256_REGEX.matches(manifest.apkSha256.trim())) {
            return "Update manifest has invalid SHA-256 checksum."
        }
        manifest.signingCertSha256?.takeIf { it.isNotBlank() }?.let { cert ->
            if (!SHA256_REGEX.matches(cert.trim())) {
                return "Update manifest has invalid signing certificate SHA-256."
            }
        }
        return null
    }

    fun isNewerVersion(installedVersionCode: Int, manifest: UpdateManifestDto): Boolean =
        manifest.versionCode > installedVersionCode

    fun hasSufficientStorage(availableBytes: Long, requiredApkBytes: Long): Boolean =
        availableBytes >= requiredApkBytes + STORAGE_HEADROOM_BYTES

    fun computeSha256Hex(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input ->
            val buffer = ByteArray(32 * 1024)
            while (true) {
                val read = input.read(buffer)
                if (read == -1) break
                digest.update(buffer, 0, read)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    fun hasZipHeader(file: File): Boolean {
        if (!file.exists() || file.length() < 4L) return false
        val header = ByteArray(4)
        FileInputStream(file).use { input ->
            if (input.read(header) != 4) return false
        }
        return header.contentEquals(ZIP_MAGIC)
    }

    fun verifyDownloadedApk(file: File, manifest: UpdateManifestDto): Result<String> {
        if (!file.exists() || !file.isFile) {
            return Result.failure(IllegalStateException("Downloaded APK file is missing."))
        }
        val actualSize = file.length()
        if (actualSize <= 0L) {
            return Result.failure(IllegalStateException("Downloaded APK file is empty."))
        }
        if (manifest.apkSizeBytes > 0L && actualSize != manifest.apkSizeBytes) {
            return Result.failure(
                IllegalStateException("Downloaded APK size mismatch ($actualSize vs expected ${manifest.apkSizeBytes} bytes).")
            )
        }
        if (!hasZipHeader(file)) {
            return Result.failure(IllegalStateException("Downloaded file is not a valid APK archive."))
        }
        val expectedSha = manifest.apkSha256.trim().lowercase()
        val actualSha = computeSha256Hex(file).lowercase()
        if (actualSha != expectedSha) {
            return Result.failure(
                IllegalStateException("SHA-256 verification failed. Expected ${expectedSha.take(12)}…, got ${actualSha.take(12)}….")
            )
        }
        return Result.success(actualSha)
    }

    fun hasInstallPackagesPermission(context: Context): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.packageManager.canRequestPackageInstalls()
        } else {
            true
        }

    fun buildApkInstallIntent(context: Context, apkFile: File): Intent {
        val authority = "${context.packageName}.fileprovider"
        val contentUri: Uri = FileProvider.getUriForFile(context, authority, apkFile)
        return Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(contentUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }

    fun buildInstallPermissionIntent(context: Context): Intent =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}")
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        } else {
            Intent(Settings.ACTION_SECURITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
}
