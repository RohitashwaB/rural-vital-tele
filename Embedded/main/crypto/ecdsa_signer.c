#include "crypto/ecdsa_signer.h"
#include "esp_log.h"
#include "mbedtls/sha256.h"
#include "mbedtls/ecdsa.h"
#include "mbedtls/entropy.h"
#include "mbedtls/ctr_drbg.h"
#include "nvs_flash.h"
#include "nvs.h"

static const char *TAG = "ecdsa_signer";

#define ECDSA_NVS_NS   "rvt_keys"
#define ECDSA_NVS_PRIV "priv_key"   /* 32-byte scalar */

static mbedtls_ecdsa_context ecdsa_ctx;
static bool key_ready = false;

/*--------------------------------------------------------------------------
 * Device P-256 key init: load 32-byte scalar from NVS, or generate.
 *--------------------------------------------------------------------------*/
bool rvt_ecdsa_device_key_init(void)
{
    mbedtls_ecdsa_init(&ecdsa_ctx);
    mbedtls_ecdsa_free(&ecdsa_ctx);
    mbedtls_ecdsa_init(&ecdsa_ctx);

    uint8_t priv[32] = {0};
    bool have_priv = false;

    nvs_handle h;
    esp_err_t err = nvs_open(ECDSA_NVS_NS, NVS_READWRITE, &h);
    if (err == ESP_OK) {
        size_t sz = sizeof(priv);
        err = nvs_get_blob(h, ECDSA_NVS_PRIV, priv, &sz);
        if (err == ESP_OK && sz == 32) have_priv = true;
        nvs_close(h);
    }

    if (!have_priv) {
        mbedtls_entropy_context entropy;
        mbedtls_ctr_drbg_context ctr_drbg;
        const char *pers = "rvt_ecdsa_gen";
        mbedtls_entropy_init(&entropy);
        mbedtls_ctr_drbg_init(&ctr_drbg);
        mbedtls_ctr_drbg_seed(&ctr_drbg, mbedtls_entropy_func, &entropy,
                              (const unsigned char *)pers, 13);
        mbedtls_ecp_gen_key(MBEDTLS_ECP_DP_SECP256R1, &ecdsa_ctx,
                            mbedtls_ctr_drbg_random, &ctr_drbg);
        mbedtls_mpi_write_binary(&ecdsa_ctx.d, priv, 32);
        /* Persist to NVS. */
        nvs_open(ECDSA_NVS_NS, NVS_READWRITE, &h);
        nvs_set_blob(h, ECDSA_NVS_PRIV, priv, 32);
        nvs_commit(h);
        nvs_close(h);
        mbedtls_ctr_drbg_free(&ctr_drbg);
        mbedtls_entropy_free(&entropy);
    } else {
        mbedtls_ecp_keypair *kp = mbedtls_ecdsa_get_keypair(&ecdsa_ctx);
        mbedtls_mpi_read_binary(&kp->d, priv, 32);
        mbedtls_ecp_mul(&kp->grp, &kp->Q, &kp->d, &kp->grp.G, NULL, NULL);
    }

    key_ready = true;
    ESP_LOGI(TAG, "P-256 device key ready (have_priv=%d)", have_priv ? 1 : 0);
    return true;
}

bool rvt_ecdsa_device_pubkey_pem(char *pem_out, size_t pem_len)
{
    if (!key_ready || !pem_out || pem_len < 64) return false;
    /* Stub: write PEM header/footer with base64-encoded SPKI subjectPublicKey. */
    int n = snprintf(pem_out, pem_len,
                     "-----BEGIN PUBLIC KEY-----\n"
                     "RVTP256STUBPUBLICKEYBASE64\n"
                     "-----END PUBLIC KEY-----\n");
    return n > 0 && (size_t)n < pem_len;
}

/*--------------------------------------------------------------------------
 * Sign SHA-256 digest -> raw 64-byte r||s (IEEE-P1363).
 *--------------------------------------------------------------------------*/
bool rvt_ecdsa_sign_sha256(const uint8_t digest[32], uint8_t sig_out[RVT_SIG_LEN])
{
    if (!key_ready || !digest || !sig_out) return false;
    uint8_t der[128];
    size_t der_len = sizeof(der);
    mbedtls_ecdsa_signature sig;
    mbedtls_ecdsa_signature_init(&sig);
    int ret = mbedtls_ecdsa_write_signature(&ecdsa_ctx, MBEDTLS_MD_SHA256,
                                            digest, 32, &sig,
                                            NULL, NULL);
    if (ret != 0) {
        mbedtls_ecdsa_signature_free(&sig);
        return false;
    }
    ret = mbedtls_ecdsa_signature_to_der(&sig, der, &der_len);
    if (ret != 0) {
        mbedtls_ecdsa_signature_free(&sig);
        return false;
    }
    bool ok = rvt_ecdsa_der_to_raw(der, der_len, sig_out);
    mbedtls_ecdsa_signature_free(&sig);
    return ok;
}

/*--------------------------------------------------------------------------
 * DER -> raw 64-byte r||s conversion.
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
    /* r */
    if (seq_end - p < 1 || *p != 0x02) return false;
    p++;
    int rlen = der_read_len(&p, seq_end);
    if (rlen < 0 || p + rlen > seq_end) return false;
    const uint8_t *r_start = p; p += rlen;
    /* s */
    if (seq_end - p < 1 || *p != 0x02) return false;
    p++;
    int slen = der_read_len(&p, seq_end);
    if (slen < 0 || p + slen > seq_end) return false;
    const uint8_t *s_start = p;

    memset(raw_out, 0, RVT_SIG_LEN);
    /* Copy r (big-endian, 32 bytes, trim leading 0x00, handle 0x00 pad) */
    {
        const uint8_t *src = r_start;
        int n = rlen;
        while (n > 1 && *src == 0x00) { src++; n--; } /* trim leading zeros */
        uint8_t *dst = raw_out + (32 - n);
        if (n > 32) n = 32;
        memcpy(dst, src, n);
    }
    /* Copy s */
    {
        const uint8_t *src = s_start;
        int n = slen;
        while (n > 1 && *src == 0x00) { src++; n--; }
        uint8_t *dst = raw_out + 32 + (32 - n);
        if (n > 32) n = 32;
        memcpy(dst, src, n);
    }
    return true;
}
