#include "sensors/ad8232_dsp.h"
#include <math.h>
#include <string.h>

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

#define AD8232_GAIN               1100.0f
#define LEADS_OFF_DEBOUNCE_SMPS   10U     /* 40 ms @ 250 Hz */
#define SETTLING_SMPS             250U    /* 1000 ms @ 250 Hz */
#define CLIP_DEBOUNCE_SMPS        38U     /* 150 ms @ 250 Hz */
#define REFRACTORY_SMPS           55U     /* 220 ms @ 250 Hz */
#define HR_TIMEOUT_SMPS           625U    /* 2.5 s @ 250 Hz */
#define SQI_WINDOW_SMPS           125U    /* 500 ms @ 250 Hz */

static inline float biquad_step(rvt_ecg_biquad_t *bq, float x)
{
    float y = bq->b0 * x + bq->z1;
    bq->z1 = bq->b1 * x - bq->a1 * y + bq->z2;
    bq->z2 = bq->b2 * x - bq->a2 * y;
    return y;
}

static inline void biquad_reset(rvt_ecg_biquad_t *bq)
{
    bq->z1 = 0.0f;
    bq->z2 = 0.0f;
}

static void design_notch(rvt_ecg_biquad_t *bq, float fs, float f0, float q)
{
    float w0 = 2.0f * (float)M_PI * f0 / fs;
    float cosw = cosf(w0);
    float sinw = sinf(w0);
    float alpha = sinw / (2.0f * q);
    float a0 = 1.0f + alpha;
    bq->b0 = 1.0f / a0;
    bq->b1 = (-2.0f * cosw) / a0;
    bq->b2 = 1.0f / a0;
    bq->a1 = (-2.0f * cosw) / a0;
    bq->a2 = (1.0f - alpha) / a0;
    bq->z1 = 0.0f;
    bq->z2 = 0.0f;
}

static void design_lpf(rvt_ecg_biquad_t *bq, float fs, float fc, float q)
{
    float w0 = 2.0f * (float)M_PI * fc / fs;
    float cosw = cosf(w0);
    float sinw = sinf(w0);
    float alpha = sinw / (2.0f * q);
    float a0 = 1.0f + alpha;
    bq->b0 = ((1.0f - cosw) * 0.5f) / a0;
    bq->b1 = (1.0f - cosw) / a0;
    bq->b2 = bq->b0;
    bq->a1 = (-2.0f * cosw) / a0;
    bq->a2 = (1.0f - alpha) / a0;
    bq->z1 = 0.0f;
    bq->z2 = 0.0f;
}

static void design_hpf(rvt_ecg_biquad_t *bq, float fs, float fc, float q)
{
    float w0 = 2.0f * (float)M_PI * fc / fs;
    float cosw = cosf(w0);
    float sinw = sinf(w0);
    float alpha = sinw / (2.0f * q);
    float a0 = 1.0f + alpha;
    bq->b0 = ((1.0f + cosw) * 0.5f) / a0;
    bq->b1 = -(1.0f + cosw) / a0;
    bq->b2 = bq->b0;
    bq->a1 = (-2.0f * cosw) / a0;
    bq->a2 = (1.0f - alpha) / a0;
    bq->z1 = 0.0f;
    bq->z2 = 0.0f;
}

static void sort_u16(uint16_t *arr, uint8_t n)
{
    for (uint8_t i = 1; i < n; i++) {
        uint16_t key = arr[i];
        int j = (int)i - 1;
        while (j >= 0 && arr[j] > key) {
            arr[j + 1] = arr[j];
            j--;
        }
        arr[j + 1] = key;
    }
}

static void sort_f32(float *arr, uint8_t n)
{
    for (uint8_t i = 1; i < n; i++) {
        float key = arr[i];
        int j = (int)i - 1;
        while (j >= 0 && arr[j] > key) {
            arr[j + 1] = arr[j];
            j--;
        }
        arr[j + 1] = key;
    }
}

static void reset_beat_detector(rvt_ecg_dsp_t *d)
{
    memset(d->deriv_buf, 0, sizeof(d->deriv_buf));
    d->deriv_wr = 0;
    memset(d->mwi_buf, 0, sizeof(d->mwi_buf));
    d->mwi_wr = 0;
    d->mwi_sum = 0.0f;
    d->prev_mwi = 0.0f;
    d->spki = 0.004f;
    d->npki = 0.0002f;
    d->have_last_r = false;
    d->last_r_sample = d->sample_idx;
    d->last_step_beat = false;
    memset(d->rr_ms_hist, 0, sizeof(d->rr_ms_hist));
    d->rr_count = 0;
    d->rr_wr = 0;
    d->hr_bpm = 0;
    memset(d->disp_win, 0, sizeof(d->disp_win));
    d->disp_win_wr = 0;
    d->disp_win_fill = 0;
    memset(d->peak_mv_hist, 0, sizeof(d->peak_mv_hist));
    d->peak_mv_count = 0;
    d->peak_mv_wr = 0;
    d->lead_inverted = false;
}

static void reset_sqi_window(rvt_ecg_dsp_t *d)
{
    d->sqi_samples = 0;
    d->sqi_notch_diff_sq = 0.0f;
    d->sqi_qrs_sq = 0.0f;
    d->sqi_base_sq = 0.0f;
    d->sqi_base_mean = 0.0f;
    d->sqi_clip_hits = 0;
}

void rvt_ecg_dsp_reset_filters(rvt_ecg_dsp_t *d, float seed_mv)
{
    if (!d) return;
    biquad_reset(&d->notch50);
    biquad_reset(&d->notch100);
    biquad_reset(&d->lpf38);
    biquad_reset(&d->qrs_hpf);
    biquad_reset(&d->qrs_lpf);
    d->dc_prev_x = seed_mv;
    d->dc_prev_y = 0.0f;
    d->last_display_mv = 0.0f;
    reset_beat_detector(d);
    reset_sqi_window(d);
}

void rvt_ecg_dsp_init(rvt_ecg_dsp_t *d, float fs_hz)
{
    if (!d) return;
    memset(d, 0, sizeof(*d));
    d->fs_hz = (fs_hz > 10.0f) ? fs_hz : 250.0f;
    d->state = RVT_ECG_STATE_LEADS_OFF;
    d->dc_r = expf(-2.0f * (float)M_PI * 0.5f / d->fs_hz);

    design_notch(&d->notch50,  d->fs_hz,  50.0f, 25.0f);
    design_notch(&d->notch100, d->fs_hz, 100.0f, 30.0f);
    design_lpf(&d->lpf38,      d->fs_hz,  38.0f, 0.70710678f);
    design_hpf(&d->qrs_hpf,    d->fs_hz,   5.0f, 0.70710678f);
    design_lpf(&d->qrs_lpf,    d->fs_hz,  15.0f, 0.70710678f);

    rvt_ecg_dsp_reset_filters(d, 0.0f);
}

static int16_t clamp_i16(float v)
{
    if (v > 32767.0f) return 32767;
    if (v < -32768.0f) return -32768;
    return (int16_t)lroundf(v);
}

static void update_sqi(rvt_ecg_dsp_t *d)
{
    if (d->state == RVT_ECG_STATE_LEADS_OFF) {
        d->sqi = 0;
        reset_sqi_window(d);
        return;
    }
    if (d->state == RVT_ECG_STATE_SETTLING) {
        d->sqi = 30;
        reset_sqi_window(d);
        return;
    }
    if (d->sqi_samples == 0) return;

    int score = 100;
    if (d->clipped || d->sqi_clip_hits > 0) {
        score -= 60;
    }
    float inv_n = 1.0f / (float)d->sqi_samples;
    float base_rms = sqrtf(d->sqi_base_sq * inv_n);
    if (base_rms > 0.4f) {
        score -= 30;
    }
    float notch_rms = sqrtf(d->sqi_notch_diff_sq * inv_n);
    float qrs_rms = sqrtf(d->sqi_qrs_sq * inv_n);
    if (notch_rms > qrs_rms * 1.5f && notch_rms > 0.15f) {
        score -= 30;
    }
    if (d->rr_count >= 3) {
        float sum = 0.0f;
        for (uint8_t i = 0; i < d->rr_count; i++) sum += (float)d->rr_ms_hist[i];
        float mean = sum / (float)d->rr_count;
        if (mean > 1.0f) {
            float var = 0.0f;
            for (uint8_t i = 0; i < d->rr_count; i++) {
                float diff = (float)d->rr_ms_hist[i] - mean;
                var += diff * diff;
            }
            float cv = sqrtf(var / (float)d->rr_count) / mean;
            if (cv > 0.35f) score -= 25;
        }
    }
    if (score < 0) score = 0;
    if (score > 100) score = 100;
    d->sqi = (uint8_t)score;
    reset_sqi_window(d);
}

int16_t rvt_ecg_dsp_step(rvt_ecg_dsp_t *d, int raw_adc, float mv_at_pin,
                         bool lo_plus, bool lo_minus)
{
    if (!d) return 0;
    d->sample_idx++;
    d->lo_plus = lo_plus;
    d->lo_minus = lo_minus;
    d->last_step_beat = false;

    const float x_mv = mv_at_pin / AD8232_GAIN;
    const bool raw_off = (lo_plus || lo_minus);

    /* Lead-off debounce FSM */
    if (raw_off) {
        if (d->leads_off_streak < 65535U) d->leads_off_streak++;
        if (d->leads_off_streak >= LEADS_OFF_DEBOUNCE_SMPS) {
            if (d->state != RVT_ECG_STATE_LEADS_OFF) {
                d->state = RVT_ECG_STATE_LEADS_OFF;
                d->clipped = false;
                d->clip_streak = 0;
                rvt_ecg_dsp_reset_filters(d, 0.0f);
            }
        }
    } else {
        d->leads_off_streak = 0;
        if (d->state == RVT_ECG_STATE_LEADS_OFF) {
            d->state = RVT_ECG_STATE_SETTLING;
            d->settling_rem = SETTLING_SMPS;
            d->clipped = false;
            d->clip_streak = 0;
            rvt_ecg_dsp_reset_filters(d, x_mv);
        }
    }

    if (d->state == RVT_ECG_STATE_LEADS_OFF) {
        d->last_display_mv = 0.0f;
        d->hr_bpm = 0;
        d->sqi = 0;
        return 0;
    }

    /* Clipping sub-flag detection (150 ms) */
    bool sample_clipped = (raw_adc <= 20 || raw_adc >= 4075 ||
                           mv_at_pin <= 160.0f || mv_at_pin >= 3080.0f);
    if (sample_clipped) {
        if (d->clip_streak < 65535U) d->clip_streak++;
        if (d->clip_streak >= CLIP_DEBOUNCE_SMPS) d->clipped = true;
    } else {
        d->clip_streak = 0;
        d->clipped = false;
    }

    /* ---- Branch 1: Display pipeline ---- */
    float n50 = biquad_step(&d->notch50, x_mv);
    float notch_removed = x_mv - n50;
    float n100 = biquad_step(&d->notch100, n50);
    /* 1st-order DC blocker (fc = 0.5 Hz) */
    float hp = 0.5f * (1.0f + d->dc_r) * (n100 - d->dc_prev_x) + d->dc_r * d->dc_prev_y;
    d->dc_prev_x = n100;
    d->dc_prev_y = hp;
    float display_mv = biquad_step(&d->lpf38, hp);
    d->last_display_mv = display_mv;

    /* Polarity window buffer */
    d->disp_win[d->disp_win_wr] = display_mv;
    d->disp_win_wr = (uint8_t)((d->disp_win_wr + 1U) % RVT_ECG_POL_WIN);
    if (d->disp_win_fill < RVT_ECG_POL_WIN) d->disp_win_fill++;

    /* ---- Branch 2: Pan-Tompkins-style QRS detection ---- */
    float qbp = biquad_step(&d->qrs_lpf, biquad_step(&d->qrs_hpf, x_mv));

    d->deriv_buf[d->deriv_wr] = qbp;
    uint8_t i0 = d->deriv_wr;
    uint8_t i1 = (uint8_t)((d->deriv_wr + RVT_ECG_DERIV_LEN - 1U) % RVT_ECG_DERIV_LEN);
    uint8_t i3 = (uint8_t)((d->deriv_wr + RVT_ECG_DERIV_LEN - 3U) % RVT_ECG_DERIV_LEN);
    uint8_t i4 = (uint8_t)((d->deriv_wr + RVT_ECG_DERIV_LEN - 4U) % RVT_ECG_DERIV_LEN);
    float deriv = (2.0f * d->deriv_buf[i0] + d->deriv_buf[i1] -
                   d->deriv_buf[i3] - 2.0f * d->deriv_buf[i4]) * 0.125f;
    d->deriv_wr = (uint8_t)((d->deriv_wr + 1U) % RVT_ECG_DERIV_LEN);

    float sq = deriv * deriv;
    d->mwi_sum -= d->mwi_buf[d->mwi_wr];
    d->mwi_buf[d->mwi_wr] = sq;
    d->mwi_sum += sq;
    d->mwi_wr = (uint8_t)((d->mwi_wr + 1U) % RVT_ECG_MWI_LEN);
    float mwi = d->mwi_sum / (float)RVT_ECG_MWI_LEN;

    /* Accumulate SQI metrics */
    d->sqi_samples++;
    d->sqi_notch_diff_sq += notch_removed * notch_removed;
    d->sqi_qrs_sq += qbp * qbp;
    d->sqi_base_mean += 0.02f * (display_mv - d->sqi_base_mean);
    d->sqi_base_sq += d->sqi_base_mean * d->sqi_base_mean;
    if (sample_clipped) d->sqi_clip_hits++;

    /* Settling countdown: filters converge, beat detection suppressed */
    if (d->state == RVT_ECG_STATE_SETTLING) {
        d->hr_bpm = 0;
        if (d->settling_rem > 0) d->settling_rem--;
        if (d->settling_rem == 0) {
            d->state = RVT_ECG_STATE_LIVE;
            d->last_r_sample = d->sample_idx;
            d->have_last_r = false;
            d->spki = (mwi > 0.001f) ? mwi * 2.0f : 0.003f;
            d->npki = 0.0002f;
        }
        if (d->sqi_samples >= SQI_WINDOW_SMPS) update_sqi(d);
        d->prev_mwi = mwi;
        return clamp_i16(display_mv * 1000.0f);
    }

    /* Adaptive threshold & refractory beat trigger (LIVE state) */
    float thr = d->npki + 0.25f * (d->spki - d->npki);
    if (thr < 0.0004f) thr = 0.0004f;

    uint32_t dt = d->sample_idx - d->last_r_sample;
    if (mwi > thr && mwi >= d->prev_mwi && (!d->have_last_r || dt >= REFRACTORY_SMPS)) {
        /* Peak detected */
        d->spki = 0.125f * mwi + 0.875f * d->spki;
        d->last_step_beat = true;
        d->beat_count++;

        if (d->have_last_r) {
            uint32_t rr_ms = (uint32_t)lroundf((float)dt * 1000.0f / d->fs_hz);
            if (rr_ms >= 300U && rr_ms <= 2000U) {
                d->rr_ms_hist[d->rr_wr] = (uint16_t)rr_ms;
                d->rr_wr = (uint8_t)((d->rr_wr + 1U) % RVT_ECG_RR_HIST_LEN);
                if (d->rr_count < RVT_ECG_RR_HIST_LEN) d->rr_count++;
                if (d->rr_count >= 3U) {
                    uint16_t tmp[RVT_ECG_RR_HIST_LEN];
                    memcpy(tmp, d->rr_ms_hist, d->rr_count * sizeof(uint16_t));
                    sort_u16(tmp, d->rr_count);
                    uint16_t med_rr = tmp[d->rr_count / 2U];
                    d->hr_bpm = (med_rr > 0U) ? (int16_t)(60000U / med_rr) : 0;
                }
            }
        }
        d->have_last_r = true;
        d->last_r_sample = d->sample_idx;

        /* Signed polarity check over recent 160 ms display window (covers MWI lag) */
        if (d->disp_win_fill > 0) {
            float ext = d->disp_win[0];
            for (uint8_t i = 1; i < d->disp_win_fill; i++) {
                if (fabsf(d->disp_win[i]) > fabsf(ext)) ext = d->disp_win[i];
            }
            d->peak_mv_hist[d->peak_mv_wr] = ext;
            d->peak_mv_wr = (uint8_t)((d->peak_mv_wr + 1U) % RVT_ECG_PEAK_HIST_LEN);
            if (d->peak_mv_count < RVT_ECG_PEAK_HIST_LEN) d->peak_mv_count++;
            if (d->peak_mv_count >= 3U) {
                float ptmp[RVT_ECG_PEAK_HIST_LEN];
                memcpy(ptmp, d->peak_mv_hist, d->peak_mv_count * sizeof(float));
                sort_f32(ptmp, d->peak_mv_count);
                float med_mv = ptmp[d->peak_mv_count / 2U];
                d->lead_inverted = (med_mv < -0.3f);
            }
        }
    } else if (mwi <= thr) {
        d->npki = 0.125f * mwi + 0.875f * d->npki;
    }

    if (d->have_last_r && (d->sample_idx - d->last_r_sample) > HR_TIMEOUT_SMPS) {
        d->hr_bpm = 0;
        d->rr_count = 0;
        d->rr_wr = 0;
        d->have_last_r = false;
    }

    if (d->sqi_samples >= SQI_WINDOW_SMPS) update_sqi(d);
    d->prev_mwi = mwi;
    return clamp_i16(display_mv * 1000.0f);
}
