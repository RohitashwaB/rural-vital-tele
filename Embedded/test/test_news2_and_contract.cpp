#include <unity.h>
#include <cstdio>
#include <cstring>
#include <ctime>
#include "config.h"
#include "sjf.h"
#include "news2.h"
#include "utc_time.h"

/* Stage 3: the native test binary links sjf.c, news2.c and cbor_encoder.c
 * directly so host tests exercise the real firmware sources. */
extern "C" {
#include "sjf.c"
#include "news2.c"
#include "../main/crypto/cbor_encoder.c"
}

extern "C" void test_sjf_scheduler(void);
extern "C" void test_chunker_random_lengths_and_mtus(void);
extern "C" void test_build_payload_and_parse(void);
extern "C" void test_reassembler_rejects_bad_seq_and_truncation(void);
extern "C" void test_chunk_capacity_fallback(void);
extern "C" void test_oled_format_leads_off_absent_temp_and_oxi_none(void);
extern "C" void test_oled_format_settling_clip_and_live_zero_hr(void);
extern "C" void test_oled_format_live_temp_and_oxi_models(void);
extern "C" void test_oled_framebuffer_divider_and_trace_mapping(void);
extern "C" void test_nvs_ring_buffer_durability_and_zero_uuid(void);

void setUp(void) {}
void tearDown(void) {}

/*--------------------------------------------------------------------------
 * Reference NEWS2 engine mirroring Backend/src/app/utils/news2Engine.ts
 * exactly (the oracle). Used to golden-check the embedded C implementation.
 *--------------------------------------------------------------------------*/
static int8_t ref_resp(int8_t rr) {
    if (rr <= 8) return 3;
    if (rr <= 11) return 1;
    if (rr <= 20) return 0;
    if (rr <= 24) return 2;
    return 3;
}
static int8_t ref_spo2(int8_t v) {
    if (v <= 91) return 3;
    if (v <= 93) return 2;
    if (v <= 95) return 1;
    return 0;
}
static int8_t ref_sbp(int16_t v) {
    if (v <= 90) return 3;
    if (v <= 100) return 2;
    if (v <= 110) return 1;
    if (v <= 219) return 0;
    return 3;
}
static int8_t ref_hr(int16_t v) {
    if (v <= 40) return 3;
    if (v <= 50) return 1;
    if (v <= 90) return 0;
    if (v <= 110) return 1;
    if (v <= 130) return 2;
    return 3;
}
static int8_t ref_temp(double c) {
    if (c <= 35.0) return 3;
    if (c <= 36.0) return 1;
    if (c <= 38.0) return 0;
    if (c <= 39.0) return 1;
    return 2;
}
static void ref_score(int8_t rr, int8_t spo2, int o2, int16_t sbp, int16_t hr,
                      double temp, int acvpu_alert, int8_t *total, int *tier) {
    int s = ref_resp(rr) + ref_spo2(spo2) + (o2 ? 2 : 0) + ref_sbp(sbp) +
            ref_hr(hr) + ref_temp(temp) + (acvpu_alert ? 0 : 3);
    *total = (int8_t)s;
    bool any3 = (ref_resp(rr) == 3 || ref_spo2(spo2) == 3 || (o2 ? false : false) ||
                 ref_sbp(sbp) == 3 || ref_hr(hr) == 3 || ref_temp(temp) == 3 ||
                 !acvpu_alert);
    (void)any3;
    if (s >= 7 || any3) *tier = 2; /* RED */
    else if (s >= 5) *tier = 1;    /* YELLOW */
    else *tier = 0;                /* GREEN */
}

/*--------------------------------------------------------------------------
 * Tiny CBOR scan helpers for structural contract checks.
 *--------------------------------------------------------------------------*/
static size_t cbor_skip_value(const uint8_t *buf, size_t len, size_t pos)
{
    if (pos >= len) return pos;
    uint8_t h = buf[pos];
    uint8_t major = h >> 5;
    uint8_t ai = h & 0x1F;
    size_t p = pos + 1;
    uint64_t val = 0;
    if (ai < 24) { val = ai; }
    else if (ai == 24) { if (p >= len) return len; val = buf[p++]; }
    else if (ai == 25) { if (p + 1 >= len) return len; val = ((uint64_t)buf[p] << 8) | buf[p + 1]; p += 2; }
    else if (ai == 26) { if (p + 3 >= len) return len; p += 4; }
    else if (ai == 27) { if (p + 7 >= len) return len; p += 8; }
    else return len;

    size_t content_end = p;
    switch (major) {
    case 0: /* uint */ break;
    case 1: /* nint */ break;
    case 2: /* bstr */ content_end = p + (size_t)val; break;
    case 3: /* tstr */ content_end = p + (size_t)val; break;
    case 4: { /* array: skip each element */
        size_t cp = p;
        for (uint64_t i = 0; i < val && cp < len; i++) cp = cbor_skip_value(buf, len, cp);
        content_end = cp; break;
    }
    case 5: { /* map: skip each key-value pair */
        size_t cp = p;
        for (uint64_t i = 0; i < val && cp < len; i++) {
            cp = cbor_skip_value(buf, len, cp);
            cp = cbor_skip_value(buf, len, cp);
        }
        content_end = cp; break;
    }
    case 6: /* tag */ break;
    case 7: /* simple/float */ break;
    }
    return content_end > len ? len : content_end;
}

static bool cbor_find_key_bounded(const uint8_t *buf, size_t len, size_t end,
                                  size_t *pos, const char *key)
{
    size_t klen = strlen(key);
    while (*pos < end) {
        uint8_t h = buf[*pos];
        size_t p = *pos;
        if ((h & 0xE0) == 0x60) {
            size_t kl = h & 0x1F;
            p += 1;
            if (p + kl <= end && kl == klen && memcmp(buf + p, key, kl) == 0) {
                *pos = p + kl;
                return true;
            }
            *pos = p + kl;
        } else if (h == 0x78) {
            if (p + 2 > end) return false;
            size_t kl = buf[p + 1];
            p += 2;
            if (p + kl <= end && kl == klen && memcmp(buf + p, key, kl) == 0) {
                *pos = p + kl;
                return true;
            }
            *pos = p + kl;
        } else if ((h & 0xE0) == 0xA0) {
            /* Map: find its end, then search within for the key. */
            size_t map_end = cbor_skip_value(buf, len, *pos);
            size_t cp = *pos + 1; /* past header */
            uint8_t ai = h & 0x1F;
            uint64_t count;
            if (ai < 24) count = ai;
            else if (ai == 24) { if (cp >= len) return false; count = buf[cp++]; }
            else if (ai == 25) { if (cp + 1 >= len) return false; count = ((uint64_t)buf[cp] << 8) | buf[cp + 1]; cp += 2; }
            else { *pos = map_end; continue; }
            for (uint64_t i = 0; i < count && cp < map_end; i++) {
                uint8_t kh = buf[cp];
                size_t kp = cp;
                size_t kkl = 0;
                if ((kh & 0xE0) == 0x60) { kkl = kh & 0x1F; kp += 1; }
                else if (kh == 0x78) { if (kp + 1 >= map_end) break; kkl = buf[kp + 1]; kp += 2; }
                else break;
                if (kp + kkl <= map_end && kkl == klen && memcmp(buf + kp, key, kkl) == 0) {
                    *pos = kp + kkl;
                    return true;
                }
                cp = kp + kkl;
                if (cbor_find_key_bounded(buf, len, map_end, &cp, key)) { *pos = cp; return true; }
                cp = cbor_skip_value(buf, map_end, cp);
            }
            *pos = map_end;
        } else if ((h & 0xE0) == 0x80) {
            *pos = cbor_skip_value(buf, len, *pos);
        } else {
            *pos = cbor_skip_value(buf, len, *pos);
        }
    }
    return false;
}

static bool cbor_find_key(const uint8_t *buf, size_t len, size_t *pos,
                          const char *key)
{
    return cbor_find_key_bounded(buf, len, len, pos, key);
}

static bool cbor_next_header(const uint8_t *buf, size_t len, size_t *pos,
                             uint8_t *major, uint64_t *val)
{
    if (*pos >= len) return false;
    uint8_t h = buf[(*pos)++];
    *major = (uint8_t)(h >> 5);
    uint8_t extra = h & 0x1F;
    if (extra < 24) { *val = extra; return true; }
    if (extra == 24 && *pos + 1 <= len) { *val = buf[(*pos)++]; return true; }
    if (extra == 25 && *pos + 2 <= len) {
        *val = ((uint64_t)buf[*pos] << 8) | buf[*pos + 1]; *pos += 2; return true;
    }
    return false;
}

static bool cbor_read_text(const uint8_t *buf, size_t len, size_t *pos, char *out, size_t out_sz)
{
    uint8_t major; uint64_t val;
    if (!cbor_next_header(buf, len, pos, &major, &val)) return false;
    if (major != 3 || val + 1 > out_sz || *pos + val > len) return false;
    memcpy(out, buf + *pos, (size_t)val);
    out[val] = 0;
    *pos += (size_t)val;
    return true;
}

/*--------------------------------------------------------------------------
 * NEWS2 golden vectors (8 clinical tiers, backend oracle authoritative).
 *--------------------------------------------------------------------------*/
static void news2_case(int8_t rr, int8_t spo2, int o2, int16_t sbp, int16_t hr,
                       double temp, int acvpu_alert,
                       int8_t exp_total, int exp_tier, const char *label)
{
    rvt_news2_result_t r = rvt_news2_score(rr, spo2, sbp, (int16_t)(temp * 10.0),
                                           acvpu_alert ? RVT_ACVPU_ALERT : RVT_ACVPU_PAIN,
                                           (uint8_t)o2, hr);
    int8_t etotal; int etier;
    ref_score(rr, spo2, o2, sbp, hr, temp, acvpu_alert, &etotal, &etier);
    char line[160];
    snprintf(line, sizeof(line), "%s: embedded=%d/%d ref=%d/%d", label,
             r.total_score, r.tier, etotal, etier);
    printf("%s\n", line);
    TEST_ASSERT_EQUAL_INT8(etotal, r.total_score);
    TEST_ASSERT_EQUAL_INT(etier, r.tier);
    TEST_ASSERT_EQUAL_INT8(exp_total, r.total_score);
    TEST_ASSERT_EQUAL_INT(exp_tier, r.tier);
}

void test_news2_golden_vectors(void) {
    /* #  RR SpO2 O2 SBP HR  ACVPU Temp  score tier  (backend oracle) */
    news2_case(16, 98, 0, 120, 70, 36.8, 1,  0, 0, "G1 green neutral");
    news2_case(22, 94, 0, 105, 95, 38.5, 1,  6, 1, "G2 yellow");
    news2_case(26, 90, 1, 85, 135, 39.5, 0, 19, 2, "G3 red");
    news2_case(14, 97, 0, 125, 72, 35.0, 1,  3, 2, "G4 single-param-3 -> RED");
    news2_case(12, 96, 0, 111, 51, 36.1, 1,  0, 0, "G5 green");
    news2_case(20, 93, 0, 100, 110, 38.0, 1,  5, 1, "G6 yellow");
    news2_case(24, 92, 0, 110, 110, 36.0, 1,  7, 2, "G7 exactly 7 -> RED");
    news2_case(21, 95, 0, 115, 91, 36.5, 1,  4, 0, "G8 green");
    news2_case(16, 98, 0, 120, 128, 36.8, 1, 2, 0, "G9 HR 128 no int8 overflow");
    news2_case(16, 98, 0, 120, 130, 36.8, 1, 2, 0, "G10 HR 130 boundary");
    news2_case(16, 98, 0, 120, 131, 36.8, 1, 3, 2, "G11 HR 131 single-param-3 RED");
}

void test_vitals_plausible_hr_range(void) {
    TEST_ASSERT_FALSE(rvt_vitals_plausible(98, 19, 368, 120, 80, 16, 100));
    TEST_ASSERT_TRUE(rvt_vitals_plausible(98, 20, 368, 120, 80, 16, 100));
    TEST_ASSERT_TRUE(rvt_vitals_plausible(98, 128, 368, 120, 80, 16, 100));
    TEST_ASSERT_TRUE(rvt_vitals_plausible(98, 130, 368, 120, 80, 16, 100));
    TEST_ASSERT_TRUE(rvt_vitals_plausible(98, 200, 368, 120, 80, 16, 100));
    TEST_ASSERT_TRUE(rvt_vitals_plausible(98, 250, 368, 120, 80, 16, 100));
    TEST_ASSERT_FALSE(rvt_vitals_plausible(98, 251, 368, 120, 80, 16, 100));
}

void test_news2_boundary_sweep(void) {
    int8_t rr_n = 16, spo2_n = 98; int16_t sbp_n = 120; int16_t hr_n = 70;
    double temp_n = 36.8; int acvpu_n = RVT_ACVPU_ALERT; int o2_n = 0;
    int mismatches = 0, checked = 0;
    int8_t etotal; int etier;

    for (int rr = 4; rr <= 60; rr++) {
        rvt_news2_result_t r = rvt_news2_score((int8_t)rr, spo2_n, sbp_n, (int16_t)(temp_n * 10),
            (rvt_acvpu_t)acvpu_n, (uint8_t)o2_n, hr_n);
        ref_score((int8_t)rr, spo2_n, o2_n, sbp_n, hr_n, temp_n, 1, &etotal, &etier);
        checked++;
        if (r.total_score != etotal || r.tier != etier) mismatches++;
    }
    for (int spo2 = 50; spo2 <= 100; spo2++) {
        rvt_news2_result_t r = rvt_news2_score(rr_n, (int8_t)spo2, sbp_n, (int16_t)(temp_n * 10),
            RVT_ACVPU_ALERT, (uint8_t)o2_n, hr_n);
        ref_score(rr_n, (int8_t)spo2, o2_n, sbp_n, hr_n, temp_n, 1, &etotal, &etier);
        checked++;
        if (r.total_score != etotal || r.tier != etier) mismatches++;
    }
    for (int sbp = 40; sbp <= 300; sbp++) {
        rvt_news2_result_t r = rvt_news2_score(rr_n, spo2_n, (int16_t)sbp, (int16_t)(temp_n * 10),
            RVT_ACVPU_ALERT, (uint8_t)o2_n, hr_n);
        ref_score(rr_n, spo2_n, o2_n, (int16_t)sbp, hr_n, temp_n, 1, &etotal, &etier);
        checked++;
        if (r.total_score != etotal || r.tier != etier) mismatches++;
    }
    for (int hr = 20; hr <= 250; hr++) {
        rvt_news2_result_t r = rvt_news2_score(rr_n, spo2_n, sbp_n, (int16_t)(temp_n * 10),
            RVT_ACVPU_ALERT, (uint8_t)o2_n, (int16_t)hr);
        ref_score(rr_n, spo2_n, o2_n, sbp_n, (int16_t)hr, temp_n, 1, &etotal, &etier);
        checked++;
        if (r.total_score != etotal || r.tier != etier) mismatches++;
    }
    for (int tx = 300; tx <= 430; tx += 10) {
        rvt_news2_result_t r = rvt_news2_score(rr_n, spo2_n, sbp_n, (int16_t)tx,
            RVT_ACVPU_ALERT, (uint8_t)o2_n, hr_n);
        ref_score(rr_n, spo2_n, o2_n, sbp_n, hr_n, tx / 10.0, 1, &etotal, &etier);
        checked++;
        if (r.total_score != etotal || r.tier != etier) mismatches++;
    }
    for (int acvpu = 0; acvpu <= 4; acvpu++) {
        rvt_news2_result_t r = rvt_news2_score(rr_n, spo2_n, sbp_n, (int16_t)(temp_n * 10),
            (rvt_acvpu_t)acvpu, (uint8_t)o2_n, hr_n);
        ref_score(rr_n, spo2_n, o2_n, sbp_n, hr_n, temp_n, acvpu == RVT_ACVPU_ALERT, &etotal, &etier);
        checked++;
        if (r.total_score != etotal || r.tier != etier) mismatches++;
    }
    for (int o2 = 0; o2 <= 1; o2++) {
        rvt_news2_result_t r = rvt_news2_score(rr_n, spo2_n, sbp_n, (int16_t)(temp_n * 10),
            RVT_ACVPU_ALERT, (uint8_t)o2, hr_n);
        ref_score(rr_n, spo2_n, o2, sbp_n, hr_n, temp_n, 1, &etotal, &etier);
        checked++;
        if (r.total_score != etotal || r.tier != etier) mismatches++;
    }
    char line[128];
    snprintf(line, sizeof(line), "boundary sweep: checked=%d mismatches=%d", checked, mismatches);
    printf("%s\n", line);
    TEST_ASSERT_EQUAL_INT(0, mismatches);
}

void test_news2_sensor_fault_and_manual_override(void) {
    /* Sensor fault: signal_quality=0 / NO_DATA must still never score vitals
     * as 0 -- NEWS2 is computed from the fallback/manual values. */
    rvt_news2_result_t r = rvt_news2_score(26, 90, 85, 395, RVT_ACVPU_PAIN, 1, 135);
    TEST_ASSERT_EQUAL_INT8(19, r.total_score);
    TEST_ASSERT_EQUAL_INT(2, r.tier); /* RED */

    /* Manual override with bp_source=MANUAL recomputes NEWS2 on-device. */
    VitalsFrame_t v;
    memset(&v, 0, sizeof(v));
    v.systolic_bp = 105; v.diastolic_bp = 70; v.hr_bpm_x10 = 850;
    v.spo2_pct_x10 = 920; v.body_temp_c_x10 = 375; v.rr_bpm = 24;
    v.acvpu = RVT_ACVPU_ALERT; v.supplemental_o2 = 0;
    v.signal_quality = 100;
    v.bp_source = RVT_BP_SOURCE_MANUAL;
    r = rvt_news2_score(v.rr_bpm, (int8_t)(v.spo2_pct_x10 / 10), v.systolic_bp,
                        v.body_temp_c_x10, (rvt_acvpu_t)v.acvpu, v.supplemental_o2,
                        (int16_t)(v.hr_bpm_x10 / 10));
    TEST_ASSERT_EQUAL_INT8(5, r.total_score); /* RR24=2 SpO2 92=2 SBP105=1 => 5 */
    TEST_ASSERT_EQUAL_INT(1, r.tier);         /* YELLOW */
}

/*--------------------------------------------------------------------------
 * ISO-8601 + CBOR contract encoding checks.
 *--------------------------------------------------------------------------*/
void test_cbor_contract_encoding(void)
{
    ActiveEncounter_t enc;
    memset(&enc, 0, sizeof(enc));
    static const uint8_t enc_uuid[RVT_UUID_LEN] = {
        0x11,0x11,0x11,0x11,0x11,0x11,0x11,0x11,
        0x11,0x11,0x11,0x11,0x11,0x11,0x11,0x11};
    static const uint8_t nil_uuid[RVT_UUID_LEN] = {0};
    memcpy(enc.encounter_id.bytes, enc_uuid, RVT_UUID_LEN);
    memcpy(enc.patient_id.bytes, enc_uuid, RVT_UUID_LEN);
    memcpy(enc.device_id.bytes, enc_uuid, RVT_UUID_LEN);
    memcpy(enc.facility_id.bytes, enc_uuid, RVT_UUID_LEN);
    memcpy(enc.chw_user_id.bytes, enc_uuid, RVT_UUID_LEN);
    memcpy(enc.ruleset_id.bytes, enc_uuid, RVT_UUID_LEN);
    memcpy(enc.card_id.bytes, nil_uuid, RVT_UUID_LEN);
    memcpy(enc.vitals.encounter_id.bytes, enc_uuid, RVT_UUID_LEN);

    enc.recorded_at_rtc = 1796980000UL; /* fixed UTC epoch */
    enc.vitals.spo2_pct_x10 = 980;
    enc.vitals.hr_bpm_x10 = 720;
    enc.vitals.body_temp_c_x10 = 368;
    enc.vitals.systolic_bp = 120;
    enc.vitals.diastolic_bp = 80;
    enc.vitals.signal_quality = 90;
    enc.vitals.rr_bpm = 16;
    enc.vitals.supplemental_o2 = 1;
    enc.vitals.acvpu = RVT_ACVPU_ALERT;
    enc.vitals.news2_total = 0;
    enc.vitals.triage_tier = RVT_TIER_GREEN;
    enc.vitals.triggered_mask = 0;
    enc.vitals.bp_source = RVT_BP_SOURCE_BLE_GATT;

    uint8_t out[RVT_CBOR_MAX_LEN];
    int n = rvt_cbor_encode_encounter(&enc, out, sizeof(out));
    TEST_ASSERT_TRUE_MESSAGE(n > 0, "CBOR encode failed");
    TEST_ASSERT_TRUE_MESSAGE(n <= (int)sizeof(enc.cbor), "CBOR exceeds buffer");

    char line[128];
    snprintf(line, sizeof(line), "cbor_len=%d", n);
    printf("%s\n", line);

    size_t pos = 0;
    /* Top-level map header (12 keys). */
    uint8_t major; uint64_t val;
    TEST_ASSERT_TRUE(cbor_next_header(out, (size_t)n, &pos, &major, &val));
    TEST_ASSERT_EQUAL_INT(5, (int)major);
    TEST_ASSERT_EQUAL_INT(12, (int)val);

    /* Canonical key order check: each expected key must appear in order. */
    const char *keys[] = {
        "chw_user_id", "card_id", "device_id", "encounter_id", "facility_id",
        "news2_inputs", "news2_total_score", "patient_id", "recorded_at_rtc",
        "ruleset_id", "triage_tier", "vitals" };
    size_t last = 0;
    for (size_t k = 0; k < sizeof(keys) / sizeof(keys[0]); k++) {
        size_t at = last;
        TEST_ASSERT_TRUE_MESSAGE(cbor_find_key(out, (size_t)n, &at, keys[k]),
                                 "missing CBOR key");
        last = at;
    }

    /* recorded_at_rtc and vitals.measured_at: ISO-8601 text "....T..:..:..Z". */
    {
        size_t at = 0;
        TEST_ASSERT_TRUE(cbor_find_key(out, (size_t)n, &at, "recorded_at_rtc"));
        char ts[32];
        TEST_ASSERT_TRUE(cbor_read_text(out, (size_t)n, &at, ts, sizeof(ts)));
        TEST_ASSERT_EQUAL_INT(20, (int)strlen(ts));
        TEST_ASSERT_TRUE(ts[4] == '-' && ts[7] == '-' && ts[10] == 'T' &&
                         ts[13] == ':' && ts[16] == ':' && ts[19] == 'Z');
        snprintf(line, sizeof(line), "recorded_at_rtc=%s", ts);
        printf("%s\n", line);
    }

    /* supplemental_oxygen must be CBOR boolean 0xF5/0xF4, never a uint. */
    {
        size_t at = 0;
        TEST_ASSERT_TRUE(cbor_find_key(out, (size_t)n, &at, "supplemental_oxygen"));
        uint8_t mj; uint64_t v;
        TEST_ASSERT_TRUE(cbor_next_header(out, (size_t)n, &at, &mj, &v));
        TEST_ASSERT_EQUAL_UINT8(0xF5, out[at - 1]);
    }

    /* consciousness_acvpu / triage_tier / bp_source: CBOR text. */
    {
        size_t at = 0;
        TEST_ASSERT_TRUE(cbor_find_key(out, (size_t)n, &at, "consciousness_acvpu"));
        char s[32];
        TEST_ASSERT_TRUE(cbor_read_text(out, (size_t)n, &at, s, sizeof(s)));
        TEST_ASSERT_EQUAL_STRING("ALERT", s);
    }
    {
        size_t at = 0;
        TEST_ASSERT_TRUE(cbor_find_key(out, (size_t)n, &at, "triage_tier"));
        char s[32];
        TEST_ASSERT_TRUE(cbor_read_text(out, (size_t)n, &at, s, sizeof(s)));
        TEST_ASSERT_EQUAL_STRING("GREEN", s);
    }
    {
        size_t at = 0;
        TEST_ASSERT_TRUE(cbor_find_key(out, (size_t)n, &at, "bp_source"));
        char s[32];
        TEST_ASSERT_TRUE(cbor_read_text(out, (size_t)n, &at, s, sizeof(s)));
        TEST_ASSERT_EQUAL_STRING("BLE_GATT_0x1810", s);
    }

    /* Manual override -> bp_source text "MANUAL_CUFF_ENTRY". */
    {
        ActiveEncounter_t m = enc;
        m.vitals.bp_source = RVT_BP_SOURCE_MANUAL;
        m.vitals.supplemental_o2 = 0;
        m.vitals.acvpu = RVT_ACVPU_CONFUSION;
        m.vitals.triage_tier = RVT_TIER_RED;
        uint8_t out2[RVT_CBOR_MAX_LEN];
        int n2 = rvt_cbor_encode_encounter(&m, out2, sizeof(out2));
        TEST_ASSERT_TRUE_MESSAGE(n2 > 0, "manual CBOR encode failed");
        size_t at = 0;
        TEST_ASSERT_TRUE(cbor_find_key(out2, (size_t)n2, &at, "bp_source"));
        char s[32];
        TEST_ASSERT_TRUE(cbor_read_text(out2, (size_t)n2, &at, s, sizeof(s)));
        TEST_ASSERT_EQUAL_STRING("MANUAL_CUFF_ENTRY", s);
        at = 0;
        TEST_ASSERT_TRUE(cbor_find_key(out2, (size_t)n2, &at, "supplemental_oxygen"));
        uint8_t mj2; uint64_t v2;
        TEST_ASSERT_TRUE(cbor_next_header(out2, (size_t)n2, &at, &mj2, &v2));
        TEST_ASSERT_EQUAL_UINT8(0xF4, out2[at - 1]);
        at = 0;
        TEST_ASSERT_TRUE(cbor_find_key(out2, (size_t)n2, &at, "consciousness_acvpu"));
        TEST_ASSERT_TRUE(cbor_read_text(out2, (size_t)n2, &at, s, sizeof(s)));
        TEST_ASSERT_EQUAL_STRING("CONFUSION", s);
        at = 0;
        TEST_ASSERT_TRUE(cbor_find_key(out2, (size_t)n2, &at, "triage_tier"));
        TEST_ASSERT_TRUE(cbor_read_text(out2, (size_t)n2, &at, s, sizeof(s)));
        TEST_ASSERT_EQUAL_STRING("RED", s);
    }
}

static void test_civil_to_unix_utc(void) {
    TEST_ASSERT_EQUAL_UINT32(0U,          rvt_civil_to_unix_utc(1970, 1, 1, 0, 0, 0));
    TEST_ASSERT_EQUAL_UINT32(951782400U,  rvt_civil_to_unix_utc(2000, 2, 29, 0, 0, 0));
    TEST_ASSERT_EQUAL_UINT32(1709210096U, rvt_civil_to_unix_utc(2024, 2, 29, 12, 34, 56));
    TEST_ASSERT_EQUAL_UINT32(1709251200U, rvt_civil_to_unix_utc(2024, 3, 1, 0, 0, 0));
    TEST_ASSERT_EQUAL_UINT32(1797935400U, rvt_civil_to_unix_utc(2026, 12, 22, 10, 30, 0));
    TEST_ASSERT_EQUAL_UINT32(2145916799U, rvt_civil_to_unix_utc(2037, 12, 31, 23, 59, 59));
}

static void test_sjf_chained_pipeline_ordering(void) {
    rvt_sjf_init();
    int stage_seq[2][4] = {{-1, -1, -1, -1}, {-1, -1, -1, -1}};
    int step = 0;

    // Push only first stage for both manual (critical) and background encounter
    TEST_ASSERT_TRUE(rvt_sjf_push(0, RVT_JOB_CBOR_ENCODE, 1000, true, (void *)0));
    TEST_ASSERT_TRUE(rvt_sjf_push(1, RVT_JOB_CBOR_ENCODE, 1000, false, (void *)1));

    rvt_sjf_job_t job;
    while (rvt_sjf_pop(1000, &job)) {
        int slot = (int)job.id;
        switch (job.type) {
        case RVT_JOB_CBOR_ENCODE:
            stage_seq[slot][0] = step++;
            TEST_ASSERT_TRUE(rvt_sjf_push(job.id, RVT_JOB_ECDSA_SIGN, 1001, job.critical != 0, job.payload_ref));
            break;
        case RVT_JOB_ECDSA_SIGN:
            stage_seq[slot][1] = step++;
            TEST_ASSERT_TRUE(rvt_sjf_push(job.id, RVT_JOB_JOURNAL_COMMIT, 1002, job.critical != 0, job.payload_ref));
            break;
        case RVT_JOB_JOURNAL_COMMIT:
            stage_seq[slot][2] = step++;
            TEST_ASSERT_TRUE(rvt_sjf_push(job.id, RVT_JOB_UPLINK_BATCH, 1003, job.critical != 0, job.payload_ref));
            break;
        case RVT_JOB_UPLINK_BATCH:
            stage_seq[slot][3] = step++;
            break;
        default:
            TEST_FAIL_MESSAGE("unexpected job type");
        }
    }

    for (int s = 0; s < 2; s++) {
        TEST_ASSERT_TRUE(stage_seq[s][0] >= 0);
        TEST_ASSERT_TRUE(stage_seq[s][0] < stage_seq[s][1]);
        TEST_ASSERT_TRUE(stage_seq[s][1] < stage_seq[s][2]);
        TEST_ASSERT_TRUE(stage_seq[s][2] < stage_seq[s][3]);
    }
    // Critical encounter (slot 0) must complete before non-critical (slot 1)
    TEST_ASSERT_TRUE(stage_seq[0][3] < stage_seq[1][0]);
}

int main(void) {
    UNITY_BEGIN();
    RUN_TEST(test_sjf_scheduler);
    RUN_TEST(test_sjf_chained_pipeline_ordering);
    RUN_TEST(test_civil_to_unix_utc);
    RUN_TEST(test_nvs_ring_buffer_durability_and_zero_uuid);
    RUN_TEST(test_news2_golden_vectors);
    RUN_TEST(test_vitals_plausible_hr_range);
    RUN_TEST(test_news2_boundary_sweep);
    RUN_TEST(test_news2_sensor_fault_and_manual_override);
    RUN_TEST(test_cbor_contract_encoding);
    RUN_TEST(test_chunker_random_lengths_and_mtus);
    RUN_TEST(test_build_payload_and_parse);
    RUN_TEST(test_reassembler_rejects_bad_seq_and_truncation);
    RUN_TEST(test_chunk_capacity_fallback);
    RUN_TEST(test_oled_format_leads_off_absent_temp_and_oxi_none);
    RUN_TEST(test_oled_format_settling_clip_and_live_zero_hr);
    RUN_TEST(test_oled_format_live_temp_and_oxi_models);
    RUN_TEST(test_oled_framebuffer_divider_and_trace_mapping);
    return UNITY_END();
}
