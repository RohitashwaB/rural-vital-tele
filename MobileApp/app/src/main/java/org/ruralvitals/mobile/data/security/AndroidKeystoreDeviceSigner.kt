package org.ruralvitals.mobile.data.security

import android.os.Build
import android.provider.Settings
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import dagger.hilt.android.qualifiers.ApplicationContext
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class AndroidKeystoreDeviceSigner @Inject constructor(
    @ApplicationContext private val context: Context
) {
    companion object {
        private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
        private const val KEY_ALIAS = "rural_vitals_device_ec_p256"
    }

    fun getHardwareSerial(): String {
        val androidId = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
            ?: "unknown-device"
        return "AND-${Build.MODEL.replace("\\s+".toRegex(), "")}-$androidId".take(64)
    }

    @Synchronized
    fun ensureKeyPairExists() {
        val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        if (ks.containsAlias(KEY_ALIAS)) return

        val kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE_PROVIDER)
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY
        )
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .build()
        kpg.initialize(spec)
        kpg.generateKeyPair()
    }

    fun getPublicKeyPem(): String {
        ensureKeyPairExists()
        val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        val cert = ks.getCertificate(KEY_ALIAS)
            ?: error("EC P-256 certificate missing from AndroidKeyStore")
        val spkiB64 = Base64.encodeToString(cert.publicKey.encoded, Base64.NO_WRAP)
        val chunked = spkiB64.chunked(64).joinToString("\n")
        return "-----BEGIN PUBLIC KEY-----\n$chunked\n-----END PUBLIC KEY-----"
    }

    fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
    }

    /** Signs payload with SHA256withECDSA and returns 64-byte raw (r || s) lowercase hex. */
    fun signRawHex(payload: ByteArray): String {
        ensureKeyPairExists()
        val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        val privateKey = ks.getKey(KEY_ALIAS, null) as PrivateKey
        val sig = Signature.getInstance("SHA256withECDSA").apply {
            initSign(privateKey)
            update(payload)
        }
        val derBytes = sig.sign()
        val raw64 = derToRawP256(derBytes)
        return raw64.joinToString("") { "%02x".format(it) }
    }

    private fun derToRawP256(der: ByteArray): ByteArray {
        // ASN.1 DER: 0x30 <len> 0x02 <rLen> <rBytes> 0x02 <sLen> <sBytes>
        var offset = 2
        if (der[1].toInt() and 0x80 != 0) {
            offset += (der[1].toInt() and 0x7F)
        }
        require(der[offset] == 0x02.toByte()) { "Invalid DER sequence for ECDSA r" }
        val rLen = der[offset + 1].toInt() and 0xFF
        val rStart = offset + 2
        val rBytes = der.copyOfRange(rStart, rStart + rLen)

        val sTagIdx = rStart + rLen
        require(der[sTagIdx] == 0x02.toByte()) { "Invalid DER sequence for ECDSA s" }
        val sLen = der[sTagIdx + 1].toInt() and 0xFF
        val sStart = sTagIdx + 2
        val sBytes = der.copyOfRange(sStart, sStart + sLen)

        val out = ByteArray(64)
        copyFixed32(rBytes, out, 0)
        copyFixed32(sBytes, out, 32)
        return out
    }

    private fun copyFixed32(src: ByteArray, dst: ByteArray, dstOffset: Int) {
        val trimmed = if (src.size > 32 && src[0] == 0x00.toByte()) {
            src.copyOfRange(src.size - 32, src.size)
        } else {
            src
        }
        val pad = 32 - trimmed.size
        trimmed.copyInto(dst, destinationOffset = dstOffset + pad.coerceAtLeast(0))
    }
}
