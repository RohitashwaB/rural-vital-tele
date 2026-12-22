#ifndef RVT_SYSTEM_CONTRACTS_H
#define RVT_SYSTEM_CONTRACTS_H

#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>

#ifdef RVT_NATIVE_HOST
/* Host unit-test stand-in for driver/gpio.h pin constants. */
typedef int gpio_num_t;
#define GPIO_NUM_0  0
#define GPIO_NUM_2  2
#define GPIO_NUM_4  4
#define GPIO_NUM_15 15
#define GPIO_NUM_18 18
#define GPIO_NUM_19 19
#define GPIO_NUM_21 21
#define GPIO_NUM_22 22
#define GPIO_NUM_23 23
#define GPIO_NUM_27 27
#define GPIO_NUM_32 32
#define GPIO_NUM_33 33
#define GPIO_NUM_34 34
#else
#include "driver/gpio.h"
#endif

/*--------------------------------------------------------------------------
 * Packed binary structs matching BLE GATT Service 0xFFE0 characteristics
 * 0xFFE1..0xFFE8. All multi-byte integers are little-endian on the wire.
 *--------------------------------------------------------------------------*/

/* Pin definitions (ESP32 DevKitC v4 default) */
#define RVT_PIN_I2C_SDA      GPIO_NUM_21
#define RVT_PIN_I2C_SCL      GPIO_NUM_22
#define RVT_PIN_I2C_FREQ_HZ  400000

#define RVT_PIN_SPI_MOSI     GPIO_NUM_23
#define RVT_PIN_SPI_MISO     GPIO_NUM_19
#define RVT_PIN_SPI_CLK      GPIO_NUM_18
#define RVT_PIN_SPI_CS       GPIO_NUM_5
#define RVT_PIN_PN532_IRQ    GPIO_NUM_27  /* EXT0 deep-sleep wakeup; distinct from 1-Wire GPIO4 */

#define RVT_PIN_MAX30102_INT GPIO_NUM_15   /* vTaskNotifyGiveFromISR */
#define RVT_PIN_STATUS_LED   GPIO_NUM_2
#define RVT_PIN_USER_BTN     GPIO_NUM_0

/* Sensor I2C addresses */
#define RVT_ADDR_MAX30102    0x57
#define RVT_ADDR_DS3231      0x68

/* GATT characteristic handles (Service 0xFFE0) */
#define RVT_GATT_SVC_UUID    0xFFE0
#define RVT_CHR_DEVICE_INFO  0xFFE1
#define RVT_CHR_TIME_SYNC    0xFFE2
#define RVT_CHR_MEAS_CTRL    0xFFE3
#define RVT_CHR_LIVE_VITALS  0xFFE4
#define RVT_CHR_MANUAL_INPUTS 0xFFE5
#define RVT_CHR_TRIAGE_RESULT 0xFFE6
#define RVT_CHR_CARD_WRITE   0xFFE7
#define RVT_CHR_RULES_WRITE   0xFFE8
#define RVT_CHR_ECG_STREAM    0xFFE9
#define RVT_CHR_GLUCOSE_INPUT 0xFFEA
#define RVT_CHR_BP_EXTRA      0xFFEB
#define RVT_CHR_ECG_STATUS    0xFFEC
#define RVT_CHR_AUX_ALERTS    0xFFED
#define RVT_CHR_SELF_TEST     0xFFEE
#define RVT_CHR_ACK           0xFFEF
#define RVT_CHR_CONTEXT       0xFFF0

/* BP source enum (matches backend vitals.bp_source enum). */
#define RVT_BP_SOURCE_BLE_GATT   0  /* "BLE_GATT_0x1810" */
#define RVT_BP_SOURCE_MANUAL     1  /* "MANUAL_CUFF_ENTRY" */

/*--------------------------------------------------------------------------
 * Fixed-size opaque identifiers (16-byte UUID raw form).
 *--------------------------------------------------------------------------*/
#define RVT_UUID_LEN  16
#define RVT_MAC_LEN   6
#define RVT_NFC_UID_LEN 7

typedef struct {
    uint8_t  bytes[RVT_UUID_LEN];
} rvt_uuid_t;

/*--------------------------------------------------------------------------
 * DeviceInfo_t  <-> 0xFFE1  (read)
 *--------------------------------------------------------------------------*/
typedef struct {
    uint8_t   fw_major;
    uint8_t   fw_minor;
    uint8_t   fw_patch;
    uint8_t   mac[RVT_MAC_LEN];
    uint8_t   nfc_uid[RVT_NFC_UID_LEN];
    uint32_t  encounter_seq;      /* monotonic NVS counter */
    uint8_t   ruleset_digest[32]; /* SHA-256 of active ruleset */
    uint8_t   reserved[8];
} __attribute__((packed)) DeviceInfo_t;

/*--------------------------------------------------------------------------
 * TimeSync_t  <-> 0xFFE2  (write from tablet, read by RTC)
 *--------------------------------------------------------------------------*/
typedef struct {
    int32_t   utc_epoch;          /* seconds since 1970 */
    int16_t   tz_offset_min;
    uint8_t   dst;
    uint8_t   reserved[5];
} __attribute__((packed)) TimeSync_t;

/*--------------------------------------------------------------------------
 * MeasureControl_t  <-> 0xFFE3  (write: start/stop measurement)
 *--------------------------------------------------------------------------*/
typedef struct {
    uint8_t   cmd;                /* 0x01=start, 0x02=stop, 0x03=single-shot */
    uint8_t   sensor_mask;        /* bit0=PPG, bit1=TEMP, bit2=BP, bit3=RTC */
    uint16_t  sample_interval_ms;
    uint8_t   reserved[2];
} __attribute__((packed)) MeasureControl_t;

/*--------------------------------------------------------------------------
 * LiveVitals_t  <-> 0xFFE4  (notify @ 500 ms)
 *--------------------------------------------------------------------------*/
typedef struct {
    uint32_t  ts_ms;              /* local monotonic ms */
    int16_t   spo2_pct_x10;       /* SpO2 * 10 */
    int16_t   hr_bpm_x10;         /* heart rate * 10 */
    int16_t   body_temp_c_x10;    /* MLX90614 * 10 */
    int16_t   systolic_bp;        /* mmHg (BLE cuff or manual) */
    int16_t   diastolic_bp;       /* mmHg */
    uint8_t      signal_quality;     /* 0..100 */
    uint8_t      bp_source;          /* 0=BLE_GATT_0x1810, 1=MANUAL_CUFF_ENTRY */
    int8_t       rr_bpm;             /* respiratory rate */
    int8_t    supplemental_o2;    /* 0/1 */
    uint8_t   acvpu;              /* Consciousness enum */
    int8_t    news2_subscore[5];  /* RR, SpO2, SBP, Temp, AVPU, Consciousness */
    int8_t    news2_total;
    int8_t    triage_tier;        /* 0=GREEN,1=YELLOW,2=RED */
    uint8_t   reserved[2];
} __attribute__((packed)) LiveVitals_t;

/*--------------------------------------------------------------------------
 * ManualInputs_t  <-> 0xFFE5  (write: CHW manual entry)
 *--------------------------------------------------------------------------*/
typedef struct {
    int8_t    rr_bpm;
    uint8_t   supplemental_o2;
    uint8_t   acvpu;
    int16_t   systolic_bp;
    int16_t   diastolic_bp;
    int8_t    news2_total;
    int8_t    triage_tier;
    uint8_t   reserved[4];
} __attribute__((packed)) ManualInputs_t;

/*--------------------------------------------------------------------------
 * TriageResult_t  <-> 0xFFE6  (notify/read: NEWS2 result)
 *--------------------------------------------------------------------------*/
typedef struct {
    int8_t    news2_total;
    int8_t    triage_tier;
    uint16_t  triggered_param_mask; /* bitmask of violated NEWS2 params */
    uint8_t   ruleset_version_tag[16];
    uint8_t   reserved[6];
} __attribute__((packed)) TriageResult_t;

/*--------------------------------------------------------------------------
 * VitalsFrame_t  (internal frame flowing Sensor -> Triage -> BLE/NFC)
 *--------------------------------------------------------------------------*/
typedef struct {
    rvt_uuid_t   encounter_id;
    uint32_t     recorded_at_rtc; /* Unix seconds */
    int16_t      spo2_pct_x10;
    int16_t      hr_bpm_x10;
    int16_t      body_temp_c_x10;
    int16_t      systolic_bp;
    int16_t      diastolic_bp;
    uint8_t      signal_quality;     /* 0..100 */
    uint8_t      bp_source;          /* 0=BLE_GATT_0x1810, 1=MANUAL_CUFF_ENTRY */
    int8_t       rr_bpm;             /* respiratory rate */
    uint8_t      supplemental_o2;
    uint8_t      acvpu;
    int8_t       news2_total;
    int8_t       triage_tier;
    uint16_t     triggered_mask;
    uint8_t      pad[2];
} __attribute__((packed)) VitalsFrame_t;

/*--------------------------------------------------------------------------
 * Wire structs <-> GATT characteristics (service 0xFFE0).
 * These are the exact on-the-wire layouts of docs/PHONE_CONTRACT.md.
 * All multi-byte fields are little-endian (packed, ESP32/host LE).
 * Every GATT write must be exactly sizeof(wire struct) bytes.
 *--------------------------------------------------------------------------*/
typedef struct {           /* 0xFFE1 READ (19 B) */
    uint8_t   dev_id[12];  /* first 12 bytes of device_id UUID */
    uint8_t   fw_ver[4];   /* major, minor, patch, reserved */
    uint16_t  rules_v;     /* NEWS2 ruleset version (1 = NEWS2-BD-1.0.0) */
    uint8_t   batt;        /* percent 0..100, 0xFF = unknown */
} __attribute__((packed)) RvtWireDeviceInfo_t;

typedef struct {           /* 0xFFE2 WRITE (8 B) */
    uint64_t  unix_utc;
} __attribute__((packed)) RvtWireTimeSync_t;

typedef struct {           /* 0xFFE3 WRITE (1 B): 1=start, 2=lock, 0=reset */
    uint8_t   cmd;
} __attribute__((packed)) RvtWireMeasureControl_t;

typedef struct {           /* 0xFFE4 READ/NOTIFY (10 B: 5 B vitals + 5 B live BP) */
    uint8_t   spo2;        /* percent 0..100 */
    uint8_t   hr;          /* bpm whole */
    uint16_t  temp_x10;    /* deg C * 10 */
    uint8_t   sqi;         /* signal quality 0..100 */
    uint16_t  sbp;         /* systolic BP mmHg (0 = unavailable) */
    uint16_t  dbp;         /* diastolic BP mmHg (0 = unavailable) */
    uint8_t   bp_source;   /* 0 = BLE_GATT_0x1810, 1 = MANUAL_CUFF_ENTRY */
} __attribute__((packed)) RvtWireLiveVitals_t;

typedef struct {           /* 0xFFE5 WRITE (7 B) */
    uint8_t   rr;          /* breaths/min */
    uint8_t   acvpu;       /* RVT_ACVPU_* enum */
    uint8_t   o2;          /* supplemental oxygen 0/1 */
    uint16_t  sbp;
    uint16_t  dbp;
} __attribute__((packed)) RvtWireManualInputs_t;

typedef struct {           /* 0xFFE6 NOTIFY/READ (4 B) */
    uint8_t   score;       /* NEWS2 total */
    uint8_t   tier;        /* ASCII 'G' | 'Y' | 'R' */
    uint16_t  triggers;    /* triggered NEWS2 param bitmask (LE) */
} __attribute__((packed)) RvtWireTriageResult_t;

typedef struct {           /* 0xFFE9 NOTIFY (42 B, shell until F4) */
    uint16_t  seq;
    int16_t   samples[20];
} __attribute__((packed)) RvtWireEcgStream_t;

typedef struct {           /* 0xFFEA WRITE (4 B) */
    uint16_t  mg_dl;
    uint8_t   ctx;         /* 0 fasting, 1 pre-meal, 2 post-meal, 3 random */
    uint8_t   src;         /* 0 manual, 1 BLE meter, 2 UART */
} __attribute__((packed)) RvtWireGlucose_t;

typedef struct {           /* 0xFFEB WRITE (4 B) */
    uint8_t   pulse;       /* cuff pulse bpm */
    uint8_t   map;         /* mean arterial pressure mmHg */
    uint8_t   irr;         /* irregular heartbeat flag 0/1 */
    uint8_t   src;         /* 0 manual, 1 bridge, 2 native */
} __attribute__((packed)) RvtWireBpExtra_t;

typedef struct {           /* 0xFFEC READ/NOTIFY (4 B) */
    uint8_t   leads_off;
    uint8_t   ecg_hr;      /* bpm whole */
    uint8_t   rhythm;      /* 0 regular, 1 irregular, 2 noisy */
    uint8_t   ecg_sqi;     /* 0..100 */
} __attribute__((packed)) RvtWireEcgStatus_t;

typedef struct {           /* 0xFFED READ/NOTIFY (2 B) */
    uint16_t  alerts;
} __attribute__((packed)) RvtWireAuxAlerts_t;

typedef struct {           /* 0xFFEE READ (4 B) */
    uint32_t  bitmask;     /* see docs/PHONE_CONTRACT.md self-test bits */
} __attribute__((packed)) RvtWireSelfTest_t;

typedef struct {           /* 0xFFEF WRITE (16 B) */
    uint8_t   encounter_id[RVT_UUID_LEN];
} __attribute__((packed)) RvtWireAck_t;

typedef struct {           /* 0xFFF0 WRITE (64 B) */
    uint8_t   patient_id[RVT_UUID_LEN];
    uint8_t   chw_user_id[RVT_UUID_LEN];
    uint8_t   facility_id[RVT_UUID_LEN];
    uint8_t   ruleset_id[RVT_UUID_LEN];
} __attribute__((packed)) RvtWireContext_t;

#ifdef __cplusplus
#define RVT_STATIC_ASSERT(expr_, msg_) static_assert(expr_, msg_)
#else
#define RVT_STATIC_ASSERT(expr_, msg_) _Static_assert(expr_, msg_)
#endif
RVT_STATIC_ASSERT(sizeof(RvtWireDeviceInfo_t) == 19, "DeviceInfo wire must be 19 B");
RVT_STATIC_ASSERT(sizeof(RvtWireTimeSync_t) == 8, "TimeSync wire must be 8 B");
RVT_STATIC_ASSERT(sizeof(RvtWireMeasureControl_t) == 1, "MeasureControl wire must be 1 B");
RVT_STATIC_ASSERT(sizeof(RvtWireLiveVitals_t) == 10, "LiveVitals wire must be 10 B");
RVT_STATIC_ASSERT(sizeof(RvtWireManualInputs_t) == 7, "ManualInputs wire must be 7 B");
RVT_STATIC_ASSERT(sizeof(RvtWireTriageResult_t) == 4, "TriageResult wire must be 4 B");
RVT_STATIC_ASSERT(sizeof(RvtWireEcgStream_t) == 42, "EcgStream wire must be 42 B");
RVT_STATIC_ASSERT(sizeof(RvtWireGlucose_t) == 4, "Glucose wire must be 4 B");
RVT_STATIC_ASSERT(sizeof(RvtWireBpExtra_t) == 4, "BpExtra wire must be 4 B");
RVT_STATIC_ASSERT(sizeof(RvtWireEcgStatus_t) == 4, "EcgStatus wire must be 4 B");
RVT_STATIC_ASSERT(sizeof(RvtWireAuxAlerts_t) == 2, "AuxAlerts wire must be 2 B");
RVT_STATIC_ASSERT(sizeof(RvtWireSelfTest_t) == 4, "SelfTest wire must be 4 B");
RVT_STATIC_ASSERT(sizeof(RvtWireAck_t) == 16, "Ack wire must be 16 B");
RVT_STATIC_ASSERT(sizeof(RvtWireContext_t) == 64, "Context wire must be 64 B");

/*--------------------------------------------------------------------------
 * ActiveEncounter_t  (in-flight encounter state persisted to NVS ring)
 *--------------------------------------------------------------------------*/
#define RVT_RING_RECORDS 50
#define RVT_CBOR_MAX_LEN 768
#define RVT_SIG_LEN      64   /* raw r||s, NIST P-256 */

typedef struct {
    rvt_uuid_t   encounter_id;
    rvt_uuid_t   patient_id;
    rvt_uuid_t   card_id;         /* zeros if no card */
    rvt_uuid_t   device_id;
    rvt_uuid_t   facility_id;
    rvt_uuid_t   chw_user_id;
    rvt_uuid_t   ruleset_id;
    uint32_t     recorded_at_rtc;
    VitalsFrame_t vitals;
    uint8_t      cbor[RVT_CBOR_MAX_LEN];
    uint16_t     cbor_len;
    uint8_t      sig[RVT_SIG_LEN];
    uint8_t      signature_verified;
    uint8_t      synced;          /* 0=pending, 1=synced */
    uint8_t      valid;           /* 0=empty slot, 1=occupied */
    uint8_t      pad[2];
} __attribute__((packed)) ActiveEncounter_t;

#endif /* RVT_SYSTEM_CONTRACTS_H */
