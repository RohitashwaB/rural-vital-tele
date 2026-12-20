#ifndef RVT_I2C_SENSORS_H
#define RVT_I2C_SENSORS_H

#include "system_contracts.h"
#include "esp_err.h"
#include "freertos/FreeRTOS.h"
#ifndef RVT_NATIVE_HOST
#include "driver/i2c_master.h"
#endif
#include <stdint.h>
#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

/*--------------------------------------------------------------------------
 * 400 kHz I2C master driver for MAX30102 (0x57), DS3231 (0x68).
 * DS18B20 on 1-Wire GPIO4. AD8232 on ADC1_CH6 (GPIO34).
 * GPIO ISR (MAX30102 INT) uses vTaskNotifyGiveFromISR to wake SensorTask.
 *--------------------------------------------------------------------------*/

typedef struct {
    int16_t  red;
    int16_t  ir;
    uint8_t  sqi;                 /* signal quality index 0..100 */
    bool     finger_present;
} max30102_sample_t;

typedef struct {
    uint32_t unix_seconds;        /* BCD -> Unix */
} ds3231_sample_t;

/* Initialize I2C master at 400 kHz (SIM_SENSORS=1 skips real I2C). */
esp_err_t rvt_i2c_sensors_init(void);

/* Shared I2C0 (SDA=GPIO21 / SCL=GPIO22) master bus handle and mutex.
 * Callers must hold rvt_i2c0_lock() across every I2C0 transfer and must
 * NOT call i2c_new_master_bus() or i2c_del_master_bus() on I2C0. */
#ifndef RVT_NATIVE_HOST
i2c_master_bus_handle_t rvt_i2c0_get_bus(void);
#endif
bool rvt_i2c0_lock(uint32_t timeout_ms);
void rvt_i2c0_unlock(void);

typedef enum {
    RVT_OXI_NONE     = 0,
    RVT_OXI_MAX30102 = 1,
    RVT_OXI_MAX30100 = 2,
    RVT_OXI_UNKNOWN  = 3,
} rvt_oximeter_model_t;

/* Per-sensor detection results (esp32_auto plug-and-play probing). */
bool rvt_sensor_detected_rtc(void);       /* DS3231 on I2C_NUM_0 0x68 */
bool rvt_sensor_detected_hr_spo2(void);   /* MAX30102 on I2C 0x57 (part_id=0x15) */
rvt_oximeter_model_t rvt_sensor_oximeter_model(void);
const char *rvt_sensor_oximeter_model_name(void);
bool rvt_sensor_detected_temp(void);      /* DS18B20 on 1-Wire GPIO4 */
bool rvt_sensor_ad8232_leads_off(void);   /* AD8232 LO+/LO- on GPIO33/32 */
bool rvt_sensor_no_data(void);            /* scenario fault: NO_DATA */
void rvt_sensor_set_fault(bool fault);
void rvt_sensor_set_sqi(int8_t sqi);

/* DS18B20 temperature read (1-Wire GPIO4), degC * 10, or INT16_MIN on failure. */
int16_t rvt_ds18b20_read_temp_x10(void);

/* Reset DS18B20 driver state (call on re-probe). */
void rvt_ds18b20_reset_state(void);

/* SIM scenario override (-1 = auto cycle). SIM_SENSORS=1 only. */
#if defined(SIM_SENSORS) && SIM_SENSORS == 1
void rvt_sim_force_scenario(int scenario);
#endif

/* Auto-probe vital reader. !SIM_SENSORS only. */
#if !defined(SIM_SENSORS) || SIM_SENSORS == 0
esp_err_t rvt_auto_read_vitals(VitalsFrame_t *vitals);
#endif

/* Read one MAX30102 FIFO sample (blocking, < 2 ms at 400 kHz). */
esp_err_t rvt_max30102_read_sample(max30102_sample_t *out);
esp_err_t rvt_max30102_get_vitals(int16_t *hr_bpm_x10, int16_t *spo2_pct_x10,
                                  uint8_t *sqi, bool *finger_present);

/* Read DS3231 RTC and convert to Unix seconds. */
esp_err_t rvt_ds3231_read_time(ds3231_sample_t *out);

/* Install GPIO ISR on MAX30102 INT; caller provides task handle to notify. */
esp_err_t rvt_max30102_irq_install(TaskHandle_t task_to_notify);

/* Deinitialize I2C bus. */
esp_err_t rvt_i2c_sensors_deinit(void);
void rvt_i2c_scan_cli(void (*print_fn)(const char *s));

/*--------------------------------------------------------------------------
 * SIM vital simulation (SIM_SENSORS=1 only).
 * Produces all 6 vitals: BP, SpO2, temperature, glucose, ECG, pulse.
 *--------------------------------------------------------------------------*/
esp_err_t rvt_sim_read_vitals(VitalsFrame_t *vitals);
esp_err_t rvt_sim_read_glucose(int16_t *glucose_mg_dl);
esp_err_t rvt_sim_read_ecg(int8_t *hr_bpm, bool *leads_off, bool *irregular_rhythm,
                           uint8_t *waveform_sha256_8);
esp_err_t rvt_sim_read_pulse(int8_t *hr_bpm, bool *available);

#ifdef __cplusplus
}
#endif

#endif /* RVT_I2C_SENSORS_H */