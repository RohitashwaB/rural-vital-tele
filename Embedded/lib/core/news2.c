#include "news2.h"

const rvt_news2_thresholds_t RVT_NEWS2_DEFAULT_THRESHOLDS = {
    .red_score_threshold    = 7,
    .yellow_score_threshold = 5,
    .single_param_red       = true,
};

/*--------------------------------------------------------------------------
 * Integer-only subscores (mirror backend news2Engine.ts exactly).
 *--------------------------------------------------------------------------*/
static int8_t score_respiratory(int8_t rr)
{
    if (rr <= 8)  return 3;
    if (rr <= 11) return 1;
    if (rr <= 20) return 0;
    if (rr <= 24) return 2;
    return 3; /* >= 25 */
}

static int8_t score_spo2(int8_t spo2)
{
    if (spo2 <= 91) return 3;
    if (spo2 <= 93) return 2;
    if (spo2 <= 95) return 1;
    return 0; /* >= 96 */
}

static int8_t score_o2(uint8_t supplemental_o2)
{
    return (supplemental_o2 != 0) ? 2 : 0; /* backend: yes->2, no->0 */
}

static int8_t score_sbp(int16_t sbp)
{
    if (sbp <= 90)  return 3;
    if (sbp <= 100) return 2;
    if (sbp <= 110) return 1;
    if (sbp <= 219) return 0;
    return 3; /* >= 220 */
}

static int8_t score_hr(int16_t hr)
{
    int h = hr;
    if (h <= 40)  return 3;
    if (h <= 50)  return 1;
    if (h <= 90)  return 0;
    if (h <= 110) return 1;
    if (h <= 130) return 2;
    return 3; /* >= 131 */
}

static int8_t score_temp(int16_t temp_x10)
{
    /* temp_x10: centi-celsius * 10, e.g. 365 = 36.5 C. Mirrors backend
     * news2Engine.ts scoreTemperature exactly: <=35.0:3, 35.1-36.0:1,
     * 36.1-38.0:0, 38.1-39.0:1, >=39.1:2. */
    if (temp_x10 <= 350) return 3;   /* <= 35.0 */
    if (temp_x10 <= 360) return 1;   /* 35.1 - 36.0 */
    if (temp_x10 <= 380) return 0;   /* 36.1 - 38.0 */
    if (temp_x10 <= 390) return 1;   /* 38.1 - 39.0 */
    return 2;                        /* >= 39.1 */
}

static int8_t score_acvpu(rvt_acvpu_t acvpu)
{
    return (acvpu == RVT_ACVPU_ALERT) ? 0 : 3;
}

rvt_news2_result_t rvt_news2_score(int8_t respiratory_rate_bpm,
                                   int8_t spo2_pct,
                                   int16_t systolic_bp,
                                   int16_t body_temp_c_x10,
                                   rvt_acvpu_t acvpu,
                                   uint8_t supplemental_o2,
                                   int16_t heart_rate_bpm)
{
    rvt_news2_result_t r = {0};
    r.subscores.resp_subscore  = score_respiratory(respiratory_rate_bpm);
    r.subscores.spo2_subscore  = score_spo2(spo2_pct);
    r.subscores.o2_subscore    = score_o2(supplemental_o2);
    r.subscores.temp_subscore  = score_temp(body_temp_c_x10);
    r.subscores.sbp_subscore   = score_sbp(systolic_bp);
    r.subscores.hr_subscore    = score_hr(heart_rate_bpm);
    r.subscores.acvpu_subscore = score_acvpu(acvpu);

    int8_t total = 0;
    total += r.subscores.resp_subscore;
    total += r.subscores.spo2_subscore;
    total += r.subscores.o2_subscore;
    total += r.subscores.temp_subscore;
    total += r.subscores.sbp_subscore;
    total += r.subscores.hr_subscore;
    total += r.subscores.acvpu_subscore;
    if (total < 0) total = 0;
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
            sub->acvpu_subscore == 3 || sub->hr_subscore == 3)
            return RVT_TIER_RED;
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
    if (sub->acvpu_subscore == 3) m |= (1 << 4);
    if (sub->hr_subscore == 3)    m |= (1 << 5);
    return m;
}

bool rvt_vitals_plausible(int8_t spo2, int16_t hr, int16_t temp_x10,
                          int16_t sbp, int16_t dbp, int8_t rr, int16_t glucose)
{
    /* Section 6.5 gates: SpO2 50-100, HR 20-250, temp 30.0-43.0 C,
     * SBP 50-300, DBP 20-200, RR 4-60, glucose 20-600 mg/dL */
    if (spo2 < 50 || spo2 > 100) return false;
    int h = hr;
    if (h < 20 || h > 250) return false;
    if (temp_x10 < 300 || temp_x10 > 430) return false;
    if (sbp < 50 || sbp > 300) return false;
    if (dbp < 20 || dbp > 200) return false;
    if (rr < 4 || rr > 60) return false;
    if (glucose < 20 || glucose > 600) return false;
    return true;
}
