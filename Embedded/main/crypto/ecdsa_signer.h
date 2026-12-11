#ifndef RVT_ECDSA_SIGNER_H
#define RVT_ECDSA_SIGNER_H

#include "system_contracts.h"
#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>

/*--------------------------------------------------------------------------
 * Hardware-accelerated mbedTLS ECDSA P-256 signer (PSA Crypto).
 *
 * rvt_ecdsa_sign() hashes the input with SHA-256 (psa_hash_compute) and
 * signs the 32-byte digest with psa_sign_hash, preferring deterministic
 * ECDSA (RFC 6979) when the build supports it. PSA returns the signature
 * already as raw 64-byte r||s (IEEE-P1363), matching the backend wire
 * format ecdsa_sig_raw_hex; no DER transcoding is involved.
 *--------------------------------------------------------------------------*/

/* Sign arbitrary data: SHA-256(data) then ECDSA-P256 sign-hash.
 * sig: 64-byte raw r||s (big-endian, zero-padded). Returns true on success. */
bool rvt_ecdsa_sign(const uint8_t *data, size_t len, uint8_t sig[64]);

/* Initialize device P-256 key (generate or load from NVS). */
bool rvt_ecdsa_device_key_init(void);

/* Get device P-256 public key in SPKI PEM form (for backend enrollment). */
bool rvt_ecdsa_device_pubkey_pem(char *pem_out, size_t pem_len);

#endif /* RVT_ECDSA_SIGNER_H */
