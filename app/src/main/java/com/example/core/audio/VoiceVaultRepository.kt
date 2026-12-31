package com.example.core.audio

import android.content.Context
import android.media.MediaRecorder
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.UUID
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.CipherInputStream
import javax.crypto.CipherOutputStream
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

data class VoiceSampleInfo(val id: String, val sizeBytes: Long, val updatedAtMillis: Long)

/** Explicitly recorded samples encrypted locally with Android Keystore AES-256-GCM. */
class VoiceVaultRepository(context: Context) {
    private val app = context.applicationContext
    private val directory = File(app.filesDir, "voice_vault").apply { mkdirs() }
    private val cache = File(app.cacheDir, "voice_preview").apply { mkdirs() }
    private val alias = "aci_voice_vault_aes_gcm_v1"

    fun listSamples(): List<VoiceSampleInfo> = directory.listFiles()
        ?.filter { it.isFile && it.extension == "acivoice" }
        ?.map { VoiceSampleInfo(it.nameWithoutExtension, it.length(), it.lastModified()) }
        ?.sortedByDescending { it.updatedAtMillis } ?: emptyList()

    fun saveRecording(recording: File): VoiceSampleInfo {
        require(recording.isFile && recording.length() in 1..(32L * 1024 * 1024)) {
            "Voice recording must be between 1 byte and 32 MB."
        }
        val id = UUID.randomUUID().toString()
        val target = File(directory, "${id}.acivoice")
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        try {
            DataOutputStream(BufferedOutputStream(FileOutputStream(target))).use { output ->
                output.writeInt(cipher.iv.size)
                output.write(cipher.iv)
                CipherOutputStream(output, cipher).use { encrypted ->
                    FileInputStream(recording).use { input -> input.copyTo(encrypted) }
                }
            }
            require(target.isFile && target.length() > cipher.iv.size + 4L) {
                "Encrypted voice sample was not written completely."
            }
            recording.delete()
            return VoiceSampleInfo(id, target.length(), target.lastModified())
        } catch (error: Throwable) {
            target.delete()
            throw error
        }
    }

    fun decryptForPlayback(id: String): File {
        require(id.matches(Regex("[a-f0-9-]{36}"))) { "Invalid voice sample ID." }
        val source = File(directory, "${id}.acivoice")
        require(source.isFile) { "Voice sample not found." }
        val preview = File(cache, "${id}-preview.m4a")
        try {
            DataInputStream(BufferedInputStream(FileInputStream(source))).use { input ->
                val ivSize = input.readInt()
                require(ivSize == 12) { "Invalid encrypted voice sample." }
                val iv = ByteArray(ivSize).also(input::readFully)
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
                CipherInputStream(input, cipher).use { decrypted ->
                    FileOutputStream(preview).use { output -> decrypted.copyTo(output) }
                }
            }
            require(preview.isFile && preview.length() > 0L) { "Voice sample could not be decrypted." }
            return preview
        } catch (error: Throwable) {
            preview.delete()
            throw error
        }
    }

    fun deleteSample(id: String): Boolean {
        require(id.matches(Regex("[a-f0-9-]{36}"))) { "Invalid voice sample ID." }
        val preview = File(cache, "${id}-preview.m4a")
        preview.delete()
        return File(directory, "${id}.acivoice").delete()
    }

    private fun getOrCreateKey(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build()
        )
        return generator.generateKey()
    }
}

/** Microphone is opened only after the user explicitly starts a recording. */
class AciVoiceRecorder(private val context: Context) {
    private var recorder: MediaRecorder? = null
    private var currentFile: File? = null

    @Suppress("DEPRECATION")
    fun start(): File {
        check(recorder == null) { "A recording is already active." }
        val directory = File(context.cacheDir, "voice_recordings").apply { mkdirs() }
        val file = File(directory, "${UUID.randomUUID()}.m4a")
        val instance = if (android.os.Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else MediaRecorder()
        try {
            instance.setAudioSource(MediaRecorder.AudioSource.MIC)
            instance.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            instance.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            instance.setAudioEncodingBitRate(128_000)
            instance.setAudioSamplingRate(44_100)
            instance.setOutputFile(file.absolutePath)
            instance.prepare()
            instance.start()
            recorder = instance
            currentFile = file
            return file
        } catch (error: Throwable) {
            runCatching { instance.reset() }
            runCatching { instance.release() }
            file.delete()
            throw error
        }
    }

    fun stop(): File? {
        val active = recorder ?: return null
        val file = currentFile
        return try {
            active.stop()
            file?.takeIf { it.isFile && it.length() > 0L }
        } catch (_: RuntimeException) {
            file?.delete()
            null
        } finally {
            runCatching { active.reset() }
            runCatching { active.release() }
            recorder = null
            currentFile = null
        }
    }

    fun release() {
        runCatching { recorder?.stop() }
        runCatching { recorder?.release() }
        recorder = null
        currentFile?.delete()
        currentFile = null
    }
}
