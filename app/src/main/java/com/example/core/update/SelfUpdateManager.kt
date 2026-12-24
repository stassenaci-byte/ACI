package com.example.core.update

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.StatFs
import android.provider.Settings
import androidx.core.content.FileProvider
import com.example.BuildConfig
import com.example.core.model.AciSettings
import com.example.core.network.BackendApiException
import com.example.core.network.BackendGateway
import com.example.core.network.UpdateManifestDto
import com.example.core.network.checkForAppUpdate
import com.example.core.network.downloadAppUpdateApk
import com.example.core.security.OwnerSessionStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest

enum class UpdatePhase {
    Idle,
    Checking,
    UpToDate,
    UpdateAvailable,
    Downloading,
    Verifying,
    ReadyToInstall,
    PermissionRequired,
    Error
}

data class AppUpdateUiState(
    val installedVersionName: String = BuildConfig.VERSION_NAME,
    val installedVersionCode: Int = BuildConfig.VERSION_CODE,
    val phase: UpdatePhase = UpdatePhase.Idle,
    val latestManifest: UpdateManifestDto? = null,
    val downloadProgress: Float = 0f,
    val downloadedBytes: Long = 0L,
    val totalBytes: Long = 0L,
    val verifiedApkPath: String? = null,
    val verifiedSha256: String? = null,
    val statusMessage: String? = null,
    val errorMessage: String? = null,
    val canRetry: Boolean = false
)

object SelfUpdateVerifier {
    private const val STORAGE_HEADROOM_BYTES = 20L * 1024L * 1024L
    private val SHA256_REGEX = Regex("^[0-9a-fA-F]{64}$")
    private val APK_FILENAME_REGEX = Regex("^[A-Za-z0-9._-]{1,120}\\.apk$")
    private val TAG_REGEX = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")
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
        if (manifest.versionName.isBlank()) {
            return "Update manifest is missing version_name."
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

class SelfUpdateController(
    private val gateway: BackendGateway,
    private val scope: CoroutineScope,
    private val sessionStore: OwnerSessionStore,
    private val effectiveSettings: suspend () -> AciSettings,
    private val updatesDirectoryProvider: () -> File,
    private val installedVersionName: String = BuildConfig.VERSION_NAME,
    private val installedVersionCode: Int = BuildConfig.VERSION_CODE,
    private val expectedApplicationId: String = BuildConfig.APPLICATION_ID,
    private val availableStorageProvider: (File) -> Long = { dir ->
        if (!dir.exists()) dir.mkdirs()
        val stat = StatFs(dir.absolutePath)
        stat.availableBytes
    },
    private val onNotice: (String) -> Unit = {},
    private val onRequireSignedOutState: () -> Unit = {}
) {
    private val _state = MutableStateFlow(
        AppUpdateUiState(
            installedVersionName = installedVersionName,
            installedVersionCode = installedVersionCode
        )
    )
    val state: StateFlow<AppUpdateUiState> = _state.asStateFlow()

    private var downloadJob: Job? = null
    private var lastFailedAction: FailedAction = FailedAction.Check

    private enum class FailedAction { Check, Download }

    fun resetOnSignOut() {
        cancelDownload()
        _state.value = AppUpdateUiState(
            installedVersionName = installedVersionName,
            installedVersionCode = installedVersionCode
        )
    }

    fun checkForUpdates() {
        if (_state.value.phase == UpdatePhase.Checking || _state.value.phase == UpdatePhase.Downloading) {
            return
        }
        scope.launch {
            val settings = effectiveSettings()
            if (settings.workerBaseUrl.isBlank()) {
                lastFailedAction = FailedAction.Check
                val msg = "Configure your Cloudflare Worker HTTPS URL in Settings first."
                _state.update {
                    it.copy(phase = UpdatePhase.Error, errorMessage = msg, statusMessage = null, canRetry = true)
                }
                onNotice(msg)
                return@launch
            }
            if (sessionStore.hydrateCacheIfNeeded() == null) {
                onRequireSignedOutState()
                lastFailedAction = FailedAction.Check
                val msg = "Owner sign-in required before checking for updates."
                _state.update {
                    it.copy(phase = UpdatePhase.Error, errorMessage = msg, statusMessage = null, canRetry = true)
                }
                onNotice(msg)
                return@launch
            }

            _state.update {
                it.copy(
                    phase = UpdatePhase.Checking,
                    statusMessage = "Checking private release feed…",
                    errorMessage = null,
                    canRetry = false
                )
            }

            gateway.checkForAppUpdate(
                rawUrl = settings.workerBaseUrl,
                timeoutSeconds = settings.timeoutSeconds,
                currentVersionCode = installedVersionCode
            ).onSuccess { response ->
                val latest = response.latest
                if (latest == null) {
                    _state.update {
                        it.copy(
                            phase = UpdatePhase.UpToDate,
                            latestManifest = null,
                            verifiedApkPath = null,
                            verifiedSha256 = null,
                            statusMessage = response.message ?: "No published release is available yet.",
                            errorMessage = null,
                            canRetry = false
                        )
                    }
                    return@onSuccess
                }
                val manifestError = SelfUpdateVerifier.validateManifest(latest, expectedApplicationId)
                if (manifestError != null) {
                    lastFailedAction = FailedAction.Check
                    _state.update {
                        it.copy(
                            phase = UpdatePhase.Error,
                            latestManifest = null,
                            errorMessage = manifestError,
                            statusMessage = null,
                            canRetry = true
                        )
                    }
                    onNotice(manifestError)
                    return@onSuccess
                }
                val updateAvailable = SelfUpdateVerifier.isNewerVersion(installedVersionCode, latest)
                if (updateAvailable) {
                    val existingFile = File(updatesDirectoryProvider(), latest.apkFilename)
                    val alreadyVerified = existingFile.exists() &&
                        SelfUpdateVerifier.verifyDownloadedApk(existingFile, latest).isSuccess
                    _state.update {
                        it.copy(
                            phase = if (alreadyVerified) UpdatePhase.ReadyToInstall else UpdatePhase.UpdateAvailable,
                            latestManifest = latest,
                            downloadProgress = if (alreadyVerified) 1f else 0f,
                            downloadedBytes = if (alreadyVerified) latest.apkSizeBytes else 0L,
                            totalBytes = latest.apkSizeBytes,
                            verifiedApkPath = if (alreadyVerified) existingFile.absolutePath else null,
                            verifiedSha256 = if (alreadyVerified) latest.apkSha256.lowercase() else null,
                            statusMessage = if (alreadyVerified) {
                                "ACI ${latest.versionName} is downloaded and SHA-256 verified. Ready to install."
                            } else {
                                "Update available: ACI ${latest.versionName} (build ${latest.versionCode})."
                            },
                            errorMessage = null,
                            canRetry = false
                        )
                    }
                } else {
                    _state.update {
                        it.copy(
                            phase = UpdatePhase.UpToDate,
                            latestManifest = latest,
                            verifiedApkPath = null,
                            verifiedSha256 = null,
                            statusMessage = "ACI is up to date (v$installedVersionName, build $installedVersionCode).",
                            errorMessage = null,
                            canRetry = false
                        )
                    }
                }
            }.onFailure { error ->
                val apiErr = error as? BackendApiException
                if (apiErr?.httpCode == 401 && apiErr.code != "GITHUB_UNAUTHORIZED") {
                    onRequireSignedOutState()
                }
                lastFailedAction = FailedAction.Check
                val msg = apiErr?.message ?: error.localizedMessage ?: "Failed to check for updates."
                _state.update {
                    it.copy(
                        phase = UpdatePhase.Error,
                        statusMessage = null,
                        errorMessage = msg,
                        canRetry = true
                    )
                }
                onNotice(msg)
            }
        }
    }

    fun startUpdateDownloadAndVerify() {
        val manifest = _state.value.latestManifest ?: run {
            checkForUpdates()
            return
        }
        val manifestError = SelfUpdateVerifier.validateManifest(manifest, expectedApplicationId)
        if (manifestError != null) {
            lastFailedAction = FailedAction.Check
            _state.update {
                it.copy(phase = UpdatePhase.Error, errorMessage = manifestError, canRetry = true)
            }
            return
        }
        if (!SelfUpdateVerifier.isNewerVersion(installedVersionCode, manifest)) {
            _state.update {
                it.copy(
                    phase = UpdatePhase.UpToDate,
                    statusMessage = "ACI is already on build $installedVersionCode or newer."
                )
            }
            return
        }

        downloadJob?.cancel()
        downloadJob = scope.launch {
            val settings = effectiveSettings()
            if (settings.workerBaseUrl.isBlank() || sessionStore.hydrateCacheIfNeeded() == null) {
                lastFailedAction = FailedAction.Download
                val msg = "Owner sign-in and valid Worker URL required to download updates."
                _state.update {
                    it.copy(phase = UpdatePhase.Error, errorMessage = msg, canRetry = true)
                }
                onNotice(msg)
                return@launch
            }

            val updatesDir = updatesDirectoryProvider()
            if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                lastFailedAction = FailedAction.Download
                val msg = "Could not create app-private updates folder."
                _state.update { it.copy(phase = UpdatePhase.Error, errorMessage = msg, canRetry = true) }
                return@launch
            }

            val availableBytes = runCatching { availableStorageProvider(updatesDir) }.getOrDefault(Long.MAX_VALUE)
            if (!SelfUpdateVerifier.hasSufficientStorage(availableBytes, manifest.apkSizeBytes)) {
                lastFailedAction = FailedAction.Download
                val neededMb = (manifest.apkSizeBytes / (1024L * 1024L)) + 20L
                val msg = "Insufficient storage space. Free at least ${neededMb} MB and retry."
                _state.update { it.copy(phase = UpdatePhase.Error, errorMessage = msg, canRetry = true) }
                onNotice(msg)
                return@launch
            }

            // Clean old APK files in updates/ so repeated updates never waste storage.
            updatesDir.listFiles()?.forEach { file ->
                if (file.name != manifest.apkFilename) {
                    file.delete()
                }
            }

            val targetFile = File(updatesDir, manifest.apkFilename)
            _state.update {
                it.copy(
                    phase = UpdatePhase.Downloading,
                    downloadProgress = 0f,
                    downloadedBytes = 0L,
                    totalBytes = manifest.apkSizeBytes,
                    verifiedApkPath = null,
                    verifiedSha256 = null,
                    statusMessage = "Downloading ${manifest.apkFilename}…",
                    errorMessage = null,
                    canRetry = false
                )
            }

            try {
                val downloadResult = gateway.downloadAppUpdateApk(
                    rawUrl = settings.workerBaseUrl,
                    timeoutSeconds = settings.timeoutSeconds,
                    tagName = manifest.tagName,
                    expectedSizeBytes = manifest.apkSizeBytes,
                    destinationFile = targetFile
                ) { downloaded, total ->
                    val progress = if (total > 0L) (downloaded.toFloat() / total.toFloat()).coerceIn(0f, 1f) else 0f
                    _state.update {
                        it.copy(
                            phase = UpdatePhase.Downloading,
                            downloadProgress = progress,
                            downloadedBytes = downloaded,
                            totalBytes = if (total > 0L) total else manifest.apkSizeBytes
                        )
                    }
                }

                downloadResult.onFailure { error ->
                    if (error is CancellationException) throw error
                    val apiErr = error as? BackendApiException
                    if (apiErr?.httpCode == 401 && apiErr.code != "GITHUB_UNAUTHORIZED") {
                        onRequireSignedOutState()
                    }
                    lastFailedAction = FailedAction.Download
                    val msg = apiErr?.message ?: error.localizedMessage ?: "APK download failed."
                    _state.update {
                        it.copy(
                            phase = UpdatePhase.Error,
                            downloadProgress = 0f,
                            downloadedBytes = 0L,
                            statusMessage = null,
                            errorMessage = msg,
                            canRetry = true
                        )
                    }
                    onNotice(msg)
                    return@launch
                }

                _state.update {
                    it.copy(
                        phase = UpdatePhase.Verifying,
                        downloadProgress = 1f,
                        downloadedBytes = manifest.apkSizeBytes,
                        statusMessage = "Verifying APK SHA-256 checksum…",
                        errorMessage = null
                    )
                }

                val verifyResult = SelfUpdateVerifier.verifyDownloadedApk(targetFile, manifest)
                verifyResult.onSuccess { shaHex ->
                    _state.update {
                        it.copy(
                            phase = UpdatePhase.ReadyToInstall,
                            verifiedApkPath = targetFile.absolutePath,
                            verifiedSha256 = shaHex,
                            statusMessage = "Verified SHA-256 (${shaHex.take(12)}…). Ready to install ACI ${manifest.versionName}.",
                            errorMessage = null,
                            canRetry = false
                        )
                    }
                    onNotice("ACI ${manifest.versionName} verified and ready to install.")
                }.onFailure { err ->
                    targetFile.delete()
                    lastFailedAction = FailedAction.Download
                    val msg = err.message ?: "APK checksum verification failed. File discarded."
                    _state.update {
                        it.copy(
                            phase = UpdatePhase.Error,
                            verifiedApkPath = null,
                            verifiedSha256 = null,
                            downloadProgress = 0f,
                            downloadedBytes = 0L,
                            statusMessage = null,
                            errorMessage = msg,
                            canRetry = true
                        )
                    }
                    onNotice(msg)
                }
            } catch (_: CancellationException) {
                targetFile.delete()
                File(updatesDir, "${manifest.apkFilename}.tmp").delete()
                _state.update {
                    it.copy(
                        phase = UpdatePhase.UpdateAvailable,
                        downloadProgress = 0f,
                        downloadedBytes = 0L,
                        verifiedApkPath = null,
                        verifiedSha256 = null,
                        statusMessage = "Update download cancelled. You can restart anytime.",
                        errorMessage = null,
                        canRetry = false
                    )
                }
            }
        }
    }

    fun cancelDownload() {
        downloadJob?.cancel()
        downloadJob = null
    }

    fun retry() {
        when (lastFailedAction) {
            FailedAction.Download -> startUpdateDownloadAndVerify()
            FailedAction.Check -> checkForUpdates()
        }
    }

    fun installVerifiedUpdate(context: Context) {
        val current = _state.value
        val manifest = current.latestManifest ?: return
        val apkPath = current.verifiedApkPath ?: return
        val apkFile = File(apkPath)

        val verify = SelfUpdateVerifier.verifyDownloadedApk(apkFile, manifest)
        if (verify.isFailure) {
            apkFile.delete()
            lastFailedAction = FailedAction.Download
            val msg = verify.exceptionOrNull()?.message ?: "APK verification failed before install."
            _state.update {
                it.copy(
                    phase = UpdatePhase.Error,
                    verifiedApkPath = null,
                    verifiedSha256 = null,
                    errorMessage = msg,
                    canRetry = true
                )
            }
            onNotice(msg)
            return
        }

        if (!SelfUpdateVerifier.hasInstallPackagesPermission(context)) {
            _state.update {
                it.copy(
                    phase = UpdatePhase.PermissionRequired,
                    statusMessage = "Allow ACI to install updates in Android Settings, then return and tap Install Update.",
                    errorMessage = null
                )
            }
            runCatching {
                context.startActivity(SelfUpdateVerifier.buildInstallPermissionIntent(context))
            }.onFailure {
                onNotice("Open Android Settings → Install unknown apps → enable ACI.")
            }
            return
        }

        try {
            val installIntent = SelfUpdateVerifier.buildApkInstallIntent(context, apkFile)
            context.startActivity(installIntent)
            _state.update {
                it.copy(
                    phase = UpdatePhase.ReadyToInstall,
                    statusMessage = "Android package installer opened. Approve the update to keep all app data.",
                    errorMessage = null
                )
            }
        } catch (err: ActivityNotFoundException) {
            val msg = "No Android package installer is available on this device."
            _state.update { it.copy(phase = UpdatePhase.Error, errorMessage = msg, canRetry = false) }
            onNotice(msg)
        } catch (err: Exception) {
            val msg = err.localizedMessage ?: "Unable to launch package installer."
            _state.update { it.copy(phase = UpdatePhase.Error, errorMessage = msg, canRetry = true) }
            onNotice(msg)
        }
    }

    fun onResumeCheckPermission(context: Context) {
        if (_state.value.phase == UpdatePhase.PermissionRequired &&
            SelfUpdateVerifier.hasInstallPackagesPermission(context)
        ) {
            _state.update {
                it.copy(
                    phase = UpdatePhase.ReadyToInstall,
                    statusMessage = "Install permission enabled. Tap Install Update to upgrade ACI.",
                    errorMessage = null
                )
            }
        }
    }
}
