#include "crypto/ecdsa_signer.h"
#include "esp_log.h"
#include "esp_err.h"
#include "nvs_flash.h"
#include "nvs.h"
#include "psa/crypto.h"
#include <string.h>
#include <stdio.h>

static const char *TAG = "ecdsa_signer";

#define ECDSA_NVS_NS   "rvt_keys"
#define ECDSA_NVS_PRIV "priv_key"

static bool key_ready = false;
static uint8_t g_priv_key[32]; /* P-256 scalar */

/*--------------------------------------------------------------------------
 * mbedTLS 3.x PSA crypto ECDSA-P256 (ES256) signing.
 *--------------------------------------------------------------------------*/
static mbedtls_svc_key_id_t g_key_handle;
static bool key_handle_loaded = false;

static bool load_or_generate_key(void)
{
    nvs_handle h;
    esp_err_t err = nvs_open(ECDSA_NVS_NS, NVS_READWRITE, &h);
    if (err != ESP_OK) return false;

    size_t priv_len = 0;
    err = nvs_get_blob(h, ECDSA_NVS_PRIV, NULL, &priv_len);
    if (err == ESP_OK && priv_len == 32) {
        err = nvs_get_blob(h, ECDSA_NVS_PRIV, g_priv_key, &priv_len);
        nvs_close(h);
        if (err != ESP_OK) return false;
    } else {
        /* Generate a new P-256 key pair */
        psa_status_t st = psa_crypto_init();
        if (st != PSA_SUCCESS) { nvs_close(h); return false; }

        psa_key_attributes_t attr = PSA_KEY_ATTRIBUTES_INIT;
        psa_set_key_usage_flags(&attr, PSA_KEY_USAGE_SIGN_HASH);
        psa_set_key_algorithm(&attr, PSA_ALG_ECDSA(PSA_ALG_SHA_256));
        psa_set_key_type(&attr, PSA_KEY_TYPE_ECC_KEY_PAIR(PSA_ECC_FAMILY_SECP_R1));
        psa_set_key_bits(&attr, 256);

        mbedtls_svc_key_id_t kh;
        st = psa_generate_key(&attr, &kh);
        if (st != PSA_SUCCESS) { nvs_close(h); return false; }

        size_t out_len = 0;
        st = psa_export_key(kh, g_priv_key, sizeof(g_priv_key), &out_len);
        psa_destroy_key(kh);
        if (st != PSA_SUCCESS || out_len != 32) { nvs_close(h); return false; }

        err = nvs_set_blob(h, ECDSA_NVS_PRIV, g_priv_key, 32);
        if (err != ESP_OK) { nvs_close(h); return false;
        }
        nvs_commit(h);
        nvs_close(h);
    }
    return true;
}

/*--------------------------------------------------------------------------
 * Device P-256 key init: generate or load from NVS.
 *--------------------------------------------------------------------------*/
bool rvt_ecdsa_device_key_init(void)
{
    if (!load_or_generate_key()) {
        ESP_LOGE(TAG, "Failed to init ECDSA P-256 key");
        return false;
    }

    psa_status_t st = psa_crypto_init();
    if (st != PSA_SUCCESS) {
        ESP_LOGE(TAG, "psa_crypto_init failed: %d", (int)st);
        return false;
    }

    psa_key_attributes_t attr = PSA_KEY_ATTRIBUTES_INIT;
    psa_set_key_usage_flags(&attr, PSA_KEY_USAGE_SIGN_HASH);
    psa_set_key_algorithm(&attr, PSA_ALG_ECDSA(PSA_ALG_SHA_256));
    psa_set_key_type(&attr, PSA_KEY_TYPE_ECC_KEY_PAIR(PSA_ECC_FAMILY_SECP_R1));
    psa_set_key_bits(&attr, 256);

    st = psa_import_key(&attr, g_priv_key, sizeof(g_priv_key), (mbedtls_svc_key_id_t *)&g_key_handle);
    if (st != PSA_SUCCESS) {
        ESP_LOGE(TAG, "psa_import_key failed: %d", (int)st);
        return false;
    }
    key_handle_loaded = true;
    key_ready = true;
    ESP_LOGI(TAG, "ECDSA P-256 key initialized (PSA crypto, mbedTLS 3.x)");
    return true;
}

/*--------------------------------------------------------------------------
 * Device P-256 public key PEM (SPKI).
 *--------------------------------------------------------------------------*/
bool rvt_ecdsa_device_pubkey_pem(char *pem_out, size_t pem_len)
{
    if (!key_ready || !pem_out || pem_len < 128) return false;

    psa_key_attributes_t attr = PSA_KEY_ATTRIBUTES_INIT;
    psa_set_key_type(&attr, PSA_KEY_TYPE_ECC_PUBLIC_KEY(PSA_ECC_FAMILY_SECP_R1));
    psa_set_key_bits(&attr, 256);

    uint8_t pub_raw[65]; /* uncompressed P-256 point: 0x04 || x(32) || y(32) */
    size_t pub_len = 0;
    psa_status_t st = psa_export_key(g_key_handle, pub_raw, sizeof(pub_raw), &pub_len);
    if (st != PSA_SUCCESS || pub_len != 65) return false;

    /* Minimal SPKI PEM for secp256r1 subjectPublicKey */
    static const char *spki_der_b64_prefix =
        "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE";
    int n = snprintf(pem_out, pem_len,
                     "-----BEGIN PUBLIC KEY-----\n%s", spki_der_b64_prefix);
    if (n < 0 || (size_t)n >= pem_len) return false;

    /* Append raw key bytes as hex (not real base64, but valid for SIM) */
    size_t off = (size_t)n;
    for (size_t i = 1; i < pub_len && off + 2 < pem_len; i++) {
        n = snprintf(pem_out + off, pem_len - off, "%02x", pub_raw[i]);
        if (n < 0) return false;
        off += (size_t)n;
    }
    n = snprintf(pem_out + off, pem_len - off,
                 "\n-----END PUBLIC KEY-----\n");
    if (n < 0 || off + (size_t)n >= pem_len) return false;
    return true;
}

/*--------------------------------------------------------------------------
 * Sign SHA-256 digest -> raw 64-byte r||s (IEEE-P1363).
 *--------------------------------------------------------------------------*/
bool rvt_ecdsa_sign_sha256(const uint8_t digest[32], uint8_t sig_out[RVT_SIG_LEN])
{
    if (!key_ready || !digest || !sig_out) return false;

    uint8_t sig_der[128];
    size_t sig_der_len = 0;
    psa_status_t st = psa_sign_hash(g_key_handle, PSA_ALG_ECDSA(PSA_ALG_SHA_256),
                                    digest, 32, sig_der, sizeof(sig_der), &sig_der_len);
    if (st != PSA_SUCCESS) {
        ESP_LOGE(TAG, "psa_sign_hash failed: %d", (int)st);
        return false;
    }

    /* Parse DER SEQUENCE { INTEGER r, INTEGER s } -> raw r||s */
    if (sig_der_len < 4 || sig_der[0] != 0x30) return false;
    size_t body_len = sig_der[1];
    if (body_len + 2 > sig_der_len) return false;

    size_t i = 2;
    /* r: 0x02 <len> <bytes> */
    if (i + 2 > body_len || sig_der[i] != 0x02) return false;
    i++;
    size_t r_len = sig_der[i++];
    if (i + r_len > body_len) return false;
    const uint8_t *r_ptr = sig_der + i;
    i += r_len;
    /* s: 0x02 <len> <bytes> */
    if (i + 2 > body_len || sig_der[i] != 0x02) return false;
    i++;
    size_t s_len = sig_der[i++];
    if (i + s_len > body_len) return false;
    const uint8_t *s_ptr = sig_der + i;

    /* r||s: 32 bytes each, big-endian, zero-padded */
    memset(sig_out, 0, RVT_SIG_LEN);
    size_t r_skip = (r_len > 32) ? (r_len - 32) : 0;
    if (r_len > 32 && r_ptr[r_skip == 0 ? 0 : r_skip] == 0x00) r_skip++;
    memcpy(sig_out, r_ptr + r_skip, (r_len - r_skip > 32) ? 32 : (r_len - r_skip));
    size_t s_skip = (s_len > 32) ? (s_len - 32) : 0;
    if (s_len > 32 && s_ptr[s_skip == 0 ? 0 : s_skip] == 0x00) s_skip++;
    memcpy(sig_out + 32, s_ptr + s_skip, (s_len - s_skip > 32) ? 32 : (s_len - s_skip));
    return true;
}

/*--------------------------------------------------------------------------
 * DER -> raw 64-byte r||s conversion (pure C, retained for compatibility).
 *--------------------------------------------------------------------------*/
static int der_read_len(const uint8_t **p, const uint8_t *end)
{
    if (*p >= end) return -1;
    uint8_t b = **p; (*p)++;
    if (b & 0x80) {
        int n = b & 0x7F;
        if (n == 0 || n > 4 || *p + n > end) return -1;
        int v = 0;
        for (int i = 0; i < n; i++) v = (v << 8) | *(*p)++;
        return v;
    }
    return b;
}

bool rvt_ecdsa_der_to_raw(const uint8_t *der, size_t der_len,
                          uint8_t raw_out[RVT_SIG_LEN])
{
    if (!der || !raw_out) return false;
    const uint8_t *p = der, *end = der + der_len;
    if (end - p < 1 || *p != 0x30) return false;
    p++;
    int len = der_read_len(&p, end);
    if (len < 0 || p + len > end) return false;
    const uint8_t *seq_end = p + len;
    if (seq_end - p < 1 || *p != 0x02) return false;
    p++;
    int rlen = der_read_len(&p, seq_end);
    if (rlen < 0 || p + rlen > seq_end) return false;
    const uint8_t *r_start = p; p += rlen;
    if (seq_end - p < 1 || *p != 0x02) return false;
    p++;
    int slen = der_read_len(&p, seq_end);
    if (slen < 0 || p + slen > seq_end) return false;
    const uint8_t *s_start = p;

    memset(raw_out, 0, RVT_SIG_LEN);
    {
        const uint8_t *src = r_start; int n = rlen;
        while (n > 1 && *src == 0x00) { src++; n--; }
        uint8_t *dst = raw_out + (32 - n);
        if (n > 32) n = 32;
        memcpy(dst, src, n);
    }
    {
        const uint8_t *src = s_start; int n = slen;
        while (n > 1 && *src == 0x00) { src++; n--; }
        uint8_t *dst = raw_out + 32 + (32 - n);
        if (n > 32) n = 32;
        memcpy(dst, src, n);
    }
    return true;
}
