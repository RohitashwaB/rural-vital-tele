#ifndef RVT_I2C_SENSORS_H
#define RVT_I2C_SENSORS_H

#include "system_contracts.h"
#include "esp_err.h"
#include "freertos/FreeRTOS.h"
#include <stdint.h>
#include <stdbool.h>

/*--------------------------------------------------------------------------
 * 400 kHz I2C master driver for MAX30102 (0x57), MLX90614 (0x5A), DS3231 (0x68).
 * GPIO ISR (MAX30102 INT) uses vTaskNotifyGiveFromISR to wake SensorTask.
 *--------------------------------------------------------------------------*/

typedef struct {
    int16_t  red;
    int16_t  ir;
    uint8_t  sqi;                 /* signal quality index 0..100 */
    bool     finger_present;
} max30102_sample_t;

typedef struct {
    int16_t  body_temp_c_x10;     /* MLX90614 object temp * 10 */
} mlx90614_sample_t;

typedef struct {
    uint32_t unix_seconds;        /* BCD -> Unix */
} ds3231_sample_t;

/* Initialize I2C master at 400 kHz. */
esp_err_t rvt_i2c_sensors_init(void);

/* Read one MAX30102 FIFO sample (blocking, < 2 ms at 400 kHz). */
esp_err_t rvt_max30102_read_sample(max30102_sample_t *out);

/* Read MLX90614 object temperature. */
esp_err_t rvt_mlx90614_read_temp(mlx90614_sample_t *out);

/* Read DS3231 RTC and convert to Unix seconds. */
esp_err_t rvt_ds3231_read_time(ds3231_sample_t *out);

/* Install GPIO ISR on MAX30102 INT; caller provides task handle to notify. */
esp_err_t rvt_max30102_irq_install(TaskHandle_t task_to_notify);

/* Deinitialize I2C bus. */
esp_err_t rvt_i2c_sensors_deinit(void);

#endif /* RVT_I2C_SENSORS_H */
