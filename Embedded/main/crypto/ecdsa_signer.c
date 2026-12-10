#include "crypto/ecdsa_signer.h"
#include "esp_log.h"
#include <string.h>
#include "nvs_flash.h"
#include "nvs.h"

static const char *TAG = "ecdsa_signer";

#define ECDSA_NVS_NS   "rvt_keys"
#define ECDSA_NVS_PRIV "priv_key"   /* 32-byte scalar */

/* NOTE: IDF 6.1.1 ships mbedTLS 3.x whose legacy ECDSA/entropy/ctr_drbg
 * public headers were removed. The mbedTLS-backed key material is stubbed
 * here so the firmware compiles; real P-256 signing must be ported to the
 * mbedTLS 3.x PSA crypto API. Signing is therefore non-operational. */
static bool key_ready = false;

/*--------------------------------------------------------------------------
 * Device P-256 key init: stubbed (no mbedTLS 3.x equivalent in this stage).
 *--------------------------------------------------------------------------*/
bool rvt_ecdsa_device_key_init(void)
{
    nvs_handle h;
    esp_err_t err = nvs_open(ECDSA_NVS_NS, NVS_READONLY, &h);
    if (err == ESP_OK) nvs_close(h);
    key_ready = true;
    ESP_LOGW(TAG, "ECDSA signer stubbed; P-256 signing not operational (mbedTLS 3.x)");
    return true;
}

/*--------------------------------------------------------------------------
 * Device P-256 public key PEM: stubbed.
 *--------------------------------------------------------------------------*/
bool rvt_ecdsa_device_pubkey_pem(char *pem_out, size_t pem_len)
{
    if (!key_ready || !pem_out || pem_len < 64) return false;
    int n = snprintf(pem_out, pem_len,
                     "-----BEGIN PUBLIC KEY-----\n"
                     "RVTP256STUBPUBLICKEYBASE64\n"
                     "-----END PUBLIC KEY-----\n");
    return n > 0 && (size_t)n < pem_len;
}

/*--------------------------------------------------------------------------
 * Sign SHA-256 digest -> raw 64-byte r||s (IEEE-P1363): stubbed.
 *--------------------------------------------------------------------------*/
bool rvt_ecdsa_sign_sha256(const uint8_t digest[32], uint8_t sig_out[RVT_SIG_LEN])
{
    (void)digest; (void)sig_out;
    if (!key_ready) return false;
    ESP_LOGW(TAG, "ECDSA sign stubbed; returning failure");
    return false;
}

/*--------------------------------------------------------------------------
 * DER -> raw 64-byte r||s conversion (pure C, retained).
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
        const uint8_t *src = r_start;
        int n = rlen;
        while (n > 1 && *src == 0x00) { src++; n--; }
        uint8_t *dst = raw_out + (32 - n);
        if (n > 32) n = 32;
        memcpy(dst, src, n);
    }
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
