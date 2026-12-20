#ifndef RVT_AD8232_DSP_H
#define RVT_AD8232_DSP_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    RVT_ECG_STATE_LEADS_OFF = 0,
    RVT_ECG_STATE_SETTLING  = 1,
    RVT_ECG_STATE_LIVE      = 2,
} rvt_ecg_fsm_state_t;

typedef struct {
    float b0, b1, b2, a1, a2;
    float z1, z2;
} rvt_ecg_biquad_t;

#define RVT_ECG_MWI_LEN        38   /* ~152 ms at 250 Hz */
#define RVT_ECG_DERIV_LEN       5
#define RVT_ECG_POL_WIN        40   /* ~160 ms lookback covers QRS->MWI lag */
#define RVT_ECG_RR_HIST_LEN     5
#define RVT_ECG_PEAK_HIST_LEN   5

typedef struct {
    float fs_hz;

    /* Finite state machine */
    rvt_ecg_fsm_state_t state;
    uint16_t leads_off_streak;      /* >= 10 samples (40 ms) -> LEADS_OFF */
    uint16_t settling_rem;          /* 250 samples (1000 ms) */
    uint16_t clip_streak;           /* >= 38 samples (150 ms) -> clipped */
    bool     clipped;
    bool     lo_plus;
    bool     lo_minus;

    /* Display branch: 50 Hz notch -> 100 Hz notch -> 0.5 Hz HPF -> 38 Hz LPF */
    rvt_ecg_biquad_t notch50;
    rvt_ecg_biquad_t notch100;
    float dc_r;
    float dc_prev_x;
    float dc_prev_y;
    rvt_ecg_biquad_t lpf38;
    float last_display_mv;

    /* QRS detection branch: 5-15 Hz BP -> 5-pt deriv -> square -> 150 ms MWI */
    rvt_ecg_biquad_t qrs_hpf;
    rvt_ecg_biquad_t qrs_lpf;
    float deriv_buf[RVT_ECG_DERIV_LEN];
    uint8_t deriv_wr;
    float mwi_buf[RVT_ECG_MWI_LEN];
    uint8_t mwi_wr;
    float mwi_sum;
    float prev_mwi;

    /* Adaptive threshold & refractory */
    float spki;
    float npki;
    uint32_t sample_idx;
    uint32_t last_r_sample;
    bool     have_last_r;
    uint32_t beat_count;
    bool     last_step_beat;

    /* RR median history */
    uint16_t rr_ms_hist[RVT_ECG_RR_HIST_LEN];
    uint8_t  rr_count;
    uint8_t  rr_wr;
    int16_t  hr_bpm;

    /* Polarity tracking (±25 ms signed displayMv extrema around R-peak) */
    float disp_win[RVT_ECG_POL_WIN];
    uint8_t disp_win_wr;
    uint8_t disp_win_fill;
    float peak_mv_hist[RVT_ECG_PEAK_HIST_LEN];
    uint8_t peak_mv_count;
    uint8_t peak_mv_wr;
    bool lead_inverted;

    /* SQI metrics updated every 125 samples (500 ms) */
    uint16_t sqi_samples;
    float sqi_notch_diff_sq;
    float sqi_qrs_sq;
    float sqi_base_sq;
    float sqi_base_mean;
    uint16_t sqi_clip_hits;
    uint8_t sqi;
} rvt_ecg_dsp_t;

void    rvt_ecg_dsp_init(rvt_ecg_dsp_t *d, float fs_hz);
void    rvt_ecg_dsp_reset_filters(rvt_ecg_dsp_t *d, float seed_mv);
int16_t rvt_ecg_dsp_step(rvt_ecg_dsp_t *d, int raw_adc, float mv_at_pin,
                         bool lo_plus, bool lo_minus);

#ifdef __cplusplus
}
#endif

#endif /* RVT_AD8232_DSP_H */
