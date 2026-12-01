#include "triage/news2_engine.h"
#include "esp_log.h"
#include "nvs_flash.h"
#include "nvs.h"

static const char *TAG = "news2_engine";

const rvt_news2_thresholds_t RVT_NEWS2_DEFAULT_THRESHOLDS = {
    .red_score_threshold    = 7,
    .yellow_score_threshold = 5,
    .single_param_red       = true,
};

#define NEWS2_NVS_NAMESPACE "rvt_ruleset"
#define NEWS2_NVS_KEY       "thresholds"

/*--------------------------------------------------------------------------
 * Integer-only NEWS2 subscores.
 *--------------------------------------------------------------------------*/
static int8_t score_respiratory(int8_t rr)
{
    if (rr <= 8) return 3;
    if (rr <= 11) return 1;
    if (rr <= 20) return 0;
    if (rr <= 24) return 2;
    return 3; /* > 24 */
}

static int8_t score_spo2(int8_t spo2)
{
    if (spo2 <= 91) return 3;
    if (spo2 <= 93) return 2;
    if (spo2 <= 95) return 1;
    return 0; /* >= 96 */
}

static int8_t score_sbp(int16_t sbp)
{
    if (sbp <= 90) return 3;
    if (sbp <= 100) return 2;
    if (sbp <= 110) return 1;
    if (sbp <= 219) return 0;
    return 3; /* >= 220 */
}

static int8_t score_temp(int16_t temp_x10)
{
    /* temp_x10: centi-celsius * 10, e.g. 365 = 36.5 C */
    if (temp_x10 <= 350) return 3;   /* <= 35.0 */
    if (temp_x10 <= 360) return 1;   /* 35.1 - 36.0 */
    if (temp_x10 <= 390) return 0;   /* 36.1 - 39.0 */
    if (temp_x10 <= 400) return 2;   /* 39.1 - 40.0 */
    return 3;                        /* >= 40.1 */
}

static int8_t score_acvpu(rvt_acvpu_t acvpu)
{
    switch (acvpu) {
        case RVT_ACVPU_ALERT:          return 0;
        case RVT_ACVPU_CONFUSION:      return 3;
        case RVT_ACVPU_VOICE:          return 3;
        case RVT_ACVPU_PAIN:           return 3;
        case RVT_ACVPU_UNRESPONSIVE:   return 3;
    }
    return 3;
}

/*--------------------------------------------------------------------------
 * Load thresholds from NVS (falls back to compiled defaults).
 *--------------------------------------------------------------------------*/
bool rvt_news2_load_thresholds(rvt_news2_thresholds_t *out)
{
    if (!out) return false;
    nvs_handle h;
    esp_err_t err = nvs_open(NEWS2_NVS_NAMESPACE, NVS_READONLY, &h);
    if (err != ESP_OK) {
        *out = RVT_NEWS2_DEFAULT_THRESHOLDS;
        return false;
    }
    rvt_news2_thresholds_t loaded = RVT_NEWS2_DEFAULT_THRESHOLDS;
    size_t sz = sizeof(loaded);
    err = nvs_get_blob(h, NEWS2_NVS_KEY, &loaded, &sz);
    nvs_close(h);
    if (err == ESP_OK) {
        *out = loaded;
        ESP_LOGI(TAG, "Thresholds loaded from NVS (red=%d yellow=%d single=%d)",
                 loaded.red_score_threshold, loaded.yellow_score_threshold,
                 loaded.single_param_red);
        return true;
    }
    *out = RVT_NEWS2_DEFAULT_THRESHOLDS;
    return false;
}

/*--------------------------------------------------------------------------
 * Deterministic NEWS2 scoring.
 *--------------------------------------------------------------------------*/
rvt_news2_result_t rvt_news2_score(int8_t respiratory_rate_bpm,
                                   int8_t spo2_pct,
                                   int16_t systolic_bp,
                                   int16_t body_temp_c_x10,
                                   rvt_acvpu_t acvpu,
                                   uint8_t supplemental_o2)
{
    rvt_news2_result_t r = {0};
    r.subscores.resp_subscore  = score_respiratory(respiratory_rate_bpm);
    r.subscores.spo2_subscore  = score_spo2(spo2_pct);
    r.subscores.sbp_subscore   = score_sbp(systolic_bp);
    r.subscores.temp_subscore  = score_temp(body_temp_c_x10);
    r.subscores.avpu_subscore  = score_acvpu(acvpu);
    r.subscores.o2_subscore    = (supplemental_o2 != 0) ? 1 : 0;

    int8_t total = 0;
    total += r.subscores.resp_subscore;
    total += r.subscores.spo2_subscore;
    total += r.subscores.sbp_subscore;
    total += r.subscores.temp_subscore;
    total += r.subscores.avpu_subscore;
    total += r.subscores.o2_subscore;
    if (total > 20) total = 20;
    if (total < 0)  total = 0;
    r.total_score = total;

    r.triggered_param_mask = rvt_news2_trigger_mask(&r.subscores);
    r.tier = rvt_news2_classify(total, &r.subscores, &RVT_NEWS2_DEFAULT_THRESHOLDS);
    return r;
}

rvt_triage_tier_t rvt_news2_classify(int8_t total_score,
                                     const rvt_news2_subscores_t *sub,
                                     const rvt_news2_thresholds_t *thr)
{
    if (!thr) thr = &RVT_NEWS2_DEFAULT_THRESHOLDS;
    if (total_score >= thr->red_score_threshold) return RVT_TIER_RED;
    if (thr->single_param_red) {
        if (sub->resp_subscore == 3 || sub->spo2_subscore == 3 ||
            sub->sbp_subscore == 3 || sub->temp_subscore == 3 ||
            sub->avpu_subscore == 3) return RVT_TIER_RED;
    }
    if (total_score >= thr->yellow_score_threshold) return RVT_TIER_YELLOW;
    return RVT_TIER_GREEN;
}

uint16_t rvt_news2_trigger_mask(const rvt_news2_subscores_t *sub)
{
    uint16_t m = 0;
    if (sub->resp_subscore == 3)  m |= (1 << 0);
    if (sub->spo2_subscore == 3)  m |= (1 << 1);
    if (sub->sbp_subscore == 3)   m |= (1 << 2);
    if (sub->temp_subscore == 3)  m |= (1 << 3);
    if (sub->avpu_subscore == 3)  m |= (1 << 4);
    return m;
}
