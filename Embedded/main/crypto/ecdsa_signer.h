#ifndef RVT_ECDSA_SIGNER_H
#define RVT_ECDSA_SIGNER_H

#include "system_contracts.h"
#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>

/*--------------------------------------------------------------------------
 * Hardware-accelerated mbedTLS ECDSA P-256 signer.
 * Signs SHA-256(CBOR bytes) and outputs raw 64-byte IEEE-P1363 r||s
 * (matching backend wire format ecdsa_sig_raw_hex).
 *--------------------------------------------------------------------------*/

/* Sign a SHA-256 digest with the device P-256 private key.
 * digest: 32-byte SHA-256 of raw CBOR.
 * sig_out: 64-byte raw r||s (big-endian, zero-padded).
 * Returns true on success. */
bool rvt_ecdsa_sign_sha256(const uint8_t digest[32],
                           uint8_t sig_out[RVT_SIG_LEN]);

/* Convert mbedTLS DER signature to raw 64-byte r||s (IEEE-P1363).
 * Handles leading-zero trimming and 0x00 padding for high-bit integers. */
bool rvt_ecdsa_der_to_raw(const uint8_t *der, size_t der_len,
                          uint8_t raw_out[RVT_SIG_LEN]);

/* Initialize device P-256 key (generate or load from NVS). */
bool rvt_ecdsa_device_key_init(void);

/* Get device P-256 public key in SPKI PEM form (for backend enrollment). */
bool rvt_ecdsa_device_pubkey_pem(char *pem_out, size_t pem_len);

#endif /* RVT_ECDSA_SIGNER_H */
