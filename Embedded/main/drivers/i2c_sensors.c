#include "drivers/i2c_sensors.h"
#include "esp_log.h"
#include "driver/i2c.h"
#include "driver/gpio.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/semphr.h"

static const char *TAG = "i2c_sensors";

static SemaphoreHandle_t i2c_mutex = NULL;

/*--------------------------------------------------------------------------
 * Bus init: I2C_NUM_0, 400 kHz, SDA 21 / SCL 22.
 *--------------------------------------------------------------------------*/
esp_err_t rvt_i2c_sensors_init(void)
{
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

/*--------------------------------------------------------------------------
 * MAX30102 (0x57): Red/IR PPG + SQI. Stubs keyed to real registers.
 *--------------------------------------------------------------------------*/
esp_err_t rvt_max30102_read_sample(max30102_sample_t *out)
{
    if (!out) return ESP_ERR_INVALID_ARG;
    uint8_t fifo[6] = {0};
    esp_err_t err = rvt_i2c_read_reg(RVT_ADDR_MAX30102, 0x07, fifo, 6); /* FIFO_DATA */
    if (err != ESP_OK) return err;
    out->red  = (int16_t)((fifo[0] << 8) | fifo[1]);
    out->ir   = (int16_t)((fifo[2] << 8) | fifo[3]);
    out->sqi  = (fifo[4] & 0x7F);
    out->finger_present = (out->ir > 2000);
    return ESP_OK;
}

/*--------------------------------------------------------------------------
 * MLX90614 (0x5A): object temp (0x07, SMBus read word).
 *--------------------------------------------------------------------------*/
esp_err_t rvt_mlx90614_read_temp(mlx90614_sample_t *out)
{
    if (!out) return ESP_ERR_INVALID_ARG;
    uint8_t buf[3] = {0};
    esp_err_t err = rvt_i2c_read_reg(RVT_ADDR_MLX90614, 0x07, buf, 3);
    if (err != ESP_OK) return err;
    uint16_t raw = (uint16_t)((buf[1] << 8) | buf[0]);
    out->body_temp_c_x10 = (int16_t)((raw * 2) - 27315); /* K*0.02 -> C*10 */
    return ESP_OK;
}

/*--------------------------------------------------------------------------
 * DS3231 (0x68): BCD UTC time -> Unix seconds.
 *--------------------------------------------------------------------------*/
static uint8_t bcd_to_bin(uint8_t bcd) { return ((bcd >> 4) * 10) + (bcd & 0x0F); }

esp_err_t rvt_ds3231_read_time(ds3231_sample_t *out)
{
    if (!out) return ESP_ERR_INVALID_ARG;
    /* Registers 0x00..0x06: sec,min,hour,day,date,month,year (BCD) */
    uint8_t regs[7] = {0};
    esp_err_t err = rvt_i2c_read_reg(RVT_ADDR_DS3231, 0x00, regs, 7);
    if (err != ESP_OK) return err;
    uint8_t sec  = bcd_to_bin(regs[0] & 0x7F);
    uint8_t min  = bcd_to_bin(regs[1] & 0x7F);
    uint8_t hour = bcd_to_bin(regs[2] & 0x3F);
    uint8_t date = bcd_to_bin(regs[4] & 0x3F);
    uint8_t mon  = bcd_to_bin(regs[5] & 0x1F);
    uint8_t year = bcd_to_bin(regs[6]);
    /* Minimal Unix conversion (no leap handling in stub). */
    out->unix_seconds = (((uint32_t)year + 2000 - 1970) * 31536000UL) +
                        ((uint32_t)(mon - 1) * 2592000UL) +
                        ((uint32_t)(date - 1) * 86400UL) +
                        ((uint32_t)hour * 3600UL) +
                        ((uint32_t)min * 60UL) +
                        (uint32_t)sec;
    return ESP_OK;
}

/*--------------------------------------------------------------------------
 * MAX30102 INT GPIO ISR -> vTaskNotifyGiveFromISR (wakes SensorTask).
 *--------------------------------------------------------------------------*/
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
