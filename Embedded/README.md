# Embedded — ESP32 Dual-Core FreeRTOS Firmware

Rural Vitals & Cryptographic Triage — ESP32 edge firmware skeleton.
ESP-IDF v5.x / v6.x | Dual-Core FreeRTOS | NimBLE GATT `0xFFE0` | mbedTLS ECDSA P-256 | PN532 NTAG215 NFC CBOR writer | 400kHz I2C sensors.

---

## 1. Hardware & OS Bill of Materials (BOM)

| Item | Part / Spec | Qty | Role |
|------|-------------|-----|------|
| MCU | ESP32 (dual-core Xtensa LX6, 240 MHz) | 1 | Main application processor |
| Flash | 4 MB SPI flash (embedded) | 1 | Firmware + NVS + OTA partitions |
| SpO2 / HR | MAX30102 (I2C `0x57`) | 1 | Red/IR PPG + signal quality index |
| Temp | MLX90614 (I2C `0x5A`) | 1 | Non-contact body temp (x10 centi-celsius) |
| RTC | DS3231 (I2C `0x68`) | 1 | BCD UTC time source |
| NFC | PN532 (SPI) + NTAG215 tag | 1 | NDEF MIME `application/vnd.ruralhealth.cbor` at page 4 |
| BLE | ESP32 integrated Bluetooth 4.2 / 5.0 controller | 1 | GATT server `0xFFE0` |
| USB-UART | CP2102 / CH340 | 1 | Flash / monitor console |
| Power | Li-Ion 3.7 V + MCP1700 3.3 V LDO | 1 | Rail |

## 2. Wiring Pinout (ESP32 DevKitC v4 default)

| Signal | GPIO | Notes |
|--------|------|-------|
| I2C SDA | GPIO 21 | 400 kHz, pull-ups 4k7 |
| I2C SCL | GPIO 22 | 400 kHz, pull-ups 4k7 |
| SPI MOSI | GPIO 23 | PN532 SPI |
| SPI MISO | GPIO 19 | PN532 SPI |
| SPI CLK | GPIO 18 | PN532 SPI |
| SPI CS | GPIO 5 | PN532 chip select |
| PN532 IRQ | GPIO 4 | EXT0 wakeup source |
| MAX30102 INT | GPIO 15 | vTaskNotifyGiveFromISR |
| User button | GPIO 0 | Boot / provision |
| LED status | GPIO 2 | Active-low |

## 3. Latency Budget

| Stage | Target | Mechanism |
|-------|--------|-----------|
| GPIO ISR entry | < 5 µs | `vTaskNotifyGiveFromISR` from IRAM |
| I2C read (MAX30102 FIFO) | < 2 ms | 400 kHz master |
| NEWS2 scoring | < 100 µs | Integer-only, deterministic |
| mbedTLS ECDSA P-256 sign (HW accel) | < 100 ms | SHA-256 + ECDSA hardware |
| NTAG215 page-4 write + verify | < 100 ms | SPI polling driver |
| BLE notify (LiveVitals 500 ms) | 500 ms period | NimBLE GATT server |

## 4. Software Toolchain & Open-Source Dependencies

| Component | Version | License |
|-----------|---------|---------|
| ESP-IDF | v5.x / v6.x | Apache-2.0 |
| FreeRTOS (ESP-IDF port) | 10.4.x / 10.5.x | MIT-modified |
| NimBLE | ESP-IDF bundled | Apache-2.0 |
| mbedTLS | 3.x (ESP-IDF bundled) | Apache-2.0 |
| CMake | 3.16+ | BSD-like |

Zero dynamic heap in crypto/CBOR path; static FreeRTOS allocation throughout.

## 5. Architecture & Low-Latency Pipeline

```
Core 1 (high prio):  SensorTask (P5)  <- I2C ISR (MAX30102 INT) via vTaskNotifyGiveFromISR
                     NFCTask  (P4)    <- PN532 SPI poll
Core 0 (low prio):   TriageTask (P3)  <- NEWS2 engine + NVS ruleset
                     BLETask    (P2)  <- NimBLE GATT 0xFFE0 server
```

- `app_main()`: NVS init, static queues/mutexes, task pinning (`xTaskCreateStaticPinnedToCore`), EXT0 deep-sleep power manager.
- Sensors → queue → TriageTask computes NEWS2 → BLE notify + CBOR encode → NFC page-4 write.
- All crypto/CBOR uses fixed-size stack buffers; no `malloc` in the hot path.

## 6. Build, Flash & Monitor

Requires ESP-IDF toolchain (`idf.py`, `xtensa-esp32-elf-gcc`).

```bash
cd Embedded
# One-time: source the ESP-IDF export script
. $IDF_PATH/export.sh

# Set target
idf.py set-target esp32

# Build
idf.py build

# Flash (default port /dev/ttyUSB0; override with -p)
idf.py -p /dev/ttyUSB0 flash

# Monitor
idf.py -p /dev/ttyUSB0 monitor

# Build + flash + monitor in one go
idf.py -p /dev/ttyUSB0 build flash monitor

# Erase flash before first provisioning
idf.py erase_flash
```

## 7. Provisioning Workflow

1. `idf.py erase_flash` then `idf.py flash` to provision a fresh device.
2. NVS namespace `rural_vitals` stores: signed NEWS2 ruleset table, monotonic encounter sequence counter, device P-256 public/private key material.
3. First boot generates/stores device key pair; public key (SPKI PEM) is enrolled via `POST /api/v1/devices` on the backend (`http://localhost:4000/api/v1`).
4. Active ruleset fetched over BLE from the paired CHW tablet and persisted to encrypted NVS (`nvs_ring_buffer.c`).
5. Deep-sleep entry via EXT0 (PN532 IRQ / GPIO 4) when no encounter is active.

## 8. File Map

```
Embedded/
├── README.md
├── CMakeLists.txt
├── sdkconfig.defaults
├── partitions.csv
└── main/
    ├── CMakeLists.txt
    ├── app_main.c
    ├── include/system_contracts.h
    ├── include/news2_engine.h
    ├── drivers/i2c_sensors.c
    ├── drivers/pn532_nfc.c
    ├── triage/news2_engine.c
    ├── crypto/cbor_encoder.c
    ├── crypto/ecdsa_signer.c
    ├── ble/gatt_triage_service.c
    └── storage/nvs_ring_buffer.c
```

## 9. Backend Integration

Wirelessly paired to the CHW tablet (MobileApp), which relays signed encounters to:
`http://localhost:4000/api/v1` (see `./BACKEND_INTEGRATION_REPORT.md`).
CBOR payload schema + ECDSA P-256 raw `r||s` signature match `BACKEND_INTEGRATION_REPORT.md` Module 6.

---

## License

Apache-2.0
