package com.franciscoknebel.providerlimits.data.pairing

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class AesGcmTokenCipher(private val key: (create: Boolean) -> SecretKey) {
    fun encrypt(token: String, binding: ByteArray): String {
        val cipher = Cipher.getInstance(transformation)
        cipher.init(Cipher.ENCRYPT_MODE, key(true))
        cipher.updateAAD(binding)
        val encrypted = cipher.doFinal(token.toByteArray(Charsets.UTF_8))
        return Base64.getEncoder().encodeToString(cipher.iv + encrypted)
    }

    fun decrypt(blob: String, binding: ByteArray): String {
        val bytes = try {
            Base64.getDecoder().decode(blob)
        } catch (_: IllegalArgumentException) {
            throw GeneralSecurityException("Malformed encrypted device credential")
        }
        if (bytes.size <= ivBytes + tagBits / Byte.SIZE_BITS) {
            throw GeneralSecurityException("Incomplete encrypted device credential")
        }

        val cipher = Cipher.getInstance(transformation)
        cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(tagBits, bytes, 0, ivBytes))
        cipher.updateAAD(binding)
        return cipher.doFinal(bytes, ivBytes, bytes.size - ivBytes).toString(Charsets.UTF_8)
    }

    private companion object {
        const val transformation = "AES/GCM/NoPadding"
        const val ivBytes = 12
        const val tagBits = 128
    }
}

internal object AndroidDeviceTokenKey {
    private const val provider = "AndroidKeyStore"
    private const val alias = "provider-limits.device-token.v1"

    @Synchronized
    fun load(create: Boolean): SecretKey {
        val keyStore = KeyStore.getInstance(provider).apply { load(null) }
        (keyStore.getKey(alias, null) as? SecretKey)?.let { return it }
        if (!create) throw GeneralSecurityException("Device credential key is unavailable")

        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, provider).apply {
            init(
                KeyGenParameterSpec.Builder(
                    alias,
                    KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
                )
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setRandomizedEncryptionRequired(true)
                    .setKeySize(256)
                    .build(),
            )
        }.generateKey()
    }
}
