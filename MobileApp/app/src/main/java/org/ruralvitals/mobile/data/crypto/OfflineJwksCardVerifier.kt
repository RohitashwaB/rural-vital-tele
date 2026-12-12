package org.ruralvitals.mobile.data.crypto

import android.util.Base64
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.cbor.Cbor
import kotlinx.serialization.decodeFromByteArray
import kotlinx.serialization.json.Json
import org.ruralvitals.mobile.data.local.AppDatabase
import org.ruralvitals.mobile.data.remote.Jwk
import org.ruralvitals.mobile.data.security.AndroidKeystoreDeviceSigner
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.PublicKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.security.spec.X509EncodedKeySpec
import javax.inject.Inject
import javax.inject.Singleton

enum class CardVerificationStatus {
    VERIFIED_DEVICE_KEY,
    VERIFIED_JWKS,
    KEY_REVOKED,
    UNVERIFIED_SIGNATURE,
    MALFORMED_PAYLOAD
}

data class VerifiedCardEncounter(
    val status: CardVerificationStatus,
    val encounter: CanonicalEncounterCbor?,
    val detailMessage: String
)

@Singleton
class OfflineJwksCardVerifier @Inject constructor(
    private val db: AppDatabase,
    private val deviceSigner: AndroidKeystoreDeviceSigner,
    private val json: Json
) {
    @OptIn(ExperimentalSerializationApi::class)
    private val cbor = Cbor { ignoreUnknownKeys = true }

    @OptIn(ExperimentalSerializationApi::class)
    suspend fun decodeAndVerify(
        cborBytes: ByteArray,
        ecdsaSigRawHex: String? = null,
        kid: String? = null
    ): VerifiedCardEncounter {
        if (cborBytes.isEmpty()) {
            return VerifiedCardEncounter(
                status = CardVerificationStatus.MALFORMED_PAYLOAD,
                encounter = null,
                detailMessage = "Empty smart card payload"
            )
        }

        val parsed = runCatching {
            cbor.decodeFromByteArray<CanonicalEncounterCbor>(cborBytes)
        }.getOrElse {
            return VerifiedCardEncounter(
                status = CardVerificationStatus.MALFORMED_PAYLOAD,
                encounter = null,
                detailMessage = "Unable to decode CBOR encounter structure"
            )
        }

        if (ecdsaSigRawHex.isNullOrBlank()) {
            return VerifiedCardEncounter(
                status = CardVerificationStatus.UNVERIFIED_SIGNATURE,
                encounter = parsed,
                detailMessage = "CBOR decoded offline • detached ECDSA signature not attached"
            )
        }

        val sigBytes = hexToBytes(ecdsaSigRawHex) ?: return VerifiedCardEncounter(
            status = CardVerificationStatus.UNVERIFIED_SIGNATURE,
            encounter = parsed,
            detailMessage = "Invalid hex signature encoding"
        )

        // 1. Check against local AndroidKeystore EC P-256 public key first
        val localPubKey = loadLocalKeystorePublicKey()
        if (localPubKey != null && verifyRawP256(localPubKey, cborBytes, sigBytes)) {
            return VerifiedCardEncounter(
                status = CardVerificationStatus.VERIFIED_DEVICE_KEY,
                encounter = parsed,
                detailMessage = "Verified with local hardware EC P-256 key"
            )
        }

        // 2. Check against cached JWKS keys in Room
        val lookupKid = kid ?: parsed.deviceId
        val cachedEntity = db.jwksDao().get(lookupKid)
        if (cachedEntity != null) {
            if (cachedEntity.revokedAt != null || cachedEntity.status?.uppercase() == "REVOKED") {
                return VerifiedCardEncounter(
                    status = CardVerificationStatus.KEY_REVOKED,
                    encounter = parsed,
                    detailMessage = "Device signing key $lookupKid has been REVOKED"
                )
            }
            val jwk = runCatching { json.decodeFromString<Jwk>(cachedEntity.jwkJson) }.getOrNull()
            val pubKey = jwk?.let(::jwkToEcPublicKey)
            if (pubKey != null && verifyRawP256(pubKey, cborBytes, sigBytes)) {
                return VerifiedCardEncounter(
                    status = CardVerificationStatus.VERIFIED_JWKS,
                    encounter = parsed,
                    detailMessage = "Verified offline against cached JWKS ($lookupKid)"
                )
            }
        }

        return VerifiedCardEncounter(
            status = CardVerificationStatus.UNVERIFIED_SIGNATURE,
            encounter = parsed,
            detailMessage = "Signature did not match cached JWKS keys"
        )
    }

    private fun loadLocalKeystorePublicKey(): PublicKey? = runCatching {
        val pem = deviceSigner.getPublicKeyPem()
            .replace("-----BEGIN PUBLIC KEY-----", "")
            .replace("-----END PUBLIC KEY-----", "")
            .replace("\\s+".toRegex(), "")
        val der = Base64.decode(pem, Base64.DEFAULT)
        KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(der))
    }.getOrNull()

    private fun jwkToEcPublicKey(jwk: Jwk): PublicKey? = runCatching {
        val xBytes = Base64.decode(jwk.x, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
        val yBytes = Base64.decode(jwk.y, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
        val point = ECPoint(BigInteger(1, xBytes), BigInteger(1, yBytes))
        val params = AlgorithmParameters.getInstance("EC").apply {
            init(ECGenParameterSpec("secp256r1"))
        }
        val ecSpec = params.getParameterSpec(ECParameterSpec::class.java)
        KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(point, ecSpec))
    }.getOrNull()

    private fun verifyRawP256(publicKey: PublicKey, message: ByteArray, rawSig64: ByteArray): Boolean {
        if (rawSig64.size != 64) return false
        val derSig = rawP256ToDer(rawSig64)
        return runCatching {
            Signature.getInstance("SHA256withECDSA").apply {
                initVerify(publicKey)
                update(message)
            }.verify(derSig)
        }.getOrDefault(false)
    }

    private fun rawP256ToDer(raw64: ByteArray): ByteArray {
        val r = BigInteger(1, raw64.copyOfRange(0, 32)).toByteArray()
        val s = BigInteger(1, raw64.copyOfRange(32, 64)).toByteArray()
        val totalLen = 2 + r.size + 2 + s.size
        val out = ByteArray(2 + totalLen)
        out[0] = 0x30
        out[1] = totalLen.toByte()
        out[2] = 0x02
        out[3] = r.size.toByte()
        r.copyInto(out, 4)
        val sOffset = 4 + r.size
        out[sOffset] = 0x02
        out[sOffset + 1] = s.size.toByte()
        s.copyInto(out, sOffset + 2)
        return out
    }

    private fun hexToBytes(hex: String): ByteArray? {
        val clean = hex.trim()
        if (clean.length % 2 != 0) return null
        return runCatching {
            ByteArray(clean.length / 2) { i ->
                clean.substring(i * 2, i * 2 + 2).toInt(16).toByte()
            }
        }.getOrNull()
    }
}
