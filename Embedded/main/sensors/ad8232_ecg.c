#include "sensors/ad8232_ecg.h"
#include "ble/omron_bp_client.h"
#include "driver/gpio.h"
#include "esp_adc/adc_oneshot.h"
#include "esp_adc/adc_cali.h"
#include "esp_adc/adc_cali_scheme.h"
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
#define ECG_FIFO_LEN      256             /* power of 2, ~1.02 s @ 250 Hz */
#define ECG_SCOPE_LEN     64

static adc_oneshot_unit_handle_t g_adc = NULL;
static adc_cali_handle_t         g_adc_cali = NULL;
static bool                      g_adc_cali_ok = false;
static esp_timer_handle_t        g_timer = NULL;
static rvt_ecg_dsp_t             g_dsp;

/* 250 Hz SPSC FIFO of calibrated skin-referred microvolts */
static int16_t           g_fifo[ECG_FIFO_LEN];
static volatile uint16_t g_fifo_wr = 0;
static volatile uint16_t g_fifo_rd = 0;

/* Snapshot scope ring for CLI ASCII plot */
static int16_t g_scope[ECG_SCOPE_LEN];
static uint8_t g_scope_wr = 0;

static volatile rvt_ecg_status_t g_st = {
    .leads_off     = true,
    .lo_plus       = true,
    .lo_minus      = true,
    .fsm_state     = RVT_ECG_STATE_LEADS_OFF,
    .clipped       = false,
    .lead_inverted = false,
    .sqi           = 0,
    .hr_bpm        = 0,
    .quality       = 'F',
    .sample_count  = 0,
    .beat_count    = 0,
};

static inline void fifo_push(int16_t uv)
{
    uint16_t wr = g_fifo_wr;
    uint16_t rd = g_fifo_rd;
    if ((uint16_t)(wr - rd) >= ECG_FIFO_LEN) {
        g_fifo_rd = (uint16_t)(rd + 1U); /* drop oldest on overrun */
    }
    g_fifo[wr & (ECG_FIFO_LEN - 1U)] = uv;
    g_fifo_wr = (uint16_t)(wr + 1U);
}

static void ecg_timer_cb(void *arg)
{
    (void)arg;
    bool lo_p = (gpio_get_level(ECG_PIN_LO_PLUS) != 0);
    bool lo_m = (gpio_get_level(ECG_PIN_LO_MINUS) != 0);

    int raw = 0;
    float mv_pin = 1650.0f;
    if (g_adc != NULL && adc_oneshot_read(g_adc, ECG_ADC_CHAN, &raw) == ESP_OK) {
        int mv_i = 0;
        if (g_adc_cali_ok && adc_cali_raw_to_voltage(g_adc_cali, raw, &mv_i) == ESP_OK) {
            mv_pin = (float)mv_i;
        } else {
            mv_pin = (float)raw * 3300.0f / 4095.0f;
        }
    }

    int16_t uv = rvt_ecg_dsp_step(&g_dsp, raw, mv_pin, lo_p, lo_m);
    fifo_push(uv);
    g_scope[g_scope_wr] = uv;
    g_scope_wr = (uint8_t)((g_scope_wr + 1U) % ECG_SCOPE_LEN);

    g_st.lo_plus       = lo_p;
    g_st.lo_minus      = lo_m;
    g_st.fsm_state     = (uint8_t)g_dsp.state;
    g_st.leads_off     = (g_dsp.state == RVT_ECG_STATE_LEADS_OFF);
    g_st.clipped       = g_dsp.clipped;
    g_st.lead_inverted = g_dsp.lead_inverted;
    g_st.sqi           = g_dsp.sqi;
    g_st.hr_bpm        = (g_dsp.state == RVT_ECG_STATE_LIVE) ? g_dsp.hr_bpm : 0;
    g_st.quality       = g_st.leads_off ? 'F'
                       : ((g_dsp.state == RVT_ECG_STATE_LIVE && g_dsp.sqi >= 45) ? 'A' : 'B');
    g_st.sample_count++;
    g_st.beat_count    = g_dsp.beat_count;
}

void rvt_ecg_init(void)
{
    rvt_ecg_dsp_init(&g_dsp, (float)ECG_SAMPLE_HZ);

    gpio_config_t io = {
        .pin_bit_mask = (1ULL << ECG_PIN_LO_PLUS) | (1ULL << ECG_PIN_LO_MINUS),
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_DISABLE,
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

#if ADC_CALI_SCHEME_LINE_FITTING_SUPPORTED
        adc_cali_line_fitting_config_t cal_cfg = {
            .unit_id = ECG_ADC_UNIT,
            .atten = ADC_ATTEN_DB_12,
            .bitwidth = ADC_BITWIDTH_12,
        };
        if (adc_cali_create_scheme_line_fitting(&cal_cfg, &g_adc_cali) == ESP_OK) {
            g_adc_cali_ok = true;
        }
#endif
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
    (void)bpm; /* Live ECG never synthesizes PQRST from fallback HR. */
}

void rvt_ecg_get_status(rvt_ecg_status_t *out)
{
    if (out) *out = g_st;
}

bool rvt_ecg_leads_off(void)
{
    return g_st.leads_off;
}

bool rvt_ecg_pop_batch(int16_t *out, size_t count)
{
    if (!out || count == 0 || count > ECG_FIFO_LEN) return false;
    uint16_t rd = g_fifo_rd;
    uint16_t wr = g_fifo_wr;
    if ((uint16_t)(wr - rd) < (uint16_t)count) return false;
    for (size_t i = 0; i < count; i++) {
        out[i] = g_fifo[(rd + (uint16_t)i) & (ECG_FIFO_LEN - 1U)];
    }
    g_fifo_rd = (uint16_t)(rd + (uint16_t)count);
    return true;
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

    const char *mode = (st.fsm_state == RVT_ECG_STATE_LEADS_OFF) ? "LEADS_OFF"
                     : ((st.fsm_state == RVT_ECG_STATE_SETTLING) ? "SETTLING" : "LIVE_ADC34");
    char line[160];
    snprintf(line, sizeof(line),
             "ECG     : mode=%s leads_off=%d (LO+=%d LO-=%d) clip=%d inv=%d hr=%d bpm sqi=%u beats=%lu",
             mode, st.leads_off ? 1 : 0, st.lo_plus ? 1 : 0, st.lo_minus ? 1 : 0,
             st.clipped ? 1 : 0, st.lead_inverted ? 1 : 0,
             st.hr_bpm, (unsigned)st.sqi, (unsigned long)st.beat_count);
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
