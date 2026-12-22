#include "crypto/ecdsa_signer.h"
#include "esp_log.h"
#include "esp_err.h"
#include "esp_random.h"
#include "nvs_flash.h"
#include "nvs.h"
#include "psa/crypto.h"
#include "mbedtls/base64.h"
#include "mbedtls/platform_util.h"
#include <string.h>
#include <stdio.h>

static const char *TAG = "ecdsa_signer";

#define ECDSA_NVS_NS   "rvt_keys"
#define ECDSA_NVS_PRIV "priv_key"

static bool key_ready = false;
static uint8_t g_priv_key[32]; /* P-256 scalar, persisted in NVS */
static mbedtls_svc_key_id_t g_key_handle;
static psa_algorithm_t g_sign_alg = PSA_ALG_ECDSA(PSA_ALG_SHA_256);

static bool import_scalar(const uint8_t scalar[32], psa_algorithm_t alg,
                          mbedtls_svc_key_id_t *out_handle)
{
    psa_key_attributes_t attr = PSA_KEY_ATTRIBUTES_INIT;
    psa_set_key_usage_flags(&attr, PSA_KEY_USAGE_SIGN_HASH | PSA_KEY_USAGE_EXPORT);
    psa_set_key_algorithm(&attr, alg);
    psa_set_key_type(&attr, PSA_KEY_TYPE_ECC_KEY_PAIR(PSA_ECC_FAMILY_SECP_R1));
    psa_set_key_bits(&attr, 256);
    return psa_import_key(&attr, scalar, 32, out_handle) == PSA_SUCCESS;
}

static bool import_scalar_any(const uint8_t scalar[32],
                              mbedtls_svc_key_id_t *out_handle)
{
    const psa_algorithm_t prefs[] = {
        PSA_ALG_DETERMINISTIC_ECDSA(PSA_ALG_SHA_256),
        PSA_ALG_ECDSA(PSA_ALG_SHA_256),
    };
    for (size_t i = 0; i < sizeof(prefs) / sizeof(prefs[0]); i++) {
        if (import_scalar(scalar, prefs[i], out_handle)) {
            g_sign_alg = prefs[i];
            return true;
        }
    }
    return false;
}

static bool generate_scalar(uint8_t out[32])
{
    for (int attempt = 0; attempt < 16; attempt++) {
        esp_fill_random(out, 32);
        mbedtls_svc_key_id_t trial;
        if (import_scalar_any(out, &trial)) {
            psa_destroy_key(trial);
            return true;
        }
    }
    return false;
}

static bool load_or_generate_key(void)
{
    nvs_handle_t h;
    esp_err_t err = nvs_open(ECDSA_NVS_NS, NVS_READWRITE, &h);
    if (err != ESP_OK) return false;

    size_t priv_len = 0;
    err = nvs_get_blob(h, ECDSA_NVS_PRIV, NULL, &priv_len);
    if (err == ESP_OK && priv_len == 32) {
        err = nvs_get_blob(h, ECDSA_NVS_PRIV, g_priv_key, &priv_len);
        nvs_close(h);
        return err == ESP_OK;
    }

    if (!generate_scalar(g_priv_key)) {
        nvs_close(h);
        return false;
    }
    err = nvs_set_blob(h, ECDSA_NVS_PRIV, g_priv_key, 32);
    if (err != ESP_OK) {
        nvs_close(h);
        return false;
    }
    nvs_commit(h);
    nvs_close(h);
    return true;
}

bool rvt_ecdsa_device_key_init(void)
{
    psa_status_t st = psa_crypto_init();
    if (st != PSA_SUCCESS) {
        ESP_LOGE(TAG, "psa_crypto_init failed: %d", (int)st);
        return false;
    }

    if (!load_or_generate_key()) {
        ESP_LOGE(TAG, "Failed to init ECDSA P-256 key");
        return false;
    }

    if (!import_scalar_any(g_priv_key, &g_key_handle)) {
        mbedtls_platform_zeroize(g_priv_key, sizeof(g_priv_key));
        ESP_LOGE(TAG, "psa_import_key failed for stored scalar");
        return false;
    }
    mbedtls_platform_zeroize(g_priv_key, sizeof(g_priv_key));
    key_ready = true;
    ESP_LOGI(TAG, "ECDSA P-256 key initialized (alg=0x%lx)",
             (unsigned long)g_sign_alg);
    return true;
}

bool rvt_ecdsa_device_pubkey_pem(char *pem_out, size_t pem_len)
{
    if (!key_ready || !pem_out || pem_len < 256) return false;

    uint8_t pub_raw[65]; /* uncompressed P-256 point: 0x04 || x(32) || y(32) */
    size_t pub_len = 0;
    psa_status_t st = psa_export_public_key(g_key_handle, pub_raw,
                                            sizeof(pub_raw), &pub_len);
    if (st != PSA_SUCCESS || pub_len != 65) return false;

    static const uint8_t spki_prefix[] = {
        0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2A, 0x86, 0x48, 0xCE, 0x3D,
        0x02, 0x01, 0x06, 0x08, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x03, 0x01,
        0x07, 0x03, 0x42, 0x00,
    };
    uint8_t der[sizeof(spki_prefix) + 65];
    memcpy(der, spki_prefix, sizeof(spki_prefix));
    memcpy(der + sizeof(spki_prefix), pub_raw, 65);

    char b64[160];
    size_t b64_len = 0;
    if (mbedtls_base64_encode((unsigned char *)b64, sizeof(b64), &b64_len,
                              der, sizeof(der)) != 0) {
        return false;
    }

    int n = snprintf(pem_out, pem_len, "-----BEGIN PUBLIC KEY-----\n");
    if (n < 0 || (size_t)n >= pem_len) return false;
    size_t off = (size_t)n;
    for (size_t i = 0; i < b64_len; i += 64) {
        size_t chunk = b64_len - i < 64 ? b64_len - i : 64;
        n = snprintf(pem_out + off, pem_len - off, "%.*s\n", (int)chunk,
                     b64 + i);
        if (n < 0 || off + (size_t)n >= pem_len) return false;
        off += (size_t)n;
    }
    n = snprintf(pem_out + off, pem_len - off,
                 "-----END PUBLIC KEY-----\n");
    if (n < 0 || off + (size_t)n >= pem_len) return false;
    return true;
}

bool rvt_ecdsa_sign(const uint8_t *data, size_t len, uint8_t sig[64])
{
    if (!key_ready || !data || !sig || len == 0) return false;

    uint8_t hash[32];
    size_t hash_len = 0;
    psa_status_t st = psa_hash_compute(PSA_ALG_SHA_256, data, len,
                                       hash, sizeof(hash), &hash_len);
    if (st != PSA_SUCCESS || hash_len != 32) {
        ESP_LOGE(TAG, "psa_hash_compute failed: %d", (int)st);
        return false;
    }

    size_t sig_len = 0;
    st = psa_sign_hash(g_key_handle, g_sign_alg, hash, 32, sig, 64, &sig_len);
    if (st == PSA_ERROR_NOT_SUPPORTED &&
        PSA_ALG_IS_DETERMINISTIC_ECDSA(g_sign_alg)) {
        st = psa_sign_hash(g_key_handle, PSA_ALG_ECDSA(PSA_ALG_SHA_256),
                           hash, 32, sig, 64, &sig_len);
    }
    if (st != PSA_SUCCESS) {
        ESP_LOGE(TAG, "psa_sign_hash failed: %d", (int)st);
        return false;
    }
    if (sig_len != 64) {
        ESP_LOGE(TAG, "unexpected signature length %u (want 64)",
                 (unsigned)sig_len);
        return false;
    }
    return true;
}
