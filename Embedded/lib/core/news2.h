#ifndef RVT_NEWS2_H
#define RVT_NEWS2_H

#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/*--------------------------------------------------------------------------
 * NEWS2 engine — host-testable, integer-only. Replicates the backend oracle
 * in Backend/src/app/utils/news2Engine.ts exactly. Any deviation must be
 * logged in docs/ASSUMPTIONS.md and resolved in favor of the backend.
 *--------------------------------------------------------------------------*/

typedef enum {
    RVT_ACVPU_ALERT = 0,
    RVT_ACVPU_CONFUSION = 1,
    RVT_ACVPU_VOICE = 2,
    RVT_ACVPU_PAIN = 3,
    RVT_ACVPU_UNRESPONSIVE = 4
} rvt_acvpu_t;

typedef enum {
    RVT_TIER_GREEN = 0,
    RVT_TIER_YELLOW = 1,
    RVT_TIER_RED = 2
} rvt_triage_tier_t;

typedef struct {
    int8_t resp_subscore;
    int8_t spo2_subscore;
    int8_t o2_subscore;        /* supplemental oxygen: 0 or 2 */
    int8_t temp_subscore;
    int8_t sbp_subscore;
    int8_t hr_subscore;
    int8_t acvpu_subscore;
} rvt_news2_subscores_t;

typedef struct {
    int8_t red_score_threshold;      /* default 7 */
    int8_t yellow_score_threshold;   /* default 5 */
    bool   single_param_red;         /* default true */
} rvt_news2_thresholds_t;

typedef struct {
    int8_t          total_score;     /* 0..21 (sum of 7 subscores) */
    rvt_triage_tier_t tier;
    rvt_news2_subscores_t subscores;
    uint16_t        triggered_param_mask; /* bitmask of subscore==3 params */
} rvt_news2_result_t;

/* Compiled-in default thresholds (NEWS2-BD-1.0.0). */
extern const rvt_news2_thresholds_t RVT_NEWS2_DEFAULT_THRESHOLDS;

/* Deterministic NEWS2 scoring. Mirrors backend computeNews2(). */
rvt_news2_result_t rvt_news2_score(
    int8_t  respiratory_rate_bpm,    /* 4..60 */
    int8_t  spo2_pct,                /* 0..100 */
    int16_t systolic_bp,             /* mmHg */
    int16_t body_temp_c_x10,         /* centi-celsius * 10 */
    rvt_acvpu_t acvpu,
    uint8_t supplemental_o2,         /* 0 or 1 */
    int16_t heart_rate_bpm);         /* 10..300 */

rvt_triage_tier_t rvt_news2_classify(int8_t total_score,
                                     const rvt_news2_subscores_t *sub,
                                     const rvt_news2_thresholds_t *thr);

uint16_t rvt_news2_trigger_mask(const rvt_news2_subscores_t *sub);

/* Plausibility gates (Section 6.5) — reject out-of-range before scoring. */
bool rvt_vitals_plausible(int8_t spo2, int16_t hr, int16_t temp_x10,
                          int16_t sbp, int16_t dbp, int8_t rr, int16_t glucose);

#ifdef __cplusplus
}
#endif

#endif /* RVT_NEWS2_H */
