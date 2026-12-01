#ifndef RVT_NEWS2_ENGINE_H
#define RVT_NEWS2_ENGINE_H

#include "system_contracts.h"
#include <stdint.h>
#include <stdbool.h>

/*--------------------------------------------------------------------------
 * Deterministic, integer-only NEWS2 clinical scoring.
 * Thresholds are persisted (clinician-signed) in NVS and loaded at boot.
 *--------------------------------------------------------------------------*/

/* Consciousness (AVPU) mapping to NEWS2 subscore */
typedef enum {
    RVT_ACVPU_ALERT   = 0,
    RVT_ACVPU_CONFUSION = 1,
    RVT_ACVPU_VOICE   = 2,
    RVT_ACVPU_PAIN    = 3,
    RVT_ACVPU_UNRESPONSIVE = 4
} rvt_acvpu_t;

/* Triage tier */
typedef enum {
    RVT_TIER_GREEN  = 0,
    RVT_TIER_YELLOW = 1,
    RVT_TIER_RED    = 2
} rvt_triage_tier_t;

/* NEWS2 parameter subscores (0..3 each, conscious=3) */
typedef struct {
    int8_t  resp_subscore;
    int8_t  spo2_subscore;
    int8_t  sbp_subscore;
    int8_t  temp_subscore;
    int8_t  avpu_subscore;
    int8_t  o2_subscore;          /* supplemental oxygen 0/1 -> added to total */
} rvt_news2_subscores_t;

/* Clinician-signed thresholds (NVS-persisted, active ruleset) */
typedef struct {
    int8_t  red_score_threshold;      /* default 7 */
    int8_t  yellow_score_threshold;   /* default 5 */
    bool    single_param_red;         /* any single param == 3 => RED */
} rvt_news2_thresholds_t;

/* Full scoring output */
typedef struct {
    int8_t          total_score;      /* 0..20 */
    rvt_triage_tier_t tier;
    rvt_news2_subscores_t subscores;
    uint16_t        triggered_param_mask; /* bitmask of subscore==3 params */
} rvt_news2_result_t;

/*--------------------------------------------------------------------------
 * API
 *--------------------------------------------------------------------------*/

/* Load clinician-signed thresholds from NVS (falls back to compiled defaults).
 * Returns true if thresholds were loaded from NVS. */
bool rvt_news2_load_thresholds(rvt_news2_thresholds_t *out);

/* Compute NEWS2 deterministically from raw inputs.
 * respiratory_rate_bpm: 4..60 (clamped)
 * spo2_pct: 0..100 (x10 stored, passed as percent)
 * systolic_bp: mmHg
 * body_temp_c: x10 centi-celsius
 * acvpu: consciousness
 * supplemental_o2: 0 or 1
 */
rvt_news2_result_t rvt_news2_score(
    int8_t  respiratory_rate_bpm,
    int8_t  spo2_pct,
    int16_t systolic_bp,
    int16_t body_temp_c_x10,
    rvt_acvpu_t acvpu,
    uint8_t  supplemental_o2);

/* Classify tier from total score + thresholds.
 * single_param_red: any single subscore reaching 3 forces RED. */
rvt_triage_tier_t rvt_news2_classify(int8_t total_score,
                                     const rvt_news2_subscores_t *sub,
                                     const rvt_news2_thresholds_t *thr);

/* Build triggered-parameter bitmask from subscores. */
uint16_t rvt_news2_trigger_mask(const rvt_news2_subscores_t *sub);

/* Compiled-in default thresholds (NEWS2-BD-1.0.0). */
extern const rvt_news2_thresholds_t RVT_NEWS2_DEFAULT_THRESHOLDS;

#endif /* RVT_NEWS2_ENGINE_H */
