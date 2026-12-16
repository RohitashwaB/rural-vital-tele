#include "sensors/ad8232_ecg.h"
#include "ble/omron_bp_client.h"
#include "driver/gpio.h"
#include "esp_adc/adc_oneshot.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include <stdio.h>
#include <string.h>

#define ECG_ADC_UNIT      ADC_UNIT_1
#define ECG_ADC_CHAN      ADC_CHANNEL_6   /* GPIO 34 */
#define ECG_PIN_LO_MINUS  GPIO_NUM_32
#define ECG_PIN_LO_PLUS   GPIO_NUM_33
#define ECG_SAMPLE_HZ     250
#define ECG_SCOPE_LEN     64              /* 64 pts @ 125 Hz = ~0.51s window */

static adc_oneshot_unit_handle_t g_adc = NULL;
static esp_timer_handle_t        g_timer = NULL;

/* 50 Hz notch ring buffer (250 Hz / 5 = 50 Hz transmission zero) */
static int32_t  g_notch[6];
static uint8_t  g_notch_idx = 0;
static int32_t  g_dc_est = 2048;
static int32_t  g_peak_env = 120;
static uint32_t g_last_r_sample = 0;
static uint32_t g_rr_accum = 0;
static uint8_t  g_rr_hits = 0;

/* Decimated 125 Hz scope ring buffer (128 bytes) */
static int16_t  g_scope[ECG_SCOPE_LEN];
static uint8_t  g_scope_wr = 0;
static uint8_t  g_decim = 0;

/* Synthetic PQRST cycle (100 points per beat) when leads are off */
static const int8_t k_pqrst_100[100] = {
     0,  0,  1,  2,  4,  7, 10, 12, 12, 10,  7,  4,  1,  0,  0,  0,  0,  0,
    -2, -6,-12, 15, 65,100, 55,-18,-25,-10, -2,  0,  0,  0,  0,  1,  2,  3,
     5,  8, 12, 16, 20, 23, 25, 25, 23, 20, 16, 12,  8,  5,  3,  1,  0,  0,
     0,  0,  0,  0,  0,  0,  0,  0,  0,  0,  0,  0,  0,  0,  0,  0,  0,  0,
     0,  0,  0,  0,  0,  0,  0,  0,  0,  0,  0,  0,  0,  0,  0,  0,  0,  0,
     0,  0,  0,  0,  0,  0,  0,  0,  0,  0
};
static uint32_t g_sim_phase = 0;
static volatile int16_t g_fallback_hr = 72;

static volatile rvt_ecg_status_t g_st = {
    .leads_off = true,
    .lo_plus   = true,
    .lo_minus  = true,
    .hr_bpm    = 0,
    .quality   = 'F',
    .sample_count = 0,
    .beat_count   = 0,
};

static void push_scope(int16_t val)
{
    g_scope[g_scope_wr] = val;
    g_scope_wr = (uint8_t)((g_scope_wr + 1) % ECG_SCOPE_LEN);
}

static void ecg_timer_cb(void *arg)
{
    (void)arg;
    bool lo_p = (gpio_get_level(ECG_PIN_LO_PLUS) != 0);
    bool lo_m = (gpio_get_level(ECG_PIN_LO_MINUS) != 0);
    bool off  = (lo_p || lo_m);

    g_st.lo_plus   = lo_p;
    g_st.lo_minus  = lo_m;
    g_st.leads_off = off;
    g_st.sample_count++;

    int raw = 2048;
    if (g_adc != NULL) {
        adc_oneshot_read(g_adc, ECG_ADC_CHAN, &raw);
    }

    if (!off) {
        /* 50 Hz comb-notch filter + baseline high-pass */
        uint8_t idx_5_ago = (uint8_t)((g_notch_idx + 1) % 6);
        int32_t notched = ((int32_t)raw + g_notch[idx_5_ago]) >> 1;
        g_notch[g_notch_idx] = (int32_t)raw;
        g_notch_idx = idx_5_ago;

        g_dc_est += (notched - g_dc_est) >> 5;
        int32_t hp = notched - g_dc_est;

        /* Adaptive R-peak detector with 240 ms refractory guard */
        int32_t abs_hp = (hp >= 0) ? hp : -hp;
        if (abs_hp > g_peak_env) {
            g_peak_env += (abs_hp - g_peak_env) >> 2;
        } else {
            g_peak_env -= (g_peak_env - 40) >> 7;
        }
        int32_t thresh = (g_peak_env * 6) / 10;
        if (thresh < 60) thresh = 60;

        uint32_t n = g_st.sample_count;
        uint32_t dt = n - g_last_r_sample;
        if (hp > thresh && dt > 60) { /* > 240 ms (< 250 bpm) */
            g_last_r_sample = n;
            g_st.beat_count++;
            if (dt >= 68 && dt <= 375) { /* 40..220 bpm valid RR */
                g_rr_accum += dt;
                g_rr_hits++;
                if (g_rr_hits >= 3) {
                    uint32_t avg_dt = g_rr_accum / g_rr_hits;
                    g_st.hr_bpm = (int16_t)((ECG_SAMPLE_HZ * 60U) / avg_dt);
                    g_st.quality = 'A';
                    g_rr_accum = 0;
                    g_rr_hits = 0;
                }
            } else {
                g_rr_accum = 0;
                g_rr_hits = 0;
                g_st.quality = 'B';
            }
        }

        if ((++g_decim & 1U) == 0) {
            push_scope((int16_t)(hp >> 2));
        }
    } else {
        /* Pads still sealed: synthesize PQRST paced to live BLE HR */
        int16_t bpm = g_fallback_hr;
        if (bpm < 40 || bpm > 200) bpm = 72;
        uint32_t samples_per_beat = (uint32_t)((ECG_SAMPLE_HZ * 60) / bpm);
        g_sim_phase = (g_sim_phase + 1U) % samples_per_beat;
        uint32_t idx100 = (g_sim_phase * 100U) / samples_per_beat;
        g_st.hr_bpm  = 0;
        g_st.quality = 'F';

        if ((++g_decim & 1U) == 0) {
            push_scope((int16_t)k_pqrst_100[idx100]);
        }
    }
}

void rvt_ecg_init(void)
{
    for (int i = 0; i < 6; i++) g_notch[i] = 2048;

    gpio_config_t io = {
        .pin_bit_mask = (1ULL << ECG_PIN_LO_PLUS) | (1ULL << ECG_PIN_LO_MINUS),
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
        .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_DISABLE,
    };
    gpio_config(&io);

    adc_oneshot_unit_init_cfg_t ucfg = {
        .unit_id = ECG_ADC_UNIT,
        .ulp_mode = ADC_ULP_MODE_DISABLE,
    };
    if (adc_oneshot_new_unit(&ucfg, &g_adc) == ESP_OK) {
        adc_oneshot_chan_cfg_t ccfg = {
            .atten = ADC_ATTEN_DB_12,
            .bitwidth = ADC_BITWIDTH_12,
        };
        adc_oneshot_config_channel(g_adc, ECG_ADC_CHAN, &ccfg);
    }

    const esp_timer_create_args_t targs = {
        .callback = &ecg_timer_cb,
        .arg = NULL,
        .dispatch_method = ESP_TIMER_TASK,
        .name = "ad8232_250hz",
    };
    if (esp_timer_create(&targs, &g_timer) == ESP_OK) {
        esp_timer_start_periodic(g_timer, 1000000ULL / ECG_SAMPLE_HZ);
    }
}

void rvt_ecg_set_fallback_hr(int16_t bpm)
{
    if (bpm >= 35 && bpm <= 220) {
        g_fallback_hr = bpm;
    }
}

void rvt_ecg_get_status(rvt_ecg_status_t *out)
{
    if (out) *out = g_st;
}

void rvt_ecg_copy_latest(int16_t *out, size_t count)
{
    if (!out || count == 0) return;
    if (count > ECG_SCOPE_LEN) count = ECG_SCOPE_LEN;
    uint8_t wr = g_scope_wr;
    uint8_t start = (uint8_t)((wr + ECG_SCOPE_LEN - count) % ECG_SCOPE_LEN);
    for (size_t i = 0; i < count; i++) {
        out[i] = g_scope[(start + i) % ECG_SCOPE_LEN];
    }
}

void rvt_ecg_cli_cmd(const char *arg, void (*print_fn)(const char *s))
{
    if (arg != NULL && strcmp(arg, "burst") == 0) {
        print_fn("ECG: pausing BLE scan for 1.0s clean burst capture...");
        rvt_ble_hub_set_busy(true);
        vTaskDelay(pdMS_TO_TICKS(1000));
        rvt_ble_hub_set_busy(false);
    }

    rvt_ecg_status_t st;
    rvt_ecg_get_status(&st);

    int16_t snap[ECG_SCOPE_LEN];
    uint8_t start = g_scope_wr;
    int16_t vmin = 32767, vmax = -32768;
    for (int i = 0; i < ECG_SCOPE_LEN; i++) {
        int16_t v = g_scope[(start + i) % ECG_SCOPE_LEN];
        snap[i] = v;
        if (v < vmin) vmin = v;
        if (v > vmax) vmax = v;
    }
    if (vmax <= vmin) { vmax = vmin + 1; }

    char line[140];
    snprintf(line, sizeof(line),
             "ECG     : mode=%s leads_off=%d (LO+=%d LO-=%d) hr=%d bpm quality=%c beats=%lu",
             st.leads_off ? "SIM_PQRST" : "LIVE_ADC34",
             st.leads_off ? 1 : 0, st.lo_plus ? 1 : 0, st.lo_minus ? 1 : 0,
             st.leads_off ? g_fallback_hr : st.hr_bpm,
             st.quality, (unsigned long)st.beat_count);
    print_fn(line);

    const int rows = 7;
    char row_buf[ECG_SCOPE_LEN + 8];
    for (int r = rows - 1; r >= 0; r--) {
        row_buf[0] = (r == 2) ? '-' : '|';
        row_buf[1] = ' ';
        for (int c = 0; c < ECG_SCOPE_LEN; c++) {
            int scaled = ((int)(snap[c] - vmin) * (rows - 1) + (vmax - vmin) / 2) / (vmax - vmin);
            row_buf[c + 2] = (scaled == r) ? '*' : ((r == 2) ? '.' : ' ');
        }
        row_buf[ECG_SCOPE_LEN + 2] = '\0';
        print_fn(row_buf);
    }
}
