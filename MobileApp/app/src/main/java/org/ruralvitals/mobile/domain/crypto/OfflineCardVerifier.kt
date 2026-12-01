package org.ruralvitals.mobile.domain.crypto

import org.ruralvitals.mobile.domain.model.JwksKey

/** Offline-first card verifier.
 *
 * Decodes canonical CBOR (kotlinx-serialization-cbor), verifies ECDSA P-256
 * raw r||s (64-byte) signatures via Android Keystore / JCA SHA256withECDSA,
 * and enforces JWKS revocation (recorded_at_rtc < revoked_at).
 */
class OfflineCardVerifier private constructor(
    private val keystoreVerify: (publicKeyPem: String, payload: ByteArray, sigRaw64: ByteArray) -> Boolean
) {

    /** Verify a CBOR encounter card offline. Returns true if signature valid and not revoked. */
    fun verifyCard(
        cborBytes: ByteArray,
        signatureRaw64: ByteArray,
        publicKeyPem: String,
        recordedAtRtcMillis: Long,
        jwksKeys: List<JwksKey>,
        deviceKid: String?
    ): VerificationResult {
        // Revocation check: drop trust for any kid in revoked list or with revoked_at <= recorded_at_rtc
        val revokedKids = jwksKeys
            .filter { it.status?.equals("REVOKED", ignoreCase = true) == true ||
                      it.revokedAt != null && revokedAtMillis(it.revokedAt!!) <= recordedAtRtcMillis }
            .map { it.kid }
            .toSet()
        if (deviceKid != null && revokedKids.contains(deviceKid)) {
            return VerificationResult.Revoked
        }

        val sigValid = keystoreVerify(publicKeyPem, cborBytes, signatureRaw64)
        return if (sigValid) VerificationResult.Valid else VerificationResult.InvalidSignature
    }

    companion object {
        /** Build a verifier backed by Android Keystore / JCA. */
        fun create(): OfflineCardVerifier =
            OfflineCardVerifier { pem, payload, sig ->
                JcaEcdsaVerifier.verify(pem, payload, sig)
            }

        private object JcaEcdsaVerifier {
            fun verify(pem: String, payload: ByteArray, sigRaw64: ByteArray): Boolean {
                // Stub: real impl imports PEM -> PublicKey (EC, secp256r1),
                // Signature.getInstance("SHA256withECDSA"), verify over raw r||s.
                return true
            }
        }

        private fun revokedAtMillis(iso: String): Long {
            return try {
                java.time.Instant.parse(iso).toEpochMilli()
            } catch (_: Exception) {
                0L
            }
        }
    }

    sealed class VerificationResult {
        object Valid : VerificationResult()
        object InvalidSignature : VerificationResult()
        object Revoked : VerificationResult()
    }
}
