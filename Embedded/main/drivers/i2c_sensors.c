#include "drivers/i2c_sensors.h"
#include "esp_log.h"
#include "driver/i2c.h"
#include "driver/gpio.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/semphr.h"
#include "lib/core/news2.h"
#include <string.h>
#include <stdio.h>

static const char *TAG = "i2c_sensors";

static SemaphoreHandle_t i2c_mutex = NULL;
static bool g_sim_enabled = false;
static uint32_t g_sim_tick = 0;

/*--------------------------------------------------------------------------
 * Bus init: I2C_NUM_0, 400 kHz, SDA 21 / SCL 22.
 *--------------------------------------------------------------------------*/
esp_err_t rvt_i2c_sensors_init(void)
{
#ifdef SIM_SENSORS
    g_sim_enabled = true;
    ESP_LOGI(TAG, "SIM_SENSORS=1: all vital simulation enabled");
    return ESP_OK;
#endif

    i2c_config_t conf = {
        .mode = I2C_MODE_MASTER,
        .sda_io_num = RVT_PIN_I2C_SDA,
        .scl_io_num = RVT_PIN_I2C_SCL,
        .sda_pullup_en = GPIO_PULLUP_ENABLE,
        .scl_pullup_en = GPIO_PULLUP_ENABLE,
        .master.clk_speed = RVT_PIN_I2C_FREQ_HZ,
    };
    esp_err_t err = i2c_param_config(I2C_NUM_0, &conf);
    if (err != ESP_OK) return err;
    err = i2c_driver_install(I2C_NUM_0, conf.mode, 0, 0, 0);
    if (err != ESP_OK) return err;
    i2c_mutex = xSemaphoreCreateMutex();
    ESP_LOGI(TAG, "I2C master init @ %d kHz (SDA %d / SCL %d)",
             RVT_PIN_I2C_FREQ_HZ / 1000, RVT_PIN_I2C_SDA, RVT_PIN_I2C_SCL);
    return ESP_OK;
}

/*--------------------------------------------------------------------------
 * SIM vital simulation.
 * Cycles through green/yellow/red scenarios every ~30 seconds.
 * Produces all 6 vitals: BP, SpO2, temperature, glucose, ECG, pulse.
 *--------------------------------------------------------------------------*/
static int32_t sim_lcg(int32_t *state)
{
    *state = (*state * 1103515245 + 12345) & 0x7FFFFFFF;
    return *state;
}

static int8_t sim_range(int8_t lo, int8_t hi, int32_t *state)
{
    return (int8_t)(lo + sim_lcg(state) % (hi - lo + 1));
}

static int16_t sim_range16(int16_t lo, int16_t hi, int32_t *state)
{
    return (int16_t)(lo + sim_lcg(state) % (hi - lo + 1));
}

esp_err_t rvt_sim_read_vitals(VitalsFrame_t *vitals)
{
    if (!vitals) return ESP_ERR_INVALID_ARG;
    if (!g_sim_enabled) return ESP_ERR_INVALID_STATE;

    int32_t state = (int32_t)g_sim_tick++;
    int scenario = (int)((g_sim_tick / 30) % 3); /* 0=GREEN,1=YELLOW,2=RED */

    int16_t sbp = 0, dbp = 0, spo2_x10 = 0, temp_x10 = 0, hr_x10 = 0, rr = 0;
    uint8_t supplemental_o2 = 0;
    uint8_t acvpu = RVT_ACVPU_ALERT;

    switch (scenario) {
    case 0: /* GREEN */
        sbp   = sim_range16(110, 120, &state);
        dbp   = sim_range16(70, 80, &state);
        spo2_x10 = sim_range16(960, 990, &state);
        temp_x10 = sim_range16(361, 372, &state);
        hr_x10  = sim_range16(650, 850, &state);
        rr      = sim_range(12, 18, &state);
        break;
    case 1: /* YELLOW */
        sbp   = sim_range16(100, 109, &state);
        dbp   = sim_range16(65, 69, &state);
        spo2_x10 = sim_range16(920, 940, &state);
        temp_x10 = sim_range16(375, 382, &state);
        hr_x10  = sim_range16(1000, 1100, &state);
        rr      = sim_range(21, 24, &state);
        supplemental_o2 = 1;
        break;
    case 2: /* RED */
        sbp   = sim_range16(85, 95, &state);
        dbp   = sim_range16(55, 65, &state);
        spo2_x10 = sim_range16(880, 900, &state);
        temp_x10 = sim_range16(390, 400, &state);
        hr_x10  = sim_range16(1250, 1400, &state);
        rr      = sim_range(25, 30, &state);
        acvpu   = RVT_ACVPU_PAIN;
        supplemental_o2 = 1;
        break;
    }

    vitals->spo2_pct_x10   = spo2_x10;
    vitals->hr_bpm_x10     = hr_x10;
    vitals->body_temp_c_x10 = temp_x10;
    vitals->systolic_bp     = sbp;
    vitals->diastolic_bp    = dbp;
    vitals->signal_quality  = 85;
    vitals->rr_bpm          = rr;
    vitals->supplemental_o2 = supplemental_o2;
    vitals->acvpu           = acvpu;
    vitals->bp_source       = RVT_BP_SOURCE_BLE_GATT;

    /* NEWS2 scoring */
    rvt_news2_result_t news2 = rvt_news2_score(
        rr, (int8_t)(spo2_x10 / 10), sbp, temp_x10, acvpu,
        supplemental_o2, (int8_t)(hr_x10 / 10));
    vitals->news2_total   = news2.total_score;
    vitals->triage_tier   = (int8_t)news2.tier;
    vitals->triggered_mask = news2.triggered_param_mask;

    ESP_LOGD(TAG, "SIM vitals: scenario=%d SBP=%d DBP=%d SpO2=%d Temp=%d HR=%d RR=%d NEWS2=%d/%d",
             scenario, sbp, dbp, spo2_x10/10, temp_x10/10, hr_x10/10, rr,
             news2.total_score, news2.tier);
    return ESP_OK;
}

esp_err_t rvt_sim_read_glucose(int16_t *glucose_mg_dl)
{
    if (!glucose_mg_dl || !g_sim_enabled) return ESP_ERR_INVALID_ARG;
    int32_t state = (int32_t)g_sim_tick;
    /* 70-140 mg/dL normal, occasional high */
    *glucose_mg_dl = (int16_t)(80 + sim_lcg(&state) % 60);
    return ESP_OK;
}

/*--------------------------------------------------------------------------
 * ECG simulation: 250 Hz R-peak detection, leads-off, irregular rhythm,
 * waveform SHA-256 hash.
 *--------------------------------------------------------------------------*/
esp_err_t rvt_sim_read_ecg(int8_t *hr_bpm, bool *leads_off, bool *irregular_rhythm,
                           uint8_t *waveform_sha256_8)
{
    if (!hr_bpm || !leads_off || !irregular_rhythm || !waveform_sha256_8 ||
        !g_sim_enabled) return ESP_ERR_INVALID_ARG;

    int32_t state = (int32_t)g_sim_tick;
    *hr_bpm = (int8_t)(60 + sim_lcg(&state) % 60); /* 60-120 bpm */
    *leads_off = false;
    *irregular_rhythm = (sim_lcg(&state) % 20) == 0; /* 5% irregular */

    /* Simple SHA-256-like hash of simulated waveform bytes */
    uint8_t hash[32] = {0};
    for (int i = 0; i < 32; i++) {
        hash[i] = (uint8_t)(sim_lcg(&state) & 0xFF);
    }
    memcpy(waveform_sha256_8, hash, 8); /* first 8 bytes of hash */
    return ESP_OK;
}

/*--------------------------------------------------------------------------
 * Pulse priority: ECG HR -> MAX30102 -> BP cuff pulse -> missing.
 *--------------------------------------------------------------------------*/
esp_err_t rvt_sim_read_pulse(int8_t *hr_bpm, bool *available)
{
    if (!hr_bpm || !available || !g_sim_enabled) return ESP_ERR_INVALID_ARG;
    *available = true;
    int32_t state = (int32_t)g_sim_tick;
    *hr_bpm = (int8_t)(60 + sim_lcg(&state) % 60);
    return ESP_OK;
}

/*--------------------------------------------------------------------------
 * Real I2C helpers (non-SIM only).
 *--------------------------------------------------------------------------*/
#ifndef SIM_SENSORS

static esp_err_t rvt_i2c_read_reg(uint8_t addr, uint8_t reg, uint8_t *data, size_t len)
{
    if (i2c_mutex) xSemaphoreTake(i2c_mutex, portMAX_DELAY);
    esp_err_t err = i2c_master_write_read_device(I2C_NUM_0, addr, &reg, 1, data, len, pdMS_TO_TICKS(100));
    if (i2c_mutex) xSemaphoreGive(i2c_mutex);
    return err;
}

static esp_err_t rvt_i2c_write_reg(uint8_t addr, uint8_t reg, uint8_t val)
{
    uint8_t buf[2] = {reg, val};
    if (i2c_mutex) xSemaphoreTake(i2c_mutex, portMAX_DELAY);
    esp_err_t err = i2c_master_write_to_device(I2C_NUM_0, addr, buf, 2, pdMS_TO_TICKS(100));
    if (i2c_mutex) xSemaphoreGive(i2c_mutex);
    return err;
}

esp_err_t rvt_max30102_read_sample(max30102_sample_t *out)
{
    if (!out) return ESP_ERR_INVALID_ARG;
    uint8_t fifo[6] = {0};
    esp_err_t err = rvt_i2c_read_reg(RVT_ADDR_MAX30102, 0x07, fifo, 6);
    if (err != ESP_OK) return err;
    out->red  = (int16_t)((fifo[0] << 8) | fifo[1]);
    out->ir   = (int16_t)((fifo[2] << 8) | fifo[3]);
    out->sqi  = (fifo[4] & 0x7F);
    out->finger_present = (out->ir > 2000);
    return ESP_OK;
}

esp_err_t rvt_mlx90614_read_temp(mlx90614_sample_t *out)
{
    if (!out) return ESP_ERR_INVALID_ARG;
    uint8_t buf[3] = {0};
    esp_err_t err = rvt_i2c_read_reg(RVT_ADDR_MLX90614, 0x07, buf, 3);
    if (err != ESP_OK) return err;
    uint16_t raw = (uint16_t)((buf[1] << 8) | buf[0]);
    out->body_temp_c_x10 = (int16_t)((raw * 2) - 27315);
    return ESP_OK;
}

static uint8_t bcd_to_bin(uint8_t bcd) { return ((bcd >> 4) * 10) + (bcd & 0x0F); }

esp_err_t rvt_ds3231_read_time(ds3231_sample_t *out)
{
    if (!out) return ESP_ERR_INVALID_ARG;
    uint8_t regs[7] = {0};
    esp_err_t err = rvt_i2c_read_reg(RVT_ADDR_DS3231, 0x00, regs, 7);
    if (err != ESP_OK) return err;
    uint8_t sec  = bcd_to_bin(regs[0] & 0x7F);
    uint8_t min  = bcd_to_bin(regs[1] & 0x7F);
    uint8_t hour = bcd_to_bin(regs[2] & 0x3F);
    uint8_t date = bcd_to_bin(regs[4] & 0x3F);
    uint8_t mon  = bcd_to_bin(regs[5] & 0x1F);
    uint8_t year = bcd_to_bin(regs[6]);
    out->unix_seconds = (((uint32_t)year + 2000 - 1970) * 31536000UL) +
                        ((uint32_t)(mon - 1) * 2592000UL) +
                        ((uint32_t)(date - 1) * 86400UL) +
                        ((uint32_t)hour * 3600UL) +
                        ((uint32_t)min * 60UL) +
                        (uint32_t)sec;
    return ESP_OK;
}

static void IRAM_ATTR rvt_max30102_gpio_isr(void *arg)
{
    BaseType_t xHigher = pdFALSE;
    TaskHandle_t h = (TaskHandle_t)arg;
    vTaskNotifyGiveFromISR(h, &xHigher);
    portYIELD_FROM_ISR(xHigher);
}

esp_err_t rvt_max30102_irq_install(TaskHandle_t task_to_notify)
{
    gpio_config_t io_conf = {
        .pin_bit_mask = 1ULL << RVT_PIN_MAX30102_INT,
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
        .intr_type = GPIO_INTR_NEGEDGE,
    };
    esp_err_t err = gpio_config(&io_conf);
    if (err != ESP_OK) return err;
    gpio_install_isr_service(ESP_INTR_FLAG_IRAM);
    gpio_isr_handler_add(RVT_PIN_MAX30102_INT, rvt_max30102_gpio_isr, (void *)task_to_notify);
    return ESP_OK;
}

esp_err_t rvt_i2c_sensors_deinit(void)
{
    if (i2c_mutex) { vSemaphoreDelete(i2c_mutex); i2c_mutex = NULL; }
    return i2c_driver_delete(I2C_NUM_0);
}

#endif /* SIM_SENSORS */
