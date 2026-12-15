#include "crypto/cbor_encoder.h"

#ifdef RVT_NATIVE_HOST
#include <stdio.h>
#define ESP_LOGI(tag, fmt, ...) ((void)0)
#define ESP_LOGW(tag, fmt, ...) ((void)0)
#define ESP_LOGE(tag, fmt, ...) ((void)0)
#define ESP_LOGD(tag, fmt, ...) ((void)0)
typedef int esp_err_t;
#define ESP_OK 0
#define ESP_ERR_INVALID_ARG (-1)
#define ESP_ERR_INVALID_STATE (-2)
#else
#include "esp_log.h"
#include "esp_err.h"
#include <stdio.h>
#endif

#include <string.h>
#include <time.h>

#include "news2.h"
static const char *TAG __attribute__((unused)) = "cbor_encoder";

/*--------------------------------------------------------------------------
 * Canonical CBOR minor types / encoding helpers.
 *--------------------------------------------------------------------------*/
#define CBOR_MAJ_UINT   0
#define CBOR_MAJ_NINT   1
#define CBOR_MAJ_BSTR   2
#define CBOR_MAJ_TSTR   3
#define CBOR_MAJ_ARRAY  4
#define CBOR_MAJ_MAP    5

static int cbor_emit_header(uint8_t *buf, size_t *pos, size_t len,
                            uint8_t major, uint8_t extra, uint64_t val)
{
    (void)extra;
    if (*pos + 1 > len) return -1;
    uint8_t ai;
    if (val < 24) ai = (uint8_t)val;
    else if (val <= 0xFF) ai = 24;
    else if (val <= 0xFFFF) ai = 25;
    else if (val <= 0xFFFFFFFFULL) ai = 26;
    else ai = 27;
    buf[(*pos)++] = (uint8_t)((major << 5) | ai);
    if (val < 24) return 0;
    if (val <= 0xFF) {
        if (*pos + 2 > len) return -1;
        buf[(*pos)++] = (uint8_t)val;
        return 0;
    }
    if (val <= 0xFFFF) {
        if (*pos + 3 > len) return -1;
        buf[(*pos)++] = (uint8_t)(val >> 8);
        buf[(*pos)++] = (uint8_t)val;
        return 0;
    }
    if (val <= 0xFFFFFFFFULL) {
        if (*pos + 5 > len) return -1;
        buf[(*pos)++] = (uint8_t)(val >> 24);
        buf[(*pos)++] = (uint8_t)(val >> 16);
        buf[(*pos)++] = (uint8_t)(val >> 8);
        buf[(*pos)++] = (uint8_t)val;
        return 0;
    }
    if (*pos + 9 > len) return -1;
    for (int i = 7; i >= 0; i--) buf[(*pos)++] = (uint8_t)(val >> (i * 8));
    return 0;
}

int rvt_cbor_append_uint(uint8_t *buf, size_t *pos, size_t len, uint64_t v)
{
    return cbor_emit_header(buf, pos, len, CBOR_MAJ_UINT, 0, v);
}

int rvt_cbor_append_int(uint8_t *buf, size_t *pos, size_t len, int64_t v)
{
    if (v >= 0) return rvt_cbor_append_uint(buf, pos, len, (uint64_t)v);
    return cbor_emit_header(buf, pos, len, CBOR_MAJ_NINT, 0, (uint64_t)(-1 - v));
}

int rvt_cbor_append_bytes(uint8_t *buf, size_t *pos, size_t len,
                          const uint8_t *data, size_t data_len)
{
    int r = cbor_emit_header(buf, pos, len, CBOR_MAJ_BSTR, 0, data_len);
    if (r != 0) return r;
    if (*pos + data_len > len) return -1;
    memcpy(buf + *pos, data, data_len);
    *pos += data_len;
    return 0;
}

int rvt_cbor_append_text(uint8_t *buf, size_t *pos, size_t len, const char *s)
{
    size_t slen = strlen(s);
    int r = cbor_emit_header(buf, pos, len, CBOR_MAJ_TSTR, 0, slen);
    if (r != 0) return r;
    if (*pos + slen > len) return -1;
    memcpy(buf + *pos, s, slen);
    *pos += slen;
    return 0;
}

/* CBOR boolean: major 7, value 20=false (0xF4), 21=true (0xF5). */
static int cbor_put_bool(uint8_t *buf, size_t *pos, size_t len, bool v)
{
    if (*pos + 1 > len) return -1;
    buf[(*pos)++] = v ? 0xF5 : 0xF4;
    return 0;
}

int rvt_cbor_append_map_header(uint8_t *buf, size_t *pos, size_t len, uint8_t n)
{
    return cbor_emit_header(buf, pos, len, CBOR_MAJ_MAP, 0, n);
}

int rvt_cbor_append_array_header(uint8_t *buf, size_t *pos, size_t len, uint8_t n)
{
    return cbor_emit_header(buf, pos, len, CBOR_MAJ_ARRAY, 0, n);
}

/*--------------------------------------------------------------------------
 * UUID text helper (16 bytes -> 36-char hyphenated lowercase UUID tstr).
 * Matches backend encounterPayloadSchema (z.string().uuid()).
 *--------------------------------------------------------------------------*/
static int cbor_put_uuid(uint8_t *buf, size_t *pos, size_t len, const rvt_uuid_t *u)
{
    const uint8_t *b = u->bytes;
    char text[37];
    snprintf(text, sizeof(text),
             "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-"
             "%02x%02x%02x%02x%02x%02x",
             b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
             b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]);
    return rvt_cbor_append_text(buf, pos, len, text);
}

/* CBOR float32: major 7, ai=27 (0xFA) + IEEE-754 BE bytes. */
static int cbor_put_float32(uint8_t *buf, size_t *pos, size_t len, float v)
{
    uint32_t bits;
    memcpy(&bits, &v, sizeof(bits));
    if (*pos + 5 > len) return -1;
    buf[(*pos)++] = 0xFA;
    buf[(*pos)++] = (uint8_t)(bits >> 24);
    buf[(*pos)++] = (uint8_t)(bits >> 16);
    buf[(*pos)++] = (uint8_t)(bits >> 8);
    buf[(*pos)++] = (uint8_t)(bits & 0xFF);
    return 0;
}

/*--------------------------------------------------------------------------
 * ISO-8601 text helper: "YYYY-MM-DDTHH:MM:SSZ".
 *--------------------------------------------------------------------------*/
static int cbor_put_ts(uint8_t *buf, size_t *pos, size_t len, uint32_t unix_secs)
{
    time_t t = (time_t)unix_secs;
    struct tm tm;
    gmtime_r(&t, &tm);
    char ts[32];
    size_t n = strftime(ts, sizeof(ts), "%Y-%m-%dT%H:%M:%SZ", &tm);
    if (n == 0 || n >= sizeof(ts)) return -1;
    return rvt_cbor_append_text(buf, pos, len, ts);
}

/*--------------------------------------------------------------------------
 * Consciousness ACVPU -> CBOR text string.
 *--------------------------------------------------------------------------*/
static const char *acvpu_str(uint8_t acvpu)
{
    switch (acvpu) {
    case RVT_ACVPU_ALERT:      return "ALERT";
    case RVT_ACVPU_CONFUSION:  return "CONFUSION";
    case RVT_ACVPU_VOICE:      return "VOICE";
    case RVT_ACVPU_PAIN:       return "PAIN";
    case RVT_ACVPU_UNRESPONSIVE: return "UNRESPONSIVE";
    default:                   return "ALERT";
    }
}

/*--------------------------------------------------------------------------
 * Triage tier -> CBOR text string.
 *--------------------------------------------------------------------------*/
static const char *tier_str(int8_t tier)
{
    switch (tier) {
    case RVT_TIER_GREEN:  return "GREEN";
    case RVT_TIER_YELLOW: return "YELLOW";
    case RVT_TIER_RED:    return "RED";
    default:              return "GREEN";
    }
}

/*--------------------------------------------------------------------------
 * BP source -> CBOR text string.
 *--------------------------------------------------------------------------*/
static const char *bp_source_str(uint8_t src)
{
    return (src == RVT_BP_SOURCE_MANUAL) ? "MANUAL_CUFF_ENTRY" : "BLE_GATT_0x1810";
}

/*--------------------------------------------------------------------------
 * Canonical key-ordered map encoder.
 *--------------------------------------------------------------------------*/
int rvt_cbor_encode_encounter(const ActiveEncounter_t *enc,
                              uint8_t *out, size_t out_len)
{
    if (!enc || !out || out_len == 0) return -1;
    size_t pos = 0;

    /* Top-level map has 12 keys (canonical order). */
    if (rvt_cbor_append_map_header(out, &pos, out_len, 12) != 0) return -1;

    /* 1. chw_user_id (bstr) */
    if (rvt_cbor_append_text(out, &pos, out_len, "chw_user_id") != 0) return -1;
    if (cbor_put_uuid(out, &pos, out_len, &enc->chw_user_id) != 0) return -1;
    /* 2. card_id (bstr or null) */
    if (rvt_cbor_append_text(out, &pos, out_len, "card_id") != 0) return -1;
    {
        bool all_zero = true;
        for (int i = 0; i < RVT_UUID_LEN; i++) if (enc->card_id.bytes[i] != 0) { all_zero = false; break; }
        if (all_zero) {
            if (pos + 1 > out_len) return -1;
            out[pos++] = 0xF6; /* CBOR simple(22) = null */
        } else if (cbor_put_uuid(out, &pos, out_len, &enc->card_id) != 0) return -1;
    }
    /* 3. device_id */
    if (rvt_cbor_append_text(out, &pos, out_len, "device_id") != 0) return -1;
    if (cbor_put_uuid(out, &pos, out_len, &enc->device_id) != 0) return -1;
    /* 4. encounter_id */
    if (rvt_cbor_append_text(out, &pos, out_len, "encounter_id") != 0) return -1;
    if (cbor_put_uuid(out, &pos, out_len, &enc->encounter_id) != 0) return -1;
    /* 5. facility_id */
    if (rvt_cbor_append_text(out, &pos, out_len, "facility_id") != 0) return -1;
    if (cbor_put_uuid(out, &pos, out_len, &enc->facility_id) != 0) return -1;
    /* 6. news2_inputs (map) */
    if (rvt_cbor_append_text(out, &pos, out_len, "news2_inputs") != 0) return -1;
    if (rvt_cbor_append_map_header(out, &pos, out_len, 3) != 0) return -1;
    {
        const VitalsFrame_t *v = &enc->vitals;
        if (rvt_cbor_append_text(out, &pos, out_len, "respiratory_rate_bpm") != 0) return -1;
        if (rvt_cbor_append_int(out, &pos, out_len, v->rr_bpm) != 0) return -1;
        if (rvt_cbor_append_text(out, &pos, out_len, "supplemental_oxygen") != 0) return -1;
        if (cbor_put_bool(out, &pos, out_len, v->supplemental_o2 != 0) != 0) return -1;
        if (rvt_cbor_append_text(out, &pos, out_len, "consciousness_acvpu") != 0) return -1;
        if (rvt_cbor_append_text(out, &pos, out_len, acvpu_str(v->acvpu)) != 0) return -1;
    }
    /* 7. news2_total_score */
    if (rvt_cbor_append_text(out, &pos, out_len, "news2_total_score") != 0) return -1;
    if (rvt_cbor_append_int(out, &pos, out_len, enc->vitals.news2_total) != 0) return -1;
    /* 8. patient_id */
    if (rvt_cbor_append_text(out, &pos, out_len, "patient_id") != 0) return -1;
    if (cbor_put_uuid(out, &pos, out_len, &enc->patient_id) != 0) return -1;
    /* 9. recorded_at_rtc */
    if (rvt_cbor_append_text(out, &pos, out_len, "recorded_at_rtc") != 0) return -1;
    if (cbor_put_ts(out, &pos, out_len, enc->recorded_at_rtc) != 0) return -1;
    /* 10. ruleset_id */
    if (rvt_cbor_append_text(out, &pos, out_len, "ruleset_id") != 0) return -1;
    if (cbor_put_uuid(out, &pos, out_len, &enc->ruleset_id) != 0) return -1;
    /* 11. triage_tier */
    if (rvt_cbor_append_text(out, &pos, out_len, "triage_tier") != 0) return -1;
    if (rvt_cbor_append_text(out, &pos, out_len, tier_str(enc->vitals.triage_tier)) != 0) return -1;
    /* 12. vitals (map) */
    if (rvt_cbor_append_text(out, &pos, out_len, "vitals") != 0) return -1;
    if (rvt_cbor_append_map_header(out, &pos, out_len, 8) != 0) return -1;
    {
        const VitalsFrame_t *v = &enc->vitals;
        if (rvt_cbor_append_text(out, &pos, out_len, "spo2_pct") != 0) return -1;
        if (rvt_cbor_append_int(out, &pos, out_len, v->spo2_pct_x10 / 10) != 0) return -1;
        if (rvt_cbor_append_text(out, &pos, out_len, "heart_rate_bpm") != 0) return -1;
        if (rvt_cbor_append_int(out, &pos, out_len, v->hr_bpm_x10 / 10) != 0) return -1;
        if (rvt_cbor_append_text(out, &pos, out_len, "body_temp_c") != 0) return -1;
        if (cbor_put_float32(out, &pos, out_len, v->body_temp_c_x10 / 10.0f) != 0) return -1;
        if (rvt_cbor_append_text(out, &pos, out_len, "systolic_bp_mmhg") != 0) return -1;
        if (rvt_cbor_append_int(out, &pos, out_len, v->systolic_bp) != 0) return -1;
        if (rvt_cbor_append_text(out, &pos, out_len, "diastolic_bp_mmhg") != 0) return -1;
        if (rvt_cbor_append_int(out, &pos, out_len, v->diastolic_bp) != 0) return -1;
        if (rvt_cbor_append_text(out, &pos, out_len, "bp_source") != 0) return -1;
        if (rvt_cbor_append_text(out, &pos, out_len, bp_source_str(v->bp_source)) != 0) return -1;
        if (rvt_cbor_append_text(out, &pos, out_len, "signal_quality_idx") != 0) return -1;
        if (rvt_cbor_append_uint(out, &pos, out_len, v->signal_quality) != 0) return -1;
        if (rvt_cbor_append_text(out, &pos, out_len, "measured_at") != 0) return -1;
        if (cbor_put_ts(out, &pos, out_len, enc->recorded_at_rtc) != 0) return -1;
    }

    return (int)pos;
}
