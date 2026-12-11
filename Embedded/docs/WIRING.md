# WIRING.md — Rural Vital Tele Edge Kit Pin Assignments

## Overview
This document defines the final wiring for the Rural Vital Tele ESP32 Edge Triage Kit.  
All pin assignments match `include/pins.h` and are verified in firmware initialization.

---

## I2C Bus A (Wire / I2C_NUM_0) — DS3231 RTC
| Signal | GPIO | Notes |
|--------|------|-------|
| SDA    | 21   | Internal pull-up enabled |
| SCL    | 22   | Internal pull-up enabled |
| Device | DS3231 | Address 0x68 |
| Freq   | 400 kHz | Standard fast mode |

---

## I2C Bus B (Wire1 / I2C_NUM_1) — MAX30102 SpO₂/HR
| Signal | GPIO | Notes |
|--------|------|-------|
| SDA    | 25   | Internal pull-up enabled |
| SCL    | 26   | Internal pull-up enabled |
| Device | MAX30102 | Address 0x57 |
| Freq   | 400 kHz | Standard fast mode |
| INT    | 15   | Active-low, ISR → `vTaskNotifyGiveFromISR` |

**Rationale**: Two buses avoid the 0x57 address collision between MAX30102 and the DS3231 module's AT24C32 EEPROM.

---

## 1-Wire — DS18B20 Temperature
| Signal | GPIO | Notes |
|--------|------|-------|
| DQ     | 4    | Onboard 4.7 kΩ pull-up to 3.3 V |
| Device | DS18B20 | Parasitic power mode supported |

---

## AD8232 ECG
| Signal | GPIO | Notes |
|--------|------|-------|
| OUT    | 34   | ADC1_CH6, 12-bit, 11 dB attenuation |
| LO+    | 32   | Input, pull-down, leads-off detect |
| LO-    | 33   | Input, pull-down, leads-off detect |
| SDN    | —    | Tied to 3.3 V (always enabled) |

---

## PN532 NFC (SPI) — DUD / Not Populated
| Signal | GPIO | Notes |
|--------|------|-------|
| MOSI   | 23   | SPI2_HOST |
| MISO   | 19   | |
| CLK    | 18   | |
| CS     | 5    | |
| IRQ    | 4    | **SHARED with 1-Wire GPIO4** — only one can be used at a time |

---

## Status / User Interface
| Signal | GPIO | Notes |
|--------|------|-------|
| STATUS_LED | 2 | Active-high, indicates system state |
| USER_BTN   | 0 | Active-low (boot button), CLI trigger |

---

## Verification Checklist
- [ ] DS3231 on I2C_NUM_0 (GPIO21/22) detected at 0x68
- [ ] MAX30102 on I2C_NUM_1 (GPIO25/26) detected at 0x57, Part ID 0x15
- [ ] DS18B20 on GPIO4 presence pulse detected
- [ ] AD8232 LO+/LO- read as inputs, ADC1_CH6 functional
- [ ] MAX30102 INT (GPIO15) ISR fires and notifies SensorTask
- [ ] No I2C address collisions (two buses isolated)

---

## Firmware Probing Logic
At boot (`rvt_i2c_sensors_init()`):
1. Probe I2C_NUM_0 for DS3231 @ 0x68
2. Probe I2C_NUM_1 for MAX30102 @ 0x57
3. 1-Wire reset on GPIO4 for DS18B20 presence
4. AD8232 leads-off check on GPIO32/33 + ADC read on GPIO34
5. Log each sensor as `REAL` (detected) or `SIM` (fallback)

Missing sensors in `esp32_auto` build report `"not present"` and mark NEWS2 incomplete — **never simulated values**.  
Simulation only in `esp32_sim` or explicit CLI `scenario` command.