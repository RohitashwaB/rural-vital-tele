#ifndef RVT_CONFIG_H
#define RVT_CONFIG_H

/*--------------------------------------------------------------------------
 * rvt_config.h — Compile-time configuration (all overridable with -D).
 *--------------------------------------------------------------------------*/

/* --- Build / sensor mode --- */
#ifndef SIM_SENSORS
#define SIM_SENSORS 0
#endif

#ifndef I2C_SHARED_BUS
#define I2C_SHARED_BUS 0   /* 0 = two buses (default, fixes 0x57 collision) */
#endif

#ifndef NFC_ENABLED
#define NFC_ENABLED 0      /* NFC = DUD per Section 9 */
#endif

#ifndef DEMO_MODE
#define DEMO_MODE 0
#endif

/* --- Network --- */
#ifndef BACKEND_URL
#define BACKEND_URL "http://192.168.1.50:4000/api/v1"   /* dev: laptop IP */
#endif

#ifndef WIFI_SSID
#define WIFI_SSID "RVT_GATEWAY"                          /* from secrets/ */
#endif

#ifndef WIFI_PASS
#define WIFI_PASS ""                                      /* from secrets/ */
#endif

/* --- Timing (Section 7 defaults) --- */
#ifndef RETRY_INTERVAL_S
#define RETRY_INTERVAL_S 30
#endif

#ifndef RESTART_DELAY_S
#define RESTART_DELAY_S 30
#endif

#ifndef SJF_MAX_WAIT_MS
#define SJF_MAX_WAIT_MS 2000
#endif

#ifndef UPLINK_BATCH_MAX
#define UPLINK_BATCH_MAX 20
#endif

#ifndef OUTBOX_MAX
#define OUTBOX_MAX 256
#endif

#ifndef LOG_RING_KB
#define LOG_RING_KB 128
#endif

#ifndef SJF_CRITICAL_BYPASS
#define SJF_CRITICAL_BYPASS 1
#endif

#ifndef DEBUG_CLI
#define DEBUG_CLI 1
#endif

/* --- SJF aging: AGING_US_PER_MS chosen so no job waits > SJF_MAX_WAIT_MS ---
 * effective_burst = est_burst_us - wait_ms * AGING_US_PER_MS.
 * With AGING_US_PER_MS = 1000, a job waiting SJF_MAX_WAIT_MS gets a 2000 ms
 * credit, enough to outrank any shorter job. Starvation guard promotes at the
 * hard limit regardless.
 */
#ifndef AGING_US_PER_MS
#define AGING_US_PER_MS 1000
#endif

/* --- EWMA alpha for est_burst_us (0..1024 fixed-point, alpha=0.5=512) --- */
#ifndef EWMA_ALPHA
#define EWMA_ALPHA 512
#endif

/* --- Job type burst seeds (us), shortest to longest (measurements decide) --- */
#ifndef BURST_SENSOR_SAMPLE_US
#define BURST_SENSOR_SAMPLE_US 500
#endif
#ifndef BURST_MANUAL_INPUT_US
#define BURST_MANUAL_INPUT_US 800
#endif
#ifndef BURST_GLUCOSE_INPUT_US
#define BURST_GLUCOSE_INPUT_US 1000
#endif
#ifndef BURST_BP_INPUT_US
#define BURST_BP_INPUT_US 1200
#endif
#ifndef BURST_TRIAGE_COMPUTE_US
#define BURST_TRIAGE_COMPUTE_US 1500
#endif
#ifndef BURST_ECG_BATCH_US
#define BURST_ECG_BATCH_US 3000
#endif
#ifndef BURST_CBOR_ENCODE_US
#define BURST_CBOR_ENCODE_US 2000
#endif
#ifndef BURST_JOURNAL_COMMIT_US
#define BURST_JOURNAL_COMMIT_US 8000
#endif
#ifndef BURST_ECDSA_SIGN_US
#define BURST_ECDSA_SIGN_US 60000
#endif
#ifndef BURST_UPLINK_BATCH_US
#define BURST_UPLINK_BATCH_US 120000
#endif

/* --- CBOR size limit (Section 8: <= 380 bytes for NTAG215 budget) --- */
#ifndef CBOR_MAX_BYTES
#define CBOR_MAX_BYTES 380
#endif

/* --- Stack sizes (bytes) --- */
#ifndef STACK_SZ_BLE
#define STACK_SZ_BLE 8192
#endif
#ifndef STACK_SZ_ECG
#define STACK_SZ_ECG 8192
#endif
#ifndef STACK_SZ_SENSOR
#define STACK_SZ_SENSOR 6144
#endif
#ifndef STACK_SZ_SCHEDULER
#define STACK_SZ_SCHEDULER 4096
#endif
#ifndef STACK_SZ_CRYPTO
#define STACK_SZ_CRYPTO 12288   /* ECDSA P-256 needs >= 8 KB */
#endif
#ifndef STACK_SZ_UPLINK
#define STACK_SZ_UPLINK 8192
#endif
#ifndef STACK_SZ_NFC
#define STACK_SZ_NFC 4096
#endif
#ifndef STACK_SZ_RTC
#define STACK_SZ_RTC 4096
#endif
#ifndef STACK_SZ_SUPERVISOR
#define STACK_SZ_SUPERVISOR 6144
#endif
#ifndef STACK_SZ_LOG
#define STACK_SZ_LOG 4096
#endif

/* --- Task priorities (Section 6.4) --- */
#ifndef PRIO_SUPERVISOR
#define PRIO_SUPERVISOR 6
#endif
#ifndef PRIO_BLE
#define PRIO_BLE 5
#endif
#ifndef PRIO_ECG
#define PRIO_ECG 5
#endif
#ifndef PRIO_SENSOR
#define PRIO_SENSOR 4
#endif
#ifndef PRIO_SCHEDULER
#define PRIO_SCHEDULER 3
#endif
#ifndef PRIO_CRYPTO
#define PRIO_CRYPTO 2
#endif
#ifndef PRIO_UPLINK
#define PRIO_UPLINK 2
#endif
#ifndef PRIO_NFC
#define PRIO_NFC 2
#endif
#ifndef PRIO_RTC
#define PRIO_RTC 1
#endif
#ifndef PRIO_LOG
#define PRIO_LOG 1
#endif

/* --- Boot-loop guard --- */
#ifndef BOOTLOOP_MAX_REBOOTS
#define BOOTLOOP_MAX_REBOOTS 5
#endif
#ifndef BOOTLOOP_WINDOW_S
#define BOOTLOOP_WINDOW_S 600
#endif

/* --- Duplicate-measurement guard (Section 14) --- */
#ifndef DUP_GUARD_WINDOW_S
#define DUP_GUARD_WINDOW_S 60
#endif

#endif /* RVT_CONFIG_H */
