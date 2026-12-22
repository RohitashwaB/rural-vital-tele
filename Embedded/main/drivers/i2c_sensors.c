#include "drivers/i2c_sensors.h"
#include "sensors/ad8232_ecg.h"
#include "esp_log.h"
#include "esp_err.h"
#include "driver/i2c_master.h"
#include "esp_timer.h"
#include "driver/gpio.h"
#include "esp_rom_sys.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/semphr.h"
#include "lib/core/news2.h"
#include "lib/core/utc_time.h"
#include <string.h>
#include <stdio.h>
#include <stdint.h>
#include <limits.h>

static const char *TAG = "i2c_sensors";

/*--------------------------------------------------------------------------
 * Run-time sensor detection state.
 *--------------------------------------------------------------------------*/
static bool g_sim_enabled __attribute__((unused)) = false;
static uint32_t g_sim_tick = 0;

static bool g_have_ds3231 = false;
static bool g_have_max30102 = false;
static rvt_oximeter_model_t g_oxi_model = RVT_OXI_NONE;
static bool g_have_ds18b20 = false;
static bool g_ad8232_leads_off = true;   /* assume leads-off until proven otherwise */

static bool g_sensor_fault = false;      /* scenario fault -> NO_DATA */
static int8_t  g_sensor_sqi_override = -1;

static SemaphoreHandle_t i2c_mutex = NULL;

/*--------------------------------------------------------------------------
 * DS18B20 driver state for non-blocking conversion and stability locking.
 *--------------------------------------------------------------------------*/
typedef struct {
    bool conversion_started;
    int64_t conversion_start_us;
    int16_t last_temp_x10;
    int stable_count;          /* consecutive samples within ±0.1°C */
    bool locked;               /* true after 10 stable samples */
    int16_t locked_temp_x10;   /* locked temperature value */
    int retry_count;           /* retry counter for failed reads */
} ds18b20_state_t;

static ds18b20_state_t g_ds18b20_state = {0};

/*--------------------------------------------------------------------------
 * Shared I2C0 master bus (I2C_NUM_0, SDA=GPIO21 / SCL=GPIO22).
 * Created once at boot and reused by DS3231 (0x68), optional MAX30102 (0x57),
 * and optional SSD1306/SH1106 OLED (0x3C/0x3D). All transfers lock i2c_mutex.
 *--------------------------------------------------------------------------*/
#if !defined(SIM_SENSORS) || SIM_SENSORS == 0
static i2c_master_bus_handle_t s_i2c0_bus = NULL;
static i2c_master_bus_handle_t s_max_bus = NULL;
static i2c_master_dev_handle_t s_max_dev = NULL;
static bool s_max_owns_bus = false;

i2c_master_bus_handle_t rvt_i2c0_get_bus(void)
{
    return s_i2c0_bus;
}

bool rvt_i2c0_lock(uint32_t timeout_ms)
{
    if (!i2c_mutex) return false;
    return xSemaphoreTake(i2c_mutex, pdMS_TO_TICKS(timeout_ms)) == pdTRUE;
}

void rvt_i2c0_unlock(void)
{
    if (i2c_mutex) {
        xSemaphoreGive(i2c_mutex);
    }
}

static esp_err_t rvt_i2c0_ensure_bus(void)
{
    if (s_i2c0_bus != NULL) return ESP_OK;
    i2c_master_bus_config_t bus_cfg = {
        .i2c_port = I2C_NUM_0,
        .sda_io_num = GPIO_NUM_21,
        .scl_io_num = GPIO_NUM_22,
        .clk_source = I2C_CLK_SRC_DEFAULT,
        .glitch_ignore_cnt = 7,
        .trans_queue_depth = 0,
        .flags.enable_internal_pullup = true,
    };
    esp_err_t err = i2c_new_master_bus(&bus_cfg, &s_i2c0_bus);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "I2C0 bus init failed: %s", esp_err_to_name(err));
        s_i2c0_bus = NULL;
    }
    return err;
}

static esp_err_t rvt_i2c_write_reg(i2c_master_dev_handle_t dev, uint8_t reg, uint8_t val)
{
    uint8_t buf[2] = { reg, val };
    return i2c_master_transmit(dev, buf, sizeof(buf), 50);
}

static esp_err_t rvt_max_read_reg(i2c_master_dev_handle_t dev, uint8_t reg,
                                  uint8_t *data, size_t len)
{
    return i2c_master_transmit_receive(dev, &reg, 1, data, len, 50);
}

static esp_err_t rvt_i2c_read_reg(i2c_master_bus_handle_t bus, uint8_t addr, uint8_t reg,
                                  uint8_t *data, size_t len)
{
    i2c_device_config_t dev_cfg = {
        .dev_addr_length = I2C_ADDR_BIT_LEN_7,
        .device_address = addr,
        .scl_speed_hz = 100000,
    };
    i2c_master_dev_handle_t dev = NULL;
    esp_err_t err = i2c_master_bus_add_device(bus, &dev_cfg, &dev);
    if (err != ESP_OK) return err;
    err = i2c_master_transmit_receive(dev, &reg, 1, data, len, 50);
    i2c_master_bus_rm_device(dev);
    return err;
}

static esp_err_t rvt_max30102_setup_bus(i2c_port_t port, gpio_num_t sda, gpio_num_t scl)
{
    const bool reuse_i2c0 = (port == I2C_NUM_0 && sda == GPIO_NUM_21 && scl == GPIO_NUM_22);
    i2c_master_bus_handle_t bus = NULL;
    bool locked = false;

    if (reuse_i2c0) {
        if (rvt_i2c0_ensure_bus() != ESP_OK) return ESP_FAIL;
        if (!rvt_i2c0_lock(200)) return ESP_ERR_TIMEOUT;
        locked = true;
        bus = s_i2c0_bus;
    } else {
        i2c_master_bus_config_t bus_cfg = {
            .i2c_port = port,
            .sda_io_num = sda,
            .scl_io_num = scl,
            .clk_source = I2C_CLK_SRC_DEFAULT,
            .glitch_ignore_cnt = 7,
            .trans_queue_depth = 0,
            .flags.enable_internal_pullup = true,
        };
        esp_err_t err = i2c_new_master_bus(&bus_cfg, &bus);
        if (err != ESP_OK) return err;
    }

    esp_err_t err = i2c_master_probe(bus, RVT_ADDR_MAX30102, 50);
    if (err != ESP_OK) {
        if (locked) rvt_i2c0_unlock();
        else i2c_del_master_bus(bus);
        return err;
    }

    i2c_device_config_t dev_cfg = {
        .dev_addr_length = I2C_ADDR_BIT_LEN_7,
        .device_address = RVT_ADDR_MAX30102,
        .scl_speed_hz = 100000,
    };
    i2c_master_dev_handle_t dev = NULL;
    err = i2c_master_bus_add_device(bus, &dev_cfg, &dev);
    if (err != ESP_OK) {
        if (locked) rvt_i2c0_unlock();
        else i2c_del_master_bus(bus);
        return err;
    }

    uint8_t part_id = 0;
    err = rvt_max_read_reg(dev, RVT_ADDR_MAX30102_PARTID_REG, &part_id, 1);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "0x57 Part ID read failed on I2C%d: %s", (int)port, esp_err_to_name(err));
        i2c_master_bus_rm_device(dev);
        if (locked) rvt_i2c0_unlock();
        else i2c_del_master_bus(bus);
        return err;
    }

    if (part_id == RVT_MAX30102_PARTID_MAX30100) {
        /* MAX30100 (0x11) has a different register map & 4-byte FIFO; do NOT send MAX30102 init. */
        ESP_LOGW(TAG, "MAX30100 (part_id=0x11) detected at 0x57 on I2C%d; MAX30102 register writes skipped (TODO: MAX30100 adapter after verifying board pull-ups)", (int)port);
        g_oxi_model = RVT_OXI_MAX30100;
        i2c_master_bus_rm_device(dev);
        if (locked) rvt_i2c0_unlock();
        else i2c_del_master_bus(bus);
        return ESP_ERR_NOT_SUPPORTED;
    }

    if (part_id != RVT_MAX30102_PARTID_EXPECTED) {
        ESP_LOGW(TAG, "Unknown device at 0x57 on I2C%d (part_id=0x%02X); skipping oximeter init", (int)port, part_id);
        g_oxi_model = RVT_OXI_UNKNOWN;
        i2c_master_bus_rm_device(dev);
        if (locked) rvt_i2c0_unlock();
        else i2c_del_master_bus(bus);
        return ESP_ERR_NOT_FOUND;
    }

    /* Reset and configure MAX30102 for SpO2 (Red + IR LEDs active at 50 Hz, 18-bit) */
    rvt_i2c_write_reg(dev, 0x09, 0x40); /* MODE_CONFIG: RESET */
    vTaskDelay(pdMS_TO_TICKS(10));
    rvt_i2c_write_reg(dev, 0x04, 0x00); /* FIFO_WR_PTR */
    rvt_i2c_write_reg(dev, 0x05, 0x00); /* OVF_COUNTER */
    rvt_i2c_write_reg(dev, 0x06, 0x00); /* FIFO_RD_PTR */
    rvt_i2c_write_reg(dev, 0x08, 0x2F); /* FIFO_CONFIG: avg=2, rollover=1 */
    rvt_i2c_write_reg(dev, 0x09, 0x03); /* MODE_CONFIG: SpO2 mode (Red + IR) */
    rvt_i2c_write_reg(dev, 0x0A, 0x23); /* SPO2_CONFIG: 4096nA, 50Hz, 411us (18-bit) */
    rvt_i2c_write_reg(dev, 0x0C, 0x24); /* LED1_PA (Red ~7mA) */
    rvt_i2c_write_reg(dev, 0x0D, 0x24); /* LED2_PA (IR  ~7mA) */

    if (locked) rvt_i2c0_unlock();

    s_max_bus = bus;
    s_max_dev = dev;
    s_max_owns_bus = !reuse_i2c0;
    g_oxi_model = RVT_OXI_MAX30102;
    ESP_LOGI(TAG, "MAX30102 initialized on I2C%d (SDA=%d SCL=%d) part_id=0x%02X",
             (int)port, (int)sda, (int)scl, part_id);
    return ESP_OK;
}
#else
#ifndef RVT_NATIVE_HOST
i2c_master_bus_handle_t rvt_i2c0_get_bus(void) { return NULL; }
#endif
bool rvt_i2c0_lock(uint32_t timeout_ms) { (void)timeout_ms; return true; }
void rvt_i2c0_unlock(void) {}
#endif

/*--------------------------------------------------------------------------
 * DS18B20 CRC8 (Dallas/Maxim 1-Wire polynomial x^8 + x^5 + x^4 + 1 = 0x31).
 *--------------------------------------------------------------------------*/
static uint8_t rvt_ds18b20_crc8(const uint8_t *data, size_t len)
{
    uint8_t crc = 0;
    for (size_t i = 0; i < len; i++) {
        crc ^= data[i];
        for (int j = 0; j < 8; j++) {
            if (crc & 0x01) {
                crc = (crc >> 1) ^ 0x8C;
            } else {
                crc >>= 1;
            }
        }
    }
    return crc;
}

/*--------------------------------------------------------------------------
 * 1-Wire open-drain setup (ESP-IDF GPIO_MODE_INPUT_OUTPUT_OD + internal pull-up).
 *--------------------------------------------------------------------------*/
static void rvt_onewire_init_pin(gpio_num_t pin)
{
#ifndef RVT_NATIVE_HOST
    gpio_reset_pin(pin);
    gpio_set_direction(pin, GPIO_MODE_INPUT_OUTPUT_OD);
    gpio_set_pull_mode(pin, GPIO_PULLUP_ONLY);
    gpio_set_level(pin, 1);
#else
    (void)pin;
#endif
}

/*--------------------------------------------------------------------------
 * 1-Wire bit-bang primitives (short edge-only critical sections so the
 * 250 Hz ECG timer and BLE stack are never stalled).
 *--------------------------------------------------------------------------*/
static void rvt_onewire_write_bit(gpio_num_t pin, uint8_t bit)
{
    portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
    taskENTER_CRITICAL(&mux);
    gpio_set_level(pin, 0);
    esp_rom_delay_us(bit ? 4 : 62);
    gpio_set_level(pin, 1);
    taskEXIT_CRITICAL(&mux);
    esp_rom_delay_us(bit ? 62 : 8);
}

static uint8_t rvt_onewire_read_bit(gpio_num_t pin)
{
    uint8_t bit = 0;
    portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
    taskENTER_CRITICAL(&mux);
    gpio_set_level(pin, 0);
    esp_rom_delay_us(2);
    gpio_set_level(pin, 1);
    esp_rom_delay_us(8);
    bit = (uint8_t)gpio_get_level(pin);
    taskEXIT_CRITICAL(&mux);
    esp_rom_delay_us(55);
    return bit;
}

static void rvt_onewire_write_byte(gpio_num_t pin, uint8_t v)
{
    for (int i = 0; i < 8; i++) {
        rvt_onewire_write_bit(pin, v & 1);
        v >>= 1;
    }
}

static uint8_t rvt_onewire_read_byte(gpio_num_t pin)
{
    uint8_t v = 0;
    for (int i = 0; i < 8; i++) {
        if (rvt_onewire_read_bit(pin)) {
            v |= (1 << i);
        }
    }
    return v;
}

/*--------------------------------------------------------------------------
 * DS18B20 reset + presence detect. Returns true if device present.
 * Only guards the release + 70 us sample window — never the 480/410 us waits.
 *--------------------------------------------------------------------------*/
static bool rvt_ds18b20_reset(gpio_num_t pin)
{
    gpio_set_level(pin, 0);
    esp_rom_delay_us(500);
    portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
    taskENTER_CRITICAL(&mux);
    gpio_set_level(pin, 1);
    esp_rom_delay_us(70);
    bool present = (gpio_get_level(pin) == 0);
    taskEXIT_CRITICAL(&mux);
    esp_rom_delay_us(420);
    return present;
}

/*--------------------------------------------------------------------------
 * 1-Wire DS18B20 presence pulse on GPIO4.
 *--------------------------------------------------------------------------*/
static bool rvt_ds18b20_probe(void)
{
    rvt_onewire_init_pin(RVT_PIN_1WIRE);
    return rvt_ds18b20_reset(RVT_PIN_1WIRE);
}

/*--------------------------------------------------------------------------
 * Start temperature conversion (non-blocking). Returns true on success.
 *--------------------------------------------------------------------------*/
static bool rvt_ds18b20_start_conversion(void)
{
    gpio_num_t pin = RVT_PIN_1WIRE;

    if (!rvt_ds18b20_reset(pin)) {
        return false;
    }

    rvt_onewire_write_byte(pin, 0xCC); /* SKIP ROM */
    rvt_onewire_write_byte(pin, 0x44); /* CONVERT T */

    /* Release bus high for conversion */
    gpio_set_level(pin, 1);

    g_ds18b20_state.conversion_started = true;
    g_ds18b20_state.conversion_start_us = esp_timer_get_time();
    return true;
}

/*--------------------------------------------------------------------------
 * Read scratchpad (9 bytes) after conversion complete. Returns true on success.
 *--------------------------------------------------------------------------*/
static bool rvt_ds18b20_read_scratchpad(uint8_t *scratch)
{
    gpio_num_t pin = RVT_PIN_1WIRE;

    if (!rvt_ds18b20_reset(pin)) {
        return false;
    }

    rvt_onewire_write_byte(pin, 0xCC); /* SKIP ROM */
    rvt_onewire_write_byte(pin, 0xBE); /* READ SCRATCHPAD */

    bool all_zero = true;
    for (int i = 0; i < 9; i++) {
        scratch[i] = rvt_onewire_read_byte(pin);
        if (scratch[i] != 0x00) all_zero = false;
    }

    /* Release bus */
    gpio_set_level(pin, 1);

    /* Reject all-zero frame (grounded bus passes CRC8 == 0x00) */
    if (all_zero) {
        ESP_LOGW(TAG, "DS18B20 all-zero scratchpad rejected");
        return false;
    }

    /* Verify CRC8 */
    uint8_t crc = rvt_ds18b20_crc8(scratch, 8);
    if (crc != scratch[8]) {
        ESP_LOGW(TAG, "DS18B20 CRC mismatch: calc=0x%02X recv=0x%02X", crc, scratch[8]);
        return false;
    }

    return true;
}

/*--------------------------------------------------------------------------
 * DS18B20 temperature read (degC * 10), non-blocking with stability locking.
 * Call at 1 Hz from SensorTask.
 * Returns INT16_MIN on failure or conversion not ready.
 *--------------------------------------------------------------------------*/
int16_t rvt_ds18b20_read_temp_x10(void)
{
    uint8_t scratch[9] = {0};
    int64_t now_us = esp_timer_get_time();

    /* If not locked, we need to manage conversion cycle */
    if (!g_ds18b20_state.locked) {
        if (!g_ds18b20_state.conversion_started) {
            /* Start new conversion */
            if (!rvt_ds18b20_start_conversion()) {
                g_ds18b20_state.retry_count++;
                if (g_ds18b20_state.retry_count >= 3) {
                    g_ds18b20_state.retry_count = 0;
                    return INT16_MIN;
                }
                return INT16_MIN; /* will retry next cycle */
            }
            g_ds18b20_state.retry_count = 0;
            return INT16_MIN; /* conversion in progress */
        }

        /* Check if 750 ms conversion time elapsed (12-bit resolution) */
        if ((now_us - g_ds18b20_state.conversion_start_us) < 750000) {
            return INT16_MIN; /* conversion not ready */
        }

        /* Conversion done, read scratchpad */
        if (!rvt_ds18b20_read_scratchpad(scratch)) {
            g_ds18b20_state.conversion_started = false;
            g_ds18b20_state.retry_count++;
            if (g_ds18b20_state.retry_count >= 3) {
                g_ds18b20_state.retry_count = 0;
                return INT16_MIN;
            }
            return INT16_MIN; /* will retry next cycle */
        }

        g_ds18b20_state.conversion_started = false;
        g_ds18b20_state.retry_count = 0;

        /* Parse temperature: 12-bit signed, 0.0625°C per LSB */
        int16_t raw = (int16_t)((scratch[1] << 8) | scratch[0]);

        /* Reject power-on reset value 0x0550 (85.0°C) */
        if (raw == 0x0550) {
            ESP_LOGW(TAG, "DS18B20 power-on reset value (85.0°C) rejected");
            return INT16_MIN;
        }

        /* Convert to degC * 10: raw * 0.0625 * 10 = raw * 0.625 = raw * 625 / 1000 */
        int16_t temp_x10 = (int16_t)((int32_t)raw * 625 / 1000);

        /* Plausibility gate: 30.0 - 43.0 °C (300 - 430) */
        if (temp_x10 < 300 || temp_x10 > 430) {
            ESP_LOGW(TAG, "DS18B20 implausible temp: %d.%d°C", temp_x10 / 10, abs(temp_x10 % 10));
            return INT16_MIN;
        }

        /* Stability locking: check if within ±0.1°C of last reading */
        if (g_ds18b20_state.last_temp_x10 != 0) {
            int16_t diff = temp_x10 - g_ds18b20_state.last_temp_x10;
            if (diff < 0) diff = -diff;
            if (diff <= 1) { /* within ±0.1°C */
                g_ds18b20_state.stable_count++;
                if (g_ds18b20_state.stable_count >= 10) {
                    g_ds18b20_state.locked = true;
                    g_ds18b20_state.locked_temp_x10 = temp_x10;
                    ESP_LOGI(TAG, "DS18B20 temperature locked at %d.%d°C", temp_x10 / 10, abs(temp_x10 % 10));
                }
            } else {
                g_ds18b20_state.stable_count = 0;
            }
        }

        g_ds18b20_state.last_temp_x10 = temp_x10;
        return temp_x10;
    }

    /* Locked state: return locked value, but re-verify periodically */
    if (!g_ds18b20_state.conversion_started) {
        if (!rvt_ds18b20_start_conversion()) {
            return g_ds18b20_state.locked_temp_x10; /* return locked value on transient failure */
        }
        return g_ds18b20_state.locked_temp_x10;
    }

    /* Check if conversion ready for periodic verification */
    if ((now_us - g_ds18b20_state.conversion_start_us) >= 750000) {
        if (rvt_ds18b20_read_scratchpad(scratch)) {
            int16_t raw = (int16_t)((scratch[1] << 8) | scratch[0]);
            if (raw != 0x0550) {
                int16_t temp_x10 = (int16_t)((int32_t)raw * 625 / 1000);
                if (temp_x10 >= 300 && temp_x10 <= 430) {
                    int16_t diff = temp_x10 - g_ds18b20_state.locked_temp_x10;
                    if (diff < 0) diff = -diff;
                    if (diff > 5) { /* drift > 0.5°C, unlock and re-lock */
                        ESP_LOGW(TAG, "DS18B20 drift detected (%d.%d°C vs locked %d.%d°C), unlocking",
                                 temp_x10 / 10, abs(temp_x10 % 10),
                                 g_ds18b20_state.locked_temp_x10 / 10, abs(g_ds18b20_state.locked_temp_x10 % 10));
                        g_ds18b20_state.locked = false;
                        g_ds18b20_state.stable_count = 0;
                        g_ds18b20_state.last_temp_x10 = temp_x10;
                        g_ds18b20_state.conversion_started = false;
                        return temp_x10;
                    }
                    /* Still stable, update locked value */
                    g_ds18b20_state.locked_temp_x10 = temp_x10;
                }
            }
        }
        g_ds18b20_state.conversion_started = false;
    }

    return g_ds18b20_state.locked_temp_x10;
}

/*--------------------------------------------------------------------------
 * Reset DS18B20 locked state (call on sensor re-probe).
 *--------------------------------------------------------------------------*/
void rvt_ds18b20_reset_state(void)
{
    memset(&g_ds18b20_state, 0, sizeof(g_ds18b20_state));
}

/*--------------------------------------------------------------------------
 * AD8232 boot leads-off check (LO+ GPIO33, LO- GPIO32).
 * ADC_UNIT_1 is owned exclusively by rvt_ecg_init().
 *--------------------------------------------------------------------------*/
static void rvt_ad8232_check(void)
{
    gpio_set_direction(RVT_PIN_AD8232_LO_PLUS,  GPIO_MODE_INPUT);
    gpio_set_direction(RVT_PIN_AD8232_LO_MINUS, GPIO_MODE_INPUT);
    bool lo_plus  = gpio_get_level(RVT_PIN_AD8232_LO_PLUS)  == 1;
    bool lo_minus = gpio_get_level(RVT_PIN_AD8232_LO_MINUS) == 1;
    g_ad8232_leads_off = lo_plus || lo_minus;

    ESP_LOGI(TAG, "AD8232 LO+(GPIO%d)=%d LO-(GPIO%d)=%d leads_off=%d (ADC1 owned by ecg driver)",
             (int)RVT_PIN_AD8232_LO_PLUS, lo_plus,
             (int)RVT_PIN_AD8232_LO_MINUS, lo_minus,
             g_ad8232_leads_off);
}

/*--------------------------------------------------------------------------
 * Bus init + per-sensor probe. Logs detected vs fallback per sensor.
 *--------------------------------------------------------------------------*/
esp_err_t rvt_i2c_sensors_init(void)
{
#ifdef SIM_SENSORS
#if SIM_SENSORS == 1
    g_sim_enabled = true;
    ESP_LOGI(TAG, "SIM_SENSORS=1: all vital simulation enabled");
    rvt_ad8232_check();
    return ESP_OK;
#endif
#endif

    if (!i2c_mutex) {
        i2c_mutex = xSemaphoreCreateMutex();
    }

    /* Initialize shared I2C0 master bus once and probe DS3231 (0x68). */
    g_have_ds3231 = false;
    if (rvt_i2c0_ensure_bus() == ESP_OK && rvt_i2c0_lock(100)) {
        esp_err_t err = i2c_master_probe(s_i2c0_bus, RVT_ADDR_DS3231, 50);
        g_have_ds3231 = (err == ESP_OK);
        if (g_have_ds3231) {
            ESP_LOGI(TAG, "I2C bus 0 addr 0x%02X: DEVICE DETECTED", RVT_ADDR_DS3231);
        } else {
            ESP_LOGW(TAG, "I2C bus 0 addr 0x%02X: not detected (%s)",
                     RVT_ADDR_DS3231, esp_err_to_name(err));
        }
        rvt_i2c0_unlock();
    }

    /* Reset oximeter model before re-probing (0x57) */
    g_oxi_model = RVT_OXI_NONE;
    if (rvt_max30102_setup_bus(I2C_NUM_1, GPIO_NUM_25, GPIO_NUM_26) == ESP_OK ||
        rvt_max30102_setup_bus(I2C_NUM_1, GPIO_NUM_26, GPIO_NUM_25) == ESP_OK ||
        rvt_max30102_setup_bus(I2C_NUM_0, GPIO_NUM_21, GPIO_NUM_22) == ESP_OK) {
        g_have_max30102 = true;
    } else {
        g_have_max30102 = false;
        ESP_LOGW(TAG, "Oximeter (0x57) offline or unsupported (model=%s); continuing 3-sensor baseline",
                 rvt_sensor_oximeter_model_name());
    }

    g_have_ds18b20 = rvt_ds18b20_probe();
    if (g_have_ds18b20) {
        rvt_ds18b20_reset_state();
    }
    ESP_LOGI(TAG, "1-Wire GPIO4 DS18B20: %s", g_have_ds18b20 ? "DETECTED" : "not detected (SIM fallback)");

    rvt_ad8232_check();

    ESP_LOGI(TAG, "Sensor probe complete: rtc=%s max30102=%s ds18b20=%s ad8232_leads_off=%d",
             g_have_ds3231 ? "REAL" : "SIM",
             g_have_max30102 ? "REAL" : "SIM",
             g_have_ds18b20 ? "REAL" : "SIM",
             g_ad8232_leads_off);
    return ESP_OK;
}

bool rvt_sensor_detected_rtc(void)   { return g_have_ds3231; }
bool rvt_sensor_detected_hr_spo2(void){ return g_have_max30102; }
rvt_oximeter_model_t rvt_sensor_oximeter_model(void) { return g_oxi_model; }
const char *rvt_sensor_oximeter_model_name(void)
{
    switch (g_oxi_model) {
    case RVT_OXI_MAX30102: return "MAX30102";
    case RVT_OXI_MAX30100: return "MAX30100";
    case RVT_OXI_UNKNOWN:  return "UNKNOWN";
    default:               return "NONE";
    }
}
bool rvt_sensor_detected_temp(void)  { return g_have_ds18b20; }
bool rvt_sensor_ad8232_leads_off(void){ return rvt_ecg_leads_off(); }
bool rvt_sensor_no_data(void)        { return g_sensor_fault; }
void rvt_sensor_set_fault(bool fault){ g_sensor_fault = fault; }
void rvt_sensor_set_sqi(int8_t sqi)  { g_sensor_sqi_override = sqi; }

/*--------------------------------------------------------------------------
 * SIM vital simulation (SIM_SENSORS=1).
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

static int g_sim_forced;

esp_err_t rvt_sim_read_vitals(VitalsFrame_t *vitals)
{
    if (!vitals) return ESP_ERR_INVALID_ARG;

    int32_t state = (int32_t)g_sim_tick++;
    int scenario = g_sim_forced >= 0 ? g_sim_forced : (int)((g_sim_tick / 30) % 3);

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
    vitals->signal_quality  = g_sensor_fault ? 0 : 85;
    vitals->rr_bpm          = rr;
    vitals->supplemental_o2 = supplemental_o2;
    vitals->acvpu           = acvpu;
    vitals->bp_source       = RVT_BP_SOURCE_BLE_GATT;

    rvt_news2_result_t news2 = rvt_news2_score(
        rr, (int8_t)(spo2_x10 / 10), sbp, temp_x10, acvpu,
        supplemental_o2, (int16_t)(hr_x10 / 10));
    vitals->news2_total   = news2.total_score;
    vitals->triage_tier   = (int8_t)news2.tier;
    vitals->triggered_mask = news2.triggered_param_mask;

    ESP_LOGD(TAG, "SIM vitals: scenario=%d SBP=%d DBP=%d SpO2=%d Temp=%d HR=%d RR=%d NEWS2=%d/%d sq=%d",
             scenario, sbp, dbp, spo2_x10/10, temp_x10/10, hr_x10/10, rr,
             news2.total_score, news2.tier, vitals->signal_quality);
    return ESP_OK;
}

esp_err_t rvt_sim_read_glucose(int16_t *glucose_mg_dl)
{
    if (!glucose_mg_dl) return ESP_ERR_INVALID_ARG;
    int32_t state = (int32_t)g_sim_tick;
    *glucose_mg_dl = (int16_t)(80 + sim_lcg(&state) % 60);
    return ESP_OK;
}

esp_err_t rvt_sim_read_ecg(int8_t *hr_bpm, bool *leads_off, bool *irregular_rhythm,
                           uint8_t *waveform_sha256_8)
{
    if (!hr_bpm || !leads_off || !irregular_rhythm || !waveform_sha256_8) return ESP_ERR_INVALID_ARG;
    int32_t state = (int32_t)g_sim_tick;
    *hr_bpm = (int8_t)(60 + sim_lcg(&state) % 60);
    *leads_off = g_ad8232_leads_off;
    *irregular_rhythm = (sim_lcg(&state) % 20) == 0;
    uint8_t hash[32] = {0};
    for (int i = 0; i < 32; i++) hash[i] = (uint8_t)(sim_lcg(&state) & 0xFF);
    memcpy(waveform_sha256_8, hash, 8);
    return ESP_OK;
}

esp_err_t rvt_sim_read_pulse(int8_t *hr_bpm, bool *available)
{
    if (!hr_bpm || !available) return ESP_ERR_INVALID_ARG;
    *available = true;
    int32_t state = (int32_t)g_sim_tick;
    *hr_bpm = (int8_t)(60 + sim_lcg(&state) % 60);
    return ESP_OK;
}

#if defined(SIM_SENSORS) && SIM_SENSORS == 1
static int g_sim_forced = -1;
void rvt_sim_force_scenario(int scenario) { g_sim_forced = scenario; }
#endif

/*--------------------------------------------------------------------------
 * Real I2C helpers (non-SIM only).
 *--------------------------------------------------------------------------*/
#if !defined(SIM_SENSORS) || SIM_SENSORS == 0

static float   s_dc_ir = 0.0f;
static float   s_dc_red = 0.0f;
static float   s_prev_ac_ir = 0.0f;
static float   s_ac_ir_max = 0.0f;
static float   s_ac_ir_min = 0.0f;
static float   s_ac_red_max = 0.0f;
static float   s_ac_red_min = 0.0f;
static int64_t s_last_beat_us = 0;
static int16_t s_hr_bpm_x10 = 0;
static int16_t s_spo2_pct_x10 = 0;
static uint32_t s_sample_idx = 0;
static uint32_t s_last_ir_raw = 0;
static uint32_t s_last_red_raw = 0;

static void rvt_max30102_process_fifo_sample(uint32_t red_raw, uint32_t ir_raw)
{
    s_last_red_raw = red_raw;
    s_last_ir_raw = ir_raw;
    s_sample_idx++;

    if (ir_raw < 20000U) {
        s_dc_ir = 0.0f;
        s_dc_red = 0.0f;
        s_prev_ac_ir = 0.0f;
        s_ac_ir_max = s_ac_ir_min = 0.0f;
        s_ac_red_max = s_ac_red_min = 0.0f;
        s_last_beat_us = 0;
        s_hr_bpm_x10 = 0;
        s_spo2_pct_x10 = 0;
        return;
    }

    if (s_dc_ir <= 1.0f) {
        s_dc_ir = (float)ir_raw;
        s_dc_red = (float)red_raw;
    } else {
        s_dc_ir = 0.92f * s_dc_ir + 0.08f * (float)ir_raw;
        s_dc_red = 0.92f * s_dc_red + 0.08f * (float)red_raw;
    }

    float ac_ir = (float)ir_raw - s_dc_ir;
    float ac_red = (float)red_raw - s_dc_red;

    if (ac_ir > s_ac_ir_max) s_ac_ir_max = ac_ir;
    if (ac_ir < s_ac_ir_min) s_ac_ir_min = ac_ir;
    if (ac_red > s_ac_red_max) s_ac_red_max = ac_red;
    if (ac_red < s_ac_red_min) s_ac_red_min = ac_red;

    /* Detect rising zero-crossing of AC pulse wave (~25 Hz effective sample rate) */
    int64_t now_us = (int64_t)s_sample_idx * 40000LL;
    float pp_ir = s_ac_ir_max - s_ac_ir_min;
    if (s_prev_ac_ir <= 0.0f && ac_ir > 0.0f && pp_ir > 60.0f) {
        if (s_last_beat_us > 0) {
            int64_t dt_us = now_us - s_last_beat_us;
            if (dt_us >= 300000LL && dt_us <= 1500000LL) {
                int16_t inst_hr_x10 = (int16_t)(600000000LL / dt_us);
                s_hr_bpm_x10 = (s_hr_bpm_x10 == 0)
                    ? inst_hr_x10
                    : (int16_t)((s_hr_bpm_x10 * 3 + inst_hr_x10) / 4);

                float pp_red = s_ac_red_max - s_ac_red_min;
                if (pp_red > 10.0f && s_dc_red > 1000.0f && s_dc_ir > 1000.0f) {
                    float r = (pp_red / s_dc_red) / (pp_ir / s_dc_ir);
                    float spo2 = 110.0f - 25.0f * r;
                    if (spo2 > 99.5f) spo2 = 99.5f;
                    if (spo2 < 85.0f) spo2 = 85.0f;
                    int16_t inst_spo2_x10 = (int16_t)(spo2 * 10.0f);
                    s_spo2_pct_x10 = (s_spo2_pct_x10 == 0)
                        ? inst_spo2_x10
                        : (int16_t)((s_spo2_pct_x10 * 3 + inst_spo2_x10) / 4);
                }
            }
        }
        s_last_beat_us = now_us;
        s_ac_ir_max *= 0.5f;
        s_ac_ir_min *= 0.5f;
        s_ac_red_max *= 0.5f;
        s_ac_red_min *= 0.5f;
    }
    s_prev_ac_ir = ac_ir;
}

esp_err_t rvt_max30102_get_vitals(int16_t *hr_bpm_x10, int16_t *spo2_pct_x10,
                                  uint8_t *sqi, bool *finger_present)
{
    if (!g_have_max30102 || !s_max_dev) return ESP_ERR_NOT_FOUND;

    if (!rvt_i2c0_lock(50)) return ESP_ERR_TIMEOUT;
    if (!g_have_max30102 || !s_max_dev) {
        rvt_i2c0_unlock();
        return ESP_ERR_NOT_FOUND;
    }

    uint8_t ptrs[3] = {0};
    esp_err_t err = rvt_max_read_reg(s_max_dev, 0x04, ptrs, 3);
    if (err != ESP_OK) {
        rvt_i2c0_unlock();
        return err;
    }

    uint8_t wr_ptr = ptrs[0] & 0x1F;
    uint8_t rd_ptr = ptrs[2] & 0x1F;
    uint8_t count = (uint8_t)((wr_ptr - rd_ptr) & 0x1F);
    if (count == 0) count = 1;

    uint8_t fifo[32 * 6] = {0};
    err = rvt_max_read_reg(s_max_dev, 0x07, fifo, (size_t)count * 6U);
    rvt_i2c0_unlock();
    if (err != ESP_OK) return err;

    for (uint8_t i = 0; i < count; i++) {
        const uint8_t *p = &fifo[i * 6U];
        uint32_t red_raw = (((uint32_t)p[0] << 16) | ((uint32_t)p[1] << 8) | p[2]) & 0x3FFFFU;
        uint32_t ir_raw  = (((uint32_t)p[3] << 16) | ((uint32_t)p[4] << 8) | p[5]) & 0x3FFFFU;
        rvt_max30102_process_fifo_sample(red_raw, ir_raw);
    }

    bool finger = (s_last_ir_raw >= 20000U);
    if (finger_present) *finger_present = finger;
    if (hr_bpm_x10) *hr_bpm_x10 = s_hr_bpm_x10;
    if (spo2_pct_x10) *spo2_pct_x10 = s_spo2_pct_x10;
    if (sqi) {
        if (!finger) *sqi = 20;
        else if (s_hr_bpm_x10 > 0) *sqi = 90;
        else *sqi = 60;
    }
    return ESP_OK;
}

esp_err_t rvt_max30102_read_sample(max30102_sample_t *out)
{
    if (!out) return ESP_ERR_INVALID_ARG;
    uint8_t sqi = 0;
    bool finger = false;
    esp_err_t err = rvt_max30102_get_vitals(NULL, NULL, &sqi, &finger);
    if (err != ESP_OK) return err;
    out->red = (int16_t)(s_last_red_raw >> 3);
    out->ir  = (int16_t)(s_last_ir_raw >> 3);
    out->sqi = sqi;
    out->finger_present = finger;
    return ESP_OK;
}

static uint8_t bcd_to_bin(uint8_t bcd);

esp_err_t rvt_ds3231_read_time(ds3231_sample_t *out)
{
    if (!out) return ESP_ERR_INVALID_ARG;
    if (!g_have_ds3231 || !s_i2c0_bus) return ESP_ERR_NOT_FOUND;
    if (!rvt_i2c0_lock(100)) return ESP_ERR_TIMEOUT;
    uint8_t regs[7] = {0};
    esp_err_t err = rvt_i2c_read_reg(s_i2c0_bus, RVT_ADDR_DS3231, 0x00, regs, 7);
    rvt_i2c0_unlock();
    if (err != ESP_OK) return err;
    uint8_t sec  = bcd_to_bin(regs[0] & 0x7F);
    uint8_t min  = bcd_to_bin(regs[1] & 0x7F);
    uint8_t hour;
    if (regs[2] & 0x40) {
        /* 12-hour mode: bit 5 is PM flag, bits 4..0 are BCD hour 1..12 */
        hour = bcd_to_bin(regs[2] & 0x1F);
        if (hour == 12) hour = 0;
        if (regs[2] & 0x20) hour = (uint8_t)(hour + 12);
    } else {
        /* 24-hour mode: bits 5..0 are BCD hour 0..23 */
        hour = bcd_to_bin(regs[2] & 0x3F);
    }
    uint8_t date = bcd_to_bin(regs[4] & 0x3F);
    uint8_t mon  = bcd_to_bin(regs[5] & 0x1F);
    uint8_t year = bcd_to_bin(regs[6]);
    uint16_t full_year = (regs[5] & 0x80) ? (uint16_t)(2100 + year) : (uint16_t)(2000 + year);
    if (mon < 1 || mon > 12 || date < 1 || date > 31 || hour > 23 || min > 59 || sec > 59) {
        return ESP_ERR_INVALID_RESPONSE;
    }
    out->unix_seconds = rvt_civil_to_unix_utc(full_year, mon, date, hour, min, sec);
    return ESP_OK;
}

static uint8_t bcd_to_bin(uint8_t bcd) { return ((bcd >> 4) * 10) + (bcd & 0x0F); }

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
    if (s_max_dev) { i2c_master_bus_rm_device(s_max_dev); s_max_dev = NULL; }
    if (s_max_bus && s_max_owns_bus) { i2c_del_master_bus(s_max_bus); }
    s_max_bus = NULL;
    s_max_owns_bus = false;
    if (s_i2c0_bus) { i2c_del_master_bus(s_i2c0_bus); s_i2c0_bus = NULL; }
    if (i2c_mutex) { vSemaphoreDelete(i2c_mutex); i2c_mutex = NULL; }
    return ESP_OK;
}

#endif /* SIM_SENSORS */

#if defined(SIM_SENSORS) && SIM_SENSORS == 1
esp_err_t rvt_ds3231_read_time(ds3231_sample_t *out)
{
    (void)out;
    return ESP_ERR_NOT_FOUND;
}
#endif

#if !defined(SIM_SENSORS) || SIM_SENSORS == 0
static void rvt_scan_one_pair(i2c_port_t port, gpio_num_t sda, gpio_num_t scl,
                              void (*print_fn)(const char *))
{
    char buf[160];
    gpio_reset_pin(sda);
    gpio_reset_pin(scl);
    gpio_set_direction(sda, GPIO_MODE_INPUT);
    gpio_set_pull_mode(sda, GPIO_PULLUP_ONLY);
    gpio_set_direction(scl, GPIO_MODE_INPUT);
    gpio_set_pull_mode(scl, GPIO_PULLUP_ONLY);
    esp_rom_delay_us(50);
    int sda_lvl = gpio_get_level(sda);
    int scl_lvl = gpio_get_level(scl);

    snprintf(buf, sizeof(buf), "Bus I2C%d (SDA=GPIO%d, SCL=GPIO%d): idle SDA=%d SCL=%d",
             (int)port, (int)sda, (int)scl, sda_lvl, scl_lvl);
    print_fn(buf);

    if (sda_lvl == 0 || scl_lvl == 0) {
        print_fn("  -> Line held LOW (check power/GND or short circuit)");
        return;
    }

    i2c_master_bus_config_t bus_cfg = {
        .i2c_port = port,
        .sda_io_num = sda,
        .scl_io_num = scl,
        .clk_source = I2C_CLK_SRC_DEFAULT,
        .glitch_ignore_cnt = 7,
        .trans_queue_depth = 0,
        .flags.enable_internal_pullup = true,
    };
    i2c_master_bus_handle_t bus = NULL;
    esp_err_t err = i2c_new_master_bus(&bus_cfg, &bus);
    if (err != ESP_OK) {
        snprintf(buf, sizeof(buf), "  -> bus init failed: %s", esp_err_to_name(err));
        print_fn(buf);
        return;
    }

    esp_err_t p57 = i2c_master_probe(bus, RVT_ADDR_MAX30102, 50);
    snprintf(buf, sizeof(buf), "  -> probe 0x57 (MAX30102): %s", esp_err_to_name(p57));
    print_fn(buf);

    for (uint8_t addr = 0x08; addr <= 0x77; addr++) {
        if (i2c_master_probe(bus, addr, 20) == ESP_OK) {
            snprintf(buf, sizeof(buf), "  -> ACK at 0x%02X", addr);
            print_fn(buf);
        }
    }
    i2c_del_master_bus(bus);
}
static void rvt_scan_existing_bus(i2c_master_bus_handle_t bus, const char *label,
                                  void (*print_fn)(const char *))
{
    char buf[160];
    if (!bus) {
        snprintf(buf, sizeof(buf), "%s: bus not initialized", label);
        print_fn(buf);
        return;
    }
    if (!rvt_i2c0_lock(500)) {
        snprintf(buf, sizeof(buf), "%s: lock timeout", label);
        print_fn(buf);
        return;
    }
    snprintf(buf, sizeof(buf), "%s (reusing live bus handle):", label);
    print_fn(buf);
    esp_err_t p57 = i2c_master_probe(bus, RVT_ADDR_MAX30102, 50);
    snprintf(buf, sizeof(buf), "  -> probe 0x57 (MAX30102): %s", esp_err_to_name(p57));
    print_fn(buf);
    for (uint8_t addr = 0x08; addr <= 0x77; addr++) {
        if (i2c_master_probe(bus, addr, 20) == ESP_OK) {
            snprintf(buf, sizeof(buf), "  -> ACK at 0x%02X", addr);
            print_fn(buf);
        }
    }
    rvt_i2c0_unlock();
}
#endif

void rvt_i2c_scan_cli(void (*print_fn)(const char *s))
{
    if (!print_fn) return;
#if !defined(SIM_SENSORS) || SIM_SENSORS == 0
    if (!rvt_i2c0_lock(200)) {
        print_fn("I2C scan skipped: bus lock timeout.");
        return;
    }
    if (s_max_dev) { i2c_master_bus_rm_device(s_max_dev); s_max_dev = NULL; }
    if (s_max_bus && s_max_owns_bus) { i2c_del_master_bus(s_max_bus); }
    s_max_bus = NULL;
    s_max_owns_bus = false;
    g_have_max30102 = false;
    rvt_i2c0_unlock();

    rvt_scan_one_pair(I2C_NUM_1, GPIO_NUM_25, GPIO_NUM_26, print_fn);
    rvt_scan_one_pair(I2C_NUM_1, GPIO_NUM_26, GPIO_NUM_25, print_fn);
    if (s_i2c0_bus != NULL) {
        rvt_scan_existing_bus(s_i2c0_bus, "Bus I2C0 (SDA=GPIO21, SCL=GPIO22)", print_fn);
    } else {
        rvt_scan_one_pair(I2C_NUM_0, GPIO_NUM_21, GPIO_NUM_22, print_fn);
    }

    if (rvt_max30102_setup_bus(I2C_NUM_1, GPIO_NUM_25, GPIO_NUM_26) == ESP_OK ||
        rvt_max30102_setup_bus(I2C_NUM_1, GPIO_NUM_26, GPIO_NUM_25) == ESP_OK ||
        rvt_max30102_setup_bus(I2C_NUM_0, GPIO_NUM_21, GPIO_NUM_22) == ESP_OK) {
        g_have_max30102 = true;
        print_fn("MAX30102 initialized -> status is now REAL!");
    } else {
        print_fn("MAX30102 not found on any tested pin pair (still SIM).");
    }
#else
    print_fn("SIM_SENSORS=1 build; I2C scan skipped.");
#endif
}
