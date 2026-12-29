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
