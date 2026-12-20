#ifndef RVT_PINS_H
#define RVT_PINS_H

/*--------------------------------------------------------------------------
 * rvt_pins.h — GPIO / I2C / SPI / ADC pin definitions.
 * Default: TWO I2C buses (fixes MAX30102 0x57 vs DS3231 AT24C32 0x57 collision).
 * Revert to shared bus by setting I2C_SHARED_BUS=1 in config.h.
 *--------------------------------------------------------------------------*/

#include "config.h"

/* ---- I2C Bus A (Wire): DS3231 RTC (0x68) ---- */
#define RVT_I2C_A_SDA GPIO_NUM_21
#define RVT_I2C_A_SCL GPIO_NUM_22
#define RVT_I2C_A_FREQ_HZ 400000
#define RVT_I2C_NUM_A I2C_NUM_0

/* ---- I2C Bus B (Wire1): MAX30102 (0x57) ---- */
#define RVT_I2C_B_SDA GPIO_NUM_25
#define RVT_I2C_B_SCL GPIO_NUM_26
#define RVT_I2C_B_FREQ_HZ 400000
#define RVT_I2C_NUM_B I2C_NUM_1

/* Shared-bus fallback (I2C_SHARED_BUS=1): everything on Bus A.
 * Human must re-pad the DS3231 module AT24C32 address away from 0x57. */
#if I2C_SHARED_BUS
#define RVT_I2C_MAX30102_NUM RVT_I2C_NUM_A
#define RVT_I2C_MAX30102_SDA RVT_I2C_A_SDA
#define RVT_I2C_MAX30102_SCL RVT_I2C_A_SCL
#else
#define RVT_I2C_MAX30102_NUM RVT_I2C_NUM_B
#define RVT_I2C_MAX30102_SDA RVT_I2C_B_SDA
#define RVT_I2C_MAX30102_SCL RVT_I2C_B_SCL
#endif

/* ---- Sensor addresses ---- */
#define RVT_ADDR_MAX30102 0x57
#define RVT_ADDR_DS3231   0x68
#define RVT_ADDR_MAX30102_PARTID_REG 0xFF
#define RVT_MAX30102_PARTID_EXPECTED 0x15
#define RVT_MAX30102_PARTID_MAX30100 0x11

/* ---- 1-Wire DS18B20 ---- */
#define RVT_PIN_1WIRE GPIO_NUM_4   /* DS18B20 module, onboard 4.7k pull-up */

/* ---- AD8232 ECG ---- */
#define RVT_PIN_AD8232_OUT GPIO_NUM_34   /* ADC1 */
#define RVT_PIN_AD8232_LO_PLUS GPIO_NUM_33
#define RVT_PIN_AD8232_LO_MINUS GPIO_NUM_32
/* AD8232 SDN unconnected (pulled up on module for normal active mode) */

/* ---- MAX30102 INT (GPIO ISR -> vTaskNotifyGiveFromISR) ---- */
#define RVT_PIN_MAX30102_INT GPIO_NUM_15

/* ---- PN532 NFC (SPI) — DUD, kept for later ---- */
#define RVT_PIN_PN532_SPI_HOST SPI2_HOST
#define RVT_PIN_SPI_MOSI GPIO_NUM_23
#define RVT_PIN_SPI_MISO GPIO_NUM_19
#define RVT_PIN_SPI_CLK GPIO_NUM_18
#define RVT_PIN_SPI_CS GPIO_NUM_5
#define RVT_PIN_PN532_IRQ GPIO_NUM_4   /* shared with 1-Wire GPIO4; re-check if both used */
#define RVT_PN532_I2C_ADDR 0x24        /* compile-gated skeleton only */

/* ---- Status / user ---- */
#define RVT_PIN_STATUS_LED GPIO_NUM_2
#define RVT_PIN_USER_BTN GPIO_NUM_0

/* ---- GATT characteristic handles (Service 0xFFE0) ---- */
#define RVT_GATT_SVC_UUID 0xFFE0
#define RVT_CHR_DEVICE_INFO     0xFFE1
#define RVT_CHR_TIME_SYNC       0xFFE2
#define RVT_CHR_MEASURE_CONTROL 0xFFE3
#define RVT_CHR_LIVE_VITALS     0xFFE4
#define RVT_CHR_MANUAL_INPUTS   0xFFE5
#define RVT_CHR_TRIAGE_RESULT   0xFFE6
#define RVT_CHR_CARD_WRITE      0xFFE7
#define RVT_CHR_RULES_WRITE     0xFFE8
#define RVT_CHR_ECG_STREAM      0xFFE9
#define RVT_CHR_GLUCOSE_INPUT   0xFFEA
#define RVT_CHR_BP_EXTRA        0xFFEB
#define RVT_CHR_ECG_STATUS      0xFFEC
#define RVT_CHR_AUX_ALERTS      0xFFED
#define RVT_CHR_SELF_TEST       0xFFEE

#endif /* RVT_PINS_H */
