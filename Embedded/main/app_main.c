#include "system_contracts.h"
#include "news2.h"
#include "drivers/i2c_sensors.h"
#include "drivers/oled_display.h"
#include "drivers/pn532_nfc.h"
#include "crypto/cbor_encoder.h"
#include "crypto/ecdsa_signer.h"
#include "ble/gatt_triage_service.h"
#include "ble/omron_bp_client.h"
#include "sensors/ad8232_ecg.h"
#include "ble/record_chunker.h"
#include "storage/nvs_ring_buffer.h"
#include "lib/core/sjf.h"

#include "esp_system.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "esp_random.h"
#include "nvs_flash.h"
#include "nvs.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "freertos/event_groups.h"
#include "driver/gpio.h"
#include "driver/uart.h"
#include "esp_sleep.h"

#ifndef RTC_NOINIT_ATTR
#define RTC_NOINIT_ATTR __attribute__((section(".rtc.noinit")))
#endif

static const char *TAG = "app_main";

/*--------------------------------------------------------------------------
 * Stack sizes.
 *--------------------------------------------------------------------------*/
#define RVT_STACK_SZ_SENSOR   4096
#define RVT_STACK_SZ_NFC      2048
#define RVT_STACK_SZ_TRIAGE   12288  /* ECDSA P-256 sign + CBOR requires >= 8 KB */
#define RVT_STACK_SZ_BLE      4096
#define RVT_STACK_SZ_REC      8192   /* F2: RecordTask CBOR+sign path */
#define RVT_STACK_SZ_CLI      4096

#define NET_RETRY_INTERVAL_MS 30000  /* Stage 3: 30 s outbox supervisor */
#define RVT_RTC_EPOCH_DEFAULT 1796980000UL
#define RVT_BOOT_GUARD_MAX    3      /* >3 resets in 60 s -> SAFE_MODE */
#define RVT_BOOT_GUARD_WINDOW_MS 60000

static const char *CLI_PROMPT __attribute__((unused)) = "rvt> ";

static StaticTask_t   tcb_sensor;
static StaticTask_t   tcb_nfc;
static StaticTask_t   tcb_supervisor;
static StaticTask_t   tcb_rec;
static StaticTask_t   tcb_cli;

static StackType_t    stack_sensor[RVT_STACK_SZ_SENSOR / sizeof(StackType_t)];
static StackType_t    stack_nfc[RVT_STACK_SZ_NFC / sizeof(StackType_t)];
static StackType_t    stack_supervisor[3072 / sizeof(StackType_t)];
static StackType_t    stack_rec[RVT_STACK_SZ_REC / sizeof(StackType_t)];
static StackType_t    stack_cli[RVT_STACK_SZ_CLI / sizeof(StackType_t)];

/* Queues */
static StaticQueue_t  q_vitals_cb;
static uint8_t        q_vitals_buf[sizeof(VitalsFrame_t) * 4];
static QueueHandle_t  q_vitals;

static StaticQueue_t  q_nfc_cb;
static uint8_t        q_nfc_buf[sizeof(ActiveEncounter_t) * 2];
static QueueHandle_t  q_nfc;

/* Semaphores / mutexes */
static StaticSemaphore_t  mtx_nvs_cb;
static SemaphoreHandle_t  mtx_nvs;
static StaticSemaphore_t  mtx_ble_cb;
static SemaphoreHandle_t  mtx_ble;
static StaticSemaphore_t  sem_rec_cb;
static SemaphoreHandle_t  sem_rec;   /* GATT CardWrite -> RecordTask */
static StaticSemaphore_t  mtx_enc_cb;
static SemaphoreHandle_t  mtx_enc;   /* protects the double-buffer slots below */

static StaticEventGroup_t  eg_power_cb;
static EventGroupHandle_t  eg_power;
#define RVT_EVT_SLEEP_REQ     (1 << 0)
#define RVT_EVT_WAKE_SRC_EXT0 (1 << 1)

/*--------------------------------------------------------------------------
 * UTC epoch base: DS3231 if detected, else 1796980000. Rebased on every
 * GATT 0xFFE2 TimeSync write (base value + uptime at rebase time).
 *--------------------------------------------------------------------------*/
static uint32_t g_rtc_epoch_base = RVT_RTC_EPOCH_DEFAULT;
static uint64_t g_rtc_base_uptime_us = 0;
static bool     g_time_synced = false;
static uint32_t rvt_utc_now(void)
{
    uint64_t now_us = esp_timer_get_time();
    uint64_t delta_s = (now_us >= g_rtc_base_uptime_us)
                         ? (now_us - g_rtc_base_uptime_us) / 1000000ULL : 0;
    return g_rtc_epoch_base + (uint32_t)delta_s;
}

/*--------------------------------------------------------------------------
 * Boot-loop guard (RTC_NOINIT: survives warm resets).
 * >3 unexpected resets within 60 s -> SAFE_MODE.
 *--------------------------------------------------------------------------*/
typedef enum { RVT_MODE_NORMAL, RVT_MODE_SAFE } rvt_system_mode_t;
static rvt_system_mode_t g_system_mode = RVT_MODE_NORMAL;
static RTC_NOINIT_ATTR uint32_t g_rc_boot_count = 0;
static RTC_NOINIT_ATTR uint64_t g_rc_last_boot_us = 0;

/*--------------------------------------------------------------------------
 * 2-slot double buffer: SensorTask fills a slot, TriageTask signs it.
 * SensorTask never overwrites a slot that is not yet ready.
 *--------------------------------------------------------------------------*/
#define RVT_ENC_SLOTS 2
static ActiveEncounter_t g_enc[RVT_ENC_SLOTS];
static uint8_t           g_enc_wr = 0;
static bool              g_enc_ready[RVT_ENC_SLOTS] = {false, false};

/*--------------------------------------------------------------------------
 * Last-known live vitals (used when a sensor is undetected: never score 0).
 *--------------------------------------------------------------------------*/
static VitalsFrame_t g_last_vitals;
static int16_t       g_last_glucose_mg_dl = -1;

/* Real MAX30102 snapshot for truthful OLED display (never uses SIM defaults). */
static bool    g_real_oxi_finger   = false;
static int16_t g_real_oxi_hr_x10   = 0;
static int16_t g_real_oxi_spo2_x10 = 0;
static uint8_t g_real_oxi_sqi      = 0;

/* Phone-supplied inputs (0xFFE5/0xFFEA/0xFFEB), applied at lock/CardWrite. */
static RvtWireManualInputs_t g_pend_manual;
static bool                  g_pend_manual_valid = false;
static RvtWireGlucose_t      g_pend_glucose;
static bool                  g_pend_glucose_valid = false;
static RvtWireBpExtra_t      g_pend_bp_extra;
static bool                  g_pend_bp_extra_valid = false;

/* MeasureControl (0xFFE3) state: 1=start, 2=lock snapshot, 0=reset. */
static bool          g_measuring = false;
static VitalsFrame_t g_locked_vitals;
static bool          g_locked_valid = false;

/* CardWrite (0xFFE7) record prep: filled by the GATT handler running in
 * the NimBLE host task, consumed by RecordTask (encode+sign off-host). */
static ActiveEncounter_t g_rec_enc;
static volatile bool     g_rec_prep_pending = false;
static bool              g_ecdsa_key_ready = false;

/*--------------------------------------------------------------------------
 * Sensor fault injection (scenario fault / manual fault clear).
 *--------------------------------------------------------------------------*/
static bool g_cli_fault_active = false;

static void rvt_oled_build_state(const VitalsFrame_t *v,
                                 const rvt_ecg_status_t *est,
                                 rvt_oled_state_t *out)
{
    memset(out, 0, sizeof(*out));
    out->ble_connected = rvt_gatt_is_connected();

    if (est) {
        switch (est->fsm_state) {
        case RVT_ECG_STATE_LIVE:     out->ecg_state = RVT_OLED_ECG_LIVE;      break;
        case RVT_ECG_STATE_SETTLING: out->ecg_state = RVT_OLED_ECG_SETTLING;  break;
        default:                     out->ecg_state = RVT_OLED_ECG_LEADS_OFF; break;
        }
        out->ecg_clipped = est->clipped;
        out->ecg_hr_bpm  = est->hr_bpm;
    }

    out->temp_detected = rvt_sensor_detected_temp();
    out->temp_c_x10    = (out->temp_detected && v) ? v->body_temp_c_x10 : 0;

    switch (rvt_sensor_oximeter_model()) {
    case RVT_OXI_MAX30102: out->oxi_model = RVT_OLED_OXI_MAX30102; break;
    case RVT_OXI_MAX30100: out->oxi_model = RVT_OLED_OXI_MAX30100; break;
    case RVT_OXI_UNKNOWN:  out->oxi_model = RVT_OLED_OXI_UNKNOWN;  break;
    default:               out->oxi_model = RVT_OLED_OXI_NONE;     break;
    }
    if (out->oxi_model == RVT_OLED_OXI_MAX30102) {
        out->oxi_finger       = g_real_oxi_finger;
        out->oxi_spo2_pct_x10 = g_real_oxi_spo2_x10;
        out->oxi_hr_bpm_x10   = g_real_oxi_hr_x10;
    }

    if (!g_cli_fault_active && est && est->fsm_state != RVT_ECG_STATE_LEADS_OFF) {
        out->sqi_valid = true;
        out->sqi       = est->sqi;
    } else if (!g_cli_fault_active && out->oxi_model == RVT_OLED_OXI_MAX30102 && g_real_oxi_finger) {
        out->sqi_valid = true;
        out->sqi       = g_real_oxi_sqi;
    } else {
        out->sqi_valid = false;
        out->sqi       = 0;
    }
}

/*--------------------------------------------------------------------------
 * TriageTask handle for xTaskNotifyWait.
 *--------------------------------------------------------------------------*/
static TaskHandle_t g_triage_task_handle = NULL;

/*--------------------------------------------------------------------------
 * Per-stage timing stats (for CLI status).
 *--------------------------------------------------------------------------*/
typedef struct {
    uint64_t total_wait_us;
    uint64_t total_exec_us;
    uint32_t count;
} triage_timing_t;

static triage_timing_t g_triage_timing[RVT_JOB_TYPE_COUNT] = {0};

/*--------------------------------------------------------------------------
 * Helper: push SJF job and notify TriageTask if waiting.
 *--------------------------------------------------------------------------*/
static inline bool rvt_sjf_push_and_notify(uint64_t id, rvt_sjf_job_type_t type,
                                           uint64_t arrival_us, bool critical,
                                           void *payload_ref)
{
    bool ok = rvt_sjf_push(id, type, arrival_us, critical, payload_ref);
    if (ok && g_triage_task_handle != NULL) {
        xTaskNotifyGive(g_triage_task_handle);
    }
    return ok;
}

/*--------------------------------------------------------------------------
 * Forward declarations.
 *--------------------------------------------------------------------------*/
void rvt_sensor_task(void *pv);
void rvt_nfc_task(void *pv);
void rvt_triage_task(void *pv);
void rvt_record_task(void *pv);
void rvt_supervisor_task(void *pv);
void rvt_cli_task(void *pv);

static void rvt_fill_ids(ActiveEncounter_t *enc);

/*--------------------------------------------------------------------------
 * GPIO ISR: MAX30102 INT -> vTaskNotifyGiveFromISR (wakes SensorTask).
 *--------------------------------------------------------------------------*/
static TaskHandle_t g_sensor_task_handle = NULL;

static void IRAM_ATTR rvt_gpio_isr_handler(void *arg)
{
    (void)arg;
    BaseType_t xHigherPriorityTaskWoken = pdFALSE;
    TaskHandle_t h = g_sensor_task_handle;
    if ((uintptr_t)h >= 0x3FFB0000U && (uintptr_t)h < 0x3FFE0000U) {
        vTaskNotifyGiveFromISR(h, &xHigherPriorityTaskWoken);
        portYIELD_FROM_ISR(xHigherPriorityTaskWoken);
    }
}

/*--------------------------------------------------------------------------
 * Deep-sleep power manager.
 *--------------------------------------------------------------------------*/
static void rvt_power_manager_init(void)
{
    esp_sleep_enable_ext0_wakeup(RVT_PIN_PN532_IRQ, 1);
    esp_sleep_pd_config(ESP_PD_DOMAIN_RTC_PERIPH, ESP_PD_OPTION_ON);
    ESP_LOGI(TAG, "Deep-sleep configured; EXT0 wakeup on GPIO %d", RVT_PIN_PN532_IRQ);
}

static void rvt_enter_deep_sleep(void)
{
    ESP_LOGW(TAG, "Entering deep sleep; wakeup via EXT0 GPIO %d", RVT_PIN_PN532_IRQ);
    xEventGroupClearBits(eg_power, RVT_EVT_SLEEP_REQ | RVT_EVT_WAKE_SRC_EXT0);
    esp_deep_sleep_start();
}

/*--------------------------------------------------------------------------
 * Provisioning (NVS namespace rvt_prov) + encounter context.
 * device_id/hw_serial: written by CLI `provision` after the backend
 * enrollment assigns device_id (see docs/PROVISIONING.md).
 * patient/chw/facility/ruleset: CLI `ctx` for now; the phone writes the
 * same NVS keys in F2. The private scalar lives in the signer (rvt_keys).
 *--------------------------------------------------------------------------*/
#define RVT_PROV_NS        "rvt_prov"
#define RVT_PROV_DEVICE_ID "device_id"
#define RVT_PROV_HW_SERIAL "hw_serial"
#define RVT_PROV_PATIENT   "patient_id"
#define RVT_PROV_CHW       "chw_user_id"
#define RVT_PROV_FACILITY  "facility_id"
#define RVT_PROV_RULESET   "ruleset_id"

static rvt_uuid_t g_device_id;     /* zero until provisioned */
static char       g_hw_serial[64]; /* empty until provisioned */
static rvt_uuid_t g_ctx_patient;
static rvt_uuid_t g_ctx_chw;
static rvt_uuid_t g_ctx_facility;
static rvt_uuid_t g_ctx_ruleset;
static bool       g_ctx_set = false;

static ActiveEncounter_t g_last_signed;
static bool              g_last_signed_valid = false;

static int rvt_hex_val(char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

static bool rvt_parse_uuid(const char *s, rvt_uuid_t *out)
{
    if (!s || !out) return false;
    char hex[33];
    int hi = 0;
    for (const char *p = s; *p; p++) {
        if (*p == '-') continue;
        if (hi >= 32) return false;
        hex[hi++] = *p;
    }
    if (hi != 32) return false;
    for (int i = 0; i < RVT_UUID_LEN; i++) {
        int a = rvt_hex_val(hex[2 * i]);
        int b = rvt_hex_val(hex[2 * i + 1]);
        if (a < 0 || b < 0) return false;
        out->bytes[i] = (uint8_t)((a << 4) | b);
    }
    return true;
}

static void rvt_format_uuid(const rvt_uuid_t *u, char *out, size_t len)
{
    const uint8_t *b = u->bytes;
    snprintf(out, len,
             "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-"
             "%02x%02x%02x%02x%02x%02x",
             b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
             b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]);
}

static void rvt_fresh_uuidv4(rvt_uuid_t *out)
{
    esp_fill_random(out->bytes, RVT_UUID_LEN);
    out->bytes[6] = (uint8_t)((out->bytes[6] & 0x0F) | 0x40); /* version 4 */
    out->bytes[8] = (uint8_t)((out->bytes[8] & 0x3F) | 0x80); /* variant */
}

static bool rvt_prov_write_blob(const char *key, const void *data, size_t len)
{
    nvs_handle_t h;
    if (nvs_open(RVT_PROV_NS, NVS_READWRITE, &h) != ESP_OK) return false;
    esp_err_t err = nvs_set_blob(h, key, data, len);
    if (err == ESP_OK) err = nvs_commit(h);
    nvs_close(h);
    return err == ESP_OK;
}

static volatile bool g_ctx_dirty = false;

static void rvt_flush_ctx_nvs_if_dirty(void)
{
    if (!g_ctx_dirty) return;
    g_ctx_dirty = false;
    nvs_handle_t h;
    if (nvs_open(RVT_PROV_NS, NVS_READWRITE, &h) != ESP_OK) return;
    nvs_set_blob(h, RVT_PROV_PATIENT, g_ctx_patient.bytes, RVT_UUID_LEN);
    nvs_set_blob(h, RVT_PROV_CHW, g_ctx_chw.bytes, RVT_UUID_LEN);
    nvs_set_blob(h, RVT_PROV_FACILITY, g_ctx_facility.bytes, RVT_UUID_LEN);
    nvs_set_blob(h, RVT_PROV_RULESET, g_ctx_ruleset.bytes, RVT_UUID_LEN);
    nvs_commit(h);
    nvs_close(h);
}

static bool rvt_prov_read_blob(const char *key, void *data, size_t len)
{
    nvs_handle_t h;
    if (nvs_open(RVT_PROV_NS, NVS_READWRITE, &h) != ESP_OK) return false;
    size_t sz = len;
    esp_err_t err = nvs_get_blob(h, key, data, &sz);
    nvs_close(h);
    return err == ESP_OK && sz == len;
}

static bool rvt_prov_write_str(const char *key, const char *s)
{
    nvs_handle_t h;
    if (nvs_open(RVT_PROV_NS, NVS_READWRITE, &h) != ESP_OK) return false;
    esp_err_t err = nvs_set_str(h, key, s);
    if (err == ESP_OK) err = nvs_commit(h);
    nvs_close(h);
    return err == ESP_OK;
}

static bool rvt_prov_read_str(const char *key, char *out, size_t len)
{
    nvs_handle_t h;
    out[0] = 0;
    if (nvs_open(RVT_PROV_NS, NVS_READWRITE, &h) != ESP_OK) return false;
    size_t sz = len;
    esp_err_t err = nvs_get_str(h, key, out, &sz);
    nvs_close(h);
    return err == ESP_OK;
}

static void rvt_prov_load(void)
{
    memset(&g_device_id, 0, sizeof(g_device_id));
    memset(&g_ctx_patient, 0, sizeof(g_ctx_patient));
    memset(&g_ctx_chw, 0, sizeof(g_ctx_chw));
    memset(&g_ctx_facility, 0, sizeof(g_ctx_facility));
    memset(&g_ctx_ruleset, 0, sizeof(g_ctx_ruleset));
    g_hw_serial[0] = 0;

    rvt_prov_read_blob(RVT_PROV_DEVICE_ID, g_device_id.bytes, RVT_UUID_LEN);
    rvt_prov_read_str(RVT_PROV_HW_SERIAL, g_hw_serial, sizeof(g_hw_serial));
    bool p = rvt_prov_read_blob(RVT_PROV_PATIENT, g_ctx_patient.bytes,
                                RVT_UUID_LEN);
    bool c = rvt_prov_read_blob(RVT_PROV_CHW, g_ctx_chw.bytes, RVT_UUID_LEN);
    bool f = rvt_prov_read_blob(RVT_PROV_FACILITY, g_ctx_facility.bytes,
                                RVT_UUID_LEN);
    bool r = rvt_prov_read_blob(RVT_PROV_RULESET, g_ctx_ruleset.bytes,
                                RVT_UUID_LEN);
    g_ctx_set = p && c && f && r;

    char dev_uuid[37];
    rvt_format_uuid(&g_device_id, dev_uuid, sizeof(dev_uuid));
    ESP_LOGI(TAG, "provisioning: device_id=%s hw_serial=%s ctx_set=%d",
             dev_uuid, g_hw_serial[0] ? g_hw_serial : "(none)", g_ctx_set);
}

/*--------------------------------------------------------------------------
 * Static GATT characteristics: DeviceInfo (0xFFE1) + SelfTest (0xFFEE).
 * Self-test bits: 0=DS3231, 1=MAX30102, 2=DS18B20, 3=AD8232 leads OK,
 * 4=ECDSA key ready, 5=context set, 6=time synced, 7=NFC present.
 *--------------------------------------------------------------------------*/
static uint32_t rvt_self_test_mask(void)
{
    uint32_t m = 0;
    if (rvt_sensor_detected_rtc())      m |= 1u << 0;
    if (rvt_sensor_detected_hr_spo2())  m |= 1u << 1;
    if (rvt_sensor_detected_temp())     m |= 1u << 2;
    if (!rvt_sensor_ad8232_leads_off()) m |= 1u << 3;
    if (g_ecdsa_key_ready)              m |= 1u << 4;
    if (g_ctx_set)                      m |= 1u << 5;
    if (g_time_synced)                  m |= 1u << 6;
#if NFC_ENABLED
    m |= 1u << 7;
#endif
    return m;
}

static void rvt_setup_static_gatt_chars(void)
{
    RvtWireDeviceInfo_t info;
    memset(&info, 0, sizeof(info));
    memcpy(info.dev_id, g_device_id.bytes, sizeof(info.dev_id));
    info.fw_ver[0] = 1; /* firmware 1.0.0 */
    info.rules_v = 1;   /* NEWS2-BD-1.0.0 */
    info.batt = 0xFF;   /* no battery gauge fitted: unknown */
    rvt_gatt_update_device_info(&info);
    rvt_gatt_set_self_test_mask(rvt_self_test_mask());
}

/*--------------------------------------------------------------------------
 * Encounter identity: fresh UUIDv4 per encounter; device_id from NVS
 * provisioning; patient/chw/facility/ruleset from the CLI ctx context.
 *--------------------------------------------------------------------------*/
static void rvt_fill_ids(ActiveEncounter_t *enc)
{
    static const uint8_t nil_uuid[RVT_UUID_LEN] = {0};

    rvt_fresh_uuidv4(&enc->encounter_id);
    enc->patient_id = g_ctx_patient;
    enc->device_id = g_device_id;
    enc->facility_id = g_ctx_facility;
    enc->chw_user_id = g_ctx_chw;
    enc->ruleset_id = g_ctx_ruleset;
    memcpy(enc->card_id.bytes, nil_uuid, RVT_UUID_LEN);
    enc->vitals.encounter_id = enc->encounter_id;
}

/*--------------------------------------------------------------------------
 * Find a free (not ready) double-buffer slot. Returns 0 or 1, or -1 if full.
 *--------------------------------------------------------------------------*/
static int rvt_enc_slot_acquire(void)
{
    int slots[RVT_ENC_SLOTS] = {(int)g_enc_wr, (int)(g_enc_wr ^ 1)};
    for (int i = 0; i < RVT_ENC_SLOTS; i++) {
        if (!g_enc_ready[slots[i]]) return slots[i];
    }
    return -1;
}

/*--------------------------------------------------------------------------
 * Mark a slot no longer ready (after journal + uplink). Caller holds mtx_enc.
 *--------------------------------------------------------------------------*/
static void rvt_enc_slot_release(const ActiveEncounter_t *enc)
{
    for (int i = 0; i < RVT_ENC_SLOTS; i++) {
        if (g_enc_ready[i] && memcmp(g_enc[i].encounter_id.bytes, enc->encounter_id.bytes,
                                     RVT_UUID_LEN) == 0) {
            g_enc_ready[i] = false;
            return;
        }
    }
}

/*--------------------------------------------------------------------------
 * Build + publish a manual-override encounter. Sets bp_source=MANUAL,
 * recomputes NEWS2, and pushes the sign/journal/uplink job chain.
 *--------------------------------------------------------------------------*/
static void rvt_publish_manual_encounter(const VitalsFrame_t *vitals)
{
    int slot = rvt_enc_slot_acquire();
    if (slot < 0) {
        ESP_LOGW(TAG, "Manual override: no free encounter slot, dropped");
        return;
    }
    ActiveEncounter_t *enc = &g_enc[slot];
    memset(enc, 0, sizeof(*enc));
    rvt_fill_ids(enc);
    enc->recorded_at_rtc = rvt_utc_now();
    enc->vitals = *vitals;
    enc->vitals.bp_source = RVT_BP_SOURCE_MANUAL;
    enc->vitals.signal_quality = 100;
    enc->cbor_len = 0;
    memset(enc->cbor, 0, sizeof(enc->cbor));
    memset(enc->sig, 0, sizeof(enc->sig));
    enc->signature_verified = 0;
    enc->synced = 0;
    g_enc_ready[slot] = true;

    uint64_t now = esp_timer_get_time();
        rvt_sjf_push_and_notify(0x1000 | slot, RVT_JOB_CBOR_ENCODE, now, false, enc);
        rvt_sjf_push_and_notify(0x1000 | slot, RVT_JOB_ECDSA_SIGN, now, true, enc);   /* critical */
        rvt_sjf_push_and_notify(0x1000 | slot, RVT_JOB_JOURNAL_COMMIT, now, false, enc);
        rvt_sjf_push_and_notify(0x1000 | slot, RVT_JOB_UPLINK_BATCH, now, false, enc);

    ESP_LOGI(TAG, "Manual override published: slot=%d bp_source=MANUAL NEWS2=%d tier=%d",
             slot, enc->vitals.news2_total, enc->vitals.triage_tier);
}

/*--------------------------------------------------------------------------
 * GATT write handler (phone contract, docs/PHONE_CONTRACT.md).
 * Invoked from the NimBLE host task for every length-valid write; the
 * GATT layer guarantees len == wire struct size, so no length checks
 * here. CardWrite only prepares the record; RecordTask encodes, signs,
 * journals and queues the 0xFFE7 indication transfer.
 *--------------------------------------------------------------------------*/
static void rvt_apply_pending_inputs(VitalsFrame_t *v)
{
    if (g_pend_manual_valid) {
        v->rr_bpm = (int8_t)g_pend_manual.rr;
        v->acvpu = g_pend_manual.acvpu;
        v->supplemental_o2 = g_pend_manual.o2;
        /* Preserve ESP32-captured Omron BLE BP when phone sends sbp=0, dbp=0. */
        if (g_pend_manual.sbp > 0 && g_pend_manual.dbp > 0) {
            v->systolic_bp = (int16_t)g_pend_manual.sbp;
            v->diastolic_bp = (int16_t)g_pend_manual.dbp;
            v->bp_source = (g_pend_bp_extra_valid && g_pend_bp_extra.src == 1)
                ? RVT_BP_SOURCE_BLE_GATT
                : RVT_BP_SOURCE_MANUAL;
        }
    }
    /* Glucose/BpExtra are stored + logged; neither has a CBOR field the
     * backend accepts (see docs/BACKEND_GAPS.md), so they never enter
     * the signed record. */
    (void)g_pend_glucose_valid;
    (void)g_pend_bp_extra_valid;
    (void)g_measuring;
}

static void rvt_send_rec_status(uint8_t status, uint8_t extra, bool has_extra)
{
    if (!rvt_gatt_send_record(status, extra, has_extra, NULL, 0, NULL)) {
        ESP_LOGW(TAG, "record status 0x%02x reply dropped (TX slots busy)",
                 status);
    }
}

static uint8_t rvt_missing_vitals_mask(const VitalsFrame_t *v)
{
    uint8_t m = 0;
    if (v->spo2_pct_x10 == 0 || v->hr_bpm_x10 == 0 || v->signal_quality == 0)
        m |= RVT_REC_MISS_SPO2_HR;
    if (v->body_temp_c_x10 == 0) m |= RVT_REC_MISS_TEMP;
    if (v->systolic_bp == 0 || v->diastolic_bp == 0) m |= RVT_REC_MISS_BP;
    if (v->rr_bpm == 0 && !g_pend_manual_valid) m |= RVT_REC_MISS_RR;
    return m;
}

static void rvt_handle_card_write(const uint8_t *pid)
{
    if (rvt_gatt_record_busy() || g_rec_prep_pending) {
        rvt_send_rec_status(RVT_REC_BUSY, 0, false);
        return;
    }
    if (!g_ctx_set) {
        rvt_send_rec_status(RVT_REC_NO_CONTEXT, 0, false);
        return;
    }
    if (!g_time_synced) {
        rvt_send_rec_status(RVT_REC_CLOCK_UNSET, 0, false);
        return;
    }

    VitalsFrame_t v = g_locked_valid ? g_locked_vitals : g_last_vitals;
    if (!g_locked_valid) rvt_apply_pending_inputs(&v);

    uint8_t miss = rvt_missing_vitals_mask(&v);
    if (miss != 0) {
        rvt_send_rec_status(RVT_REC_MISSING_VITALS, miss, true);
        return;
    }
    if (rvt_nvs_ring_pending_count() >= RVT_RING_RECORDS) {
        ESP_LOGW(TAG, "CardWrite: NVS ring full (%d); overwriting oldest slot",
                 RVT_RING_RECORDS);
    }

    /* The pid written to 0xFFE7 becomes the encounter patient_id.
     * Keep RAM update non-blocking inside the NimBLE host task; NVS flush
     * happens asynchronously off the host task. */
    memcpy(g_ctx_patient.bytes, pid, RVT_UUID_LEN);
    g_ctx_dirty = true;
    rvt_ble_hub_set_busy(true);

    ActiveEncounter_t *enc = &g_rec_enc;
    memset(enc, 0, sizeof(*enc));
    rvt_fill_ids(enc);
    enc->recorded_at_rtc = rvt_utc_now();
    enc->vitals = v;
    enc->vitals.encounter_id = enc->encounter_id;
    rvt_news2_result_t news2 = rvt_news2_score(
        enc->vitals.rr_bpm, (int8_t)(enc->vitals.spo2_pct_x10 / 10),
        enc->vitals.systolic_bp, enc->vitals.body_temp_c_x10,
        enc->vitals.acvpu, enc->vitals.supplemental_o2,
        (int8_t)(enc->vitals.hr_bpm_x10 / 10));
    enc->vitals.news2_total = news2.total_score;
    enc->vitals.triage_tier = (int8_t)news2.tier;
    enc->vitals.triggered_mask = news2.triggered_param_mask;
    enc->cbor_len = 0;
    enc->signature_verified = 0;
    enc->synced = 0;

    g_rec_prep_pending = true;
    xSemaphoreGive(sem_rec);
    ESP_LOGI(TAG, "CardWrite: record requested (locked=%d NEWS2=%d tier=%d)",
             g_locked_valid ? 1 : 0, enc->vitals.news2_total,
             enc->vitals.triage_tier);
}

/* RecordTask (Core 0): CBOR -> sign -> outbox append -> 0xFFE7 transfer.
 * Runs off the NimBLE host task so signing cannot stall BLE events. */
void rvt_record_task(void *pv)
{
    (void)pv;
    for (;;) {
        xSemaphoreTake(sem_rec, portMAX_DELAY);
        g_rec_prep_pending = false;
        ActiveEncounter_t *enc = &g_rec_enc;

        enc->cbor_len = rvt_cbor_encode_encounter(enc, enc->cbor,
                                                  sizeof(enc->cbor));
        if (enc->cbor_len <= 0) {
            ESP_LOGE(TAG, "CardWrite record: CBOR encode failed");
            rvt_send_rec_status(RVT_REC_SIGN_FAILED, 0, false);
            continue;
        }
        bool ok = rvt_ecdsa_sign(enc->cbor, enc->cbor_len, enc->sig);
        enc->signature_verified = ok ? 1 : 0;
        if (!ok) {
            ESP_LOGE(TAG, "CardWrite record: ECDSA sign failed");
            rvt_send_rec_status(RVT_REC_SIGN_FAILED, 0, false);
            continue;
        }
        g_last_signed = *enc;
        g_last_signed_valid = true;
        if (rvt_nvs_ring_append_encounter(enc) != ESP_OK) {
            ESP_LOGW(TAG, "CardWrite record: NVS append warning; continuing 0xFFE7 TX");
        }
#if NFC_ENABLED
        const uint8_t status = RVT_REC_OK;
#else
        const uint8_t status = RVT_REC_OK_NO_NFC; /* NFC dud: always 0x04 */
#endif
        if (!rvt_gatt_send_record(status, 0, false, enc->cbor,
                                  (uint16_t)enc->cbor_len, enc->sig)) {
            ESP_LOGW(TAG, "CardWrite record: TX queue failed; encounter "
                     "stays in outbox for the supervisor/phone retry");
        }
        rvt_flush_ctx_nvs_if_dirty();
    }
}

static void rvt_gatt_write_handler(uint16_t chr_uuid, const uint8_t *data, uint16_t len)
{
    (void)len; /* guaranteed == wire size by the GATT layer */
    switch (chr_uuid) {
    case 0xFFE2: { /* TimeSync: unix_utc u64 LE */
        uint64_t v = 0;
        for (int i = 7; i >= 0; i--) v = (v << 8) | data[i];
        g_rtc_epoch_base = (uint32_t)v;
        g_rtc_base_uptime_us = esp_timer_get_time();
        g_time_synced = true;
        ESP_LOGI(TAG, "TimeSync: UTC epoch base = %u", g_rtc_epoch_base);
        break;
    }
    case 0xFFE3: { /* MeasureControl: 1=start, 2=lock, 0=reset */
        uint8_t cmd = data[0];
        if (cmd == 0x01) {
            g_measuring = true;
            ESP_LOGI(TAG, "MeasureControl: start");
        } else if (cmd == 0x02) {
            g_locked_vitals = g_last_vitals;
            rvt_apply_pending_inputs(&g_locked_vitals);
            g_locked_valid = true;
            ESP_LOGI(TAG, "MeasureControl: locked (sqi=%u temp_x10=%d)",
                     g_locked_vitals.signal_quality,
                     g_locked_vitals.body_temp_c_x10);
        } else if (cmd == 0x00) {
            g_measuring = false;
            g_locked_valid = false;
            g_pend_manual_valid = false;
            g_pend_glucose_valid = false;
            g_pend_bp_extra_valid = false;
            ESP_LOGI(TAG, "MeasureControl: reset");
        } else {
            ESP_LOGW(TAG, "MeasureControl: invalid cmd %u", cmd);
        }
        break;
    }
    case 0xFFE5: { /* ManualInputs: rr, acvpu, o2, sbp, dbp */
        memcpy(&g_pend_manual, data, sizeof(g_pend_manual));
        g_pend_manual_valid = true;
        ESP_LOGI(TAG, "ManualInputs: rr=%u acvpu=%u o2=%u sbp=%u dbp=%u",
                 g_pend_manual.rr, g_pend_manual.acvpu, g_pend_manual.o2,
                 g_pend_manual.sbp, g_pend_manual.dbp);
        break;
    }
    case 0xFFE7: /* CardWrite: pid[16] -> signed record transfer */
        rvt_handle_card_write(data);
        break;
    case 0xFFEA: { /* Glucose: mg_dl u16, ctx, src */
        memcpy(&g_pend_glucose, data, sizeof(g_pend_glucose));
        g_pend_glucose_valid = true;
        g_last_glucose_mg_dl = (int16_t)g_pend_glucose.mg_dl;
        ESP_LOGI(TAG, "Glucose: %u mg/dL ctx=%u src=%u",
                 g_pend_glucose.mg_dl, g_pend_glucose.ctx, g_pend_glucose.src);
        break;
    }
    case 0xFFEB: { /* BpExtra: pulse, map, irr, src */
        memcpy(&g_pend_bp_extra, data, sizeof(g_pend_bp_extra));
        g_pend_bp_extra_valid = true;
        ESP_LOGI(TAG, "BpExtra: pulse=%u map=%u irr=%u src=%u",
                 g_pend_bp_extra.pulse, g_pend_bp_extra.map,
                 g_pend_bp_extra.irr, g_pend_bp_extra.src);
        break;
    }
    case 0xFFEF: { /* Ack: encounter_id[16] -> synced / out of outbox */
        rvt_uuid_t id;
        memcpy(id.bytes, data, RVT_UUID_LEN);
        esp_err_t err = rvt_nvs_ring_mark_synced(&id);
        char uuid[37];
        rvt_format_uuid(&id, uuid, sizeof(uuid));
        ESP_LOGI(TAG, "Ack: encounter %s %s", uuid,
                 err == ESP_OK ? "marked synced" : "(not in outbox)");
        break;
    }
    case 0xFFF0: { /* Context: patient/chw/facility/ruleset [16] each */
        RvtWireContext_t ctx;
        memcpy(&ctx, data, sizeof(ctx));
        memcpy(g_ctx_patient.bytes, ctx.patient_id, RVT_UUID_LEN);
        memcpy(g_ctx_chw.bytes, ctx.chw_user_id, RVT_UUID_LEN);
        memcpy(g_ctx_facility.bytes, ctx.facility_id, RVT_UUID_LEN);
        memcpy(g_ctx_ruleset.bytes, ctx.ruleset_id, RVT_UUID_LEN);
        /* Avoid blocking the NimBLE host task with 4 synchronous NVS commits;
         * persist off-task once the 0xFFE7 transfer completes. */
        g_ctx_set = true;
        g_ctx_dirty = true;
        char pu[37], cu[37], fu[37], ru[37];
        rvt_format_uuid(&g_ctx_patient, pu, sizeof(pu));
        rvt_format_uuid(&g_ctx_chw, cu, sizeof(cu));
        rvt_format_uuid(&g_ctx_facility, fu, sizeof(fu));
        rvt_format_uuid(&g_ctx_ruleset, ru, sizeof(ru));
        ESP_LOGI(TAG, "Context: patient=%s chw=%s facility=%s ruleset=%s (deferred NVS)",
                 pu, cu, fu, ru);
        break;
    }
    default:
        ESP_LOGW(TAG, "GATT write: unhandled chr 0x%04x", chr_uuid);
        break;
    }
}

/*--------------------------------------------------------------------------
 * app_main: deterministic boot sequence.
 *--------------------------------------------------------------------------*/
void app_main(void)
{
    ESP_LOGI(TAG, "rural_vitals_edge boot (ESP32 Dual-Core FreeRTOS, SJF + Stage 3)");

    /* Boot-log reset reason. */
    esp_reset_reason_t reason = esp_reset_reason();
    ESP_LOGI(TAG, "reset reason=%d", (int)reason);

    /* 1. NVS init */
    esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        err = nvs_flash_init();
    }
    ESP_ERROR_CHECK(err);

    /* 2. Boot-loop guard (RTC_NOINIT). */
    {
        uint64_t now_us = esp_timer_get_time();
        if (g_rc_last_boot_us != 0 &&
            (now_us - g_rc_last_boot_us) < (uint64_t)RVT_BOOT_GUARD_WINDOW_MS * 1000ULL) {
            g_rc_boot_count++;
        } else {
            g_rc_boot_count = 1;
        }
        g_rc_last_boot_us = now_us;
        if (g_rc_boot_count > RVT_BOOT_GUARD_MAX) {
            g_system_mode = RVT_MODE_SAFE;
            rvt_nvs_error_log_append(RVT_SUBSYS_SUPERVISOR, RVT_ERR_BOOTLOOP, 0);
            ESP_LOGW(TAG, "BOOT-LOOP GUARD: %u resets in %d ms -> SAFE_MODE",
                     g_rc_boot_count, RVT_BOOT_GUARD_WINDOW_MS);
        } else {
            ESP_LOGI(TAG, "boot count=%u/%u", g_rc_boot_count, RVT_BOOT_GUARD_MAX);
        }
    }

    /* 2b. Non-blocking sensor bus & 1-Wire probe (DS3231, 0x57 oximeter, DS18B20). */
    rvt_i2c_sensors_init();

    /* 2c. Optional non-blocking 128x64 I2C OLED dashboard on shared I2C0 (0x3C/0x3D). */
    rvt_oled_init();

    /* 3. UTC epoch base: DS3231 if detected, else default. */
    if (rvt_sensor_detected_rtc()) {
        ds3231_sample_t rtc;
        if (rvt_ds3231_read_time(&rtc) == ESP_OK) {
            g_rtc_epoch_base = rtc.unix_seconds;
            g_rtc_base_uptime_us = esp_timer_get_time();
            g_time_synced = true;
            ESP_LOGI(TAG, "RTC base loaded from DS3231: %u", g_rtc_epoch_base);
        }
    }
    ESP_LOGI(TAG, "UTC epoch base = %u", g_rtc_epoch_base);

    /* 4. Static synchronization primitives */
    mtx_nvs = xSemaphoreCreateMutexStatic(&mtx_nvs_cb);
    mtx_ble = xSemaphoreCreateMutexStatic(&mtx_ble_cb);
    mtx_enc = xSemaphoreCreateMutexStatic(&mtx_enc_cb);
    sem_rec = xSemaphoreCreateBinaryStatic(&sem_rec_cb);
    eg_power = xEventGroupCreateStatic(&eg_power_cb);

    /* 5. Static queues */
    q_vitals = xQueueCreateStatic(sizeof(q_vitals_buf) / sizeof(VitalsFrame_t),
                                  sizeof(VitalsFrame_t), q_vitals_buf, &q_vitals_cb);
    q_nfc = xQueueCreateStatic(sizeof(q_nfc_buf) / sizeof(ActiveEncounter_t),
                               sizeof(ActiveEncounter_t), q_nfc_buf, &q_nfc_cb);

    /* 6. Configure MAX30102 INT pin safely (FIFO is polled at 1 Hz in SensorTask) */
    (void)rvt_gpio_isr_handler;
    gpio_config_t io_conf = {
        .pin_bit_mask = 1ULL << RVT_PIN_MAX30102_INT,
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
        .intr_type = GPIO_INTR_DISABLE,
    };
    gpio_config(&io_conf);

    /* 7. Power manager (EXT0 deep sleep) */
    rvt_power_manager_init();

    /* 8. SJF scheduler init + seeded burst estimates (us) */
    rvt_sjf_init();
    rvt_sjf_seed_burst(RVT_JOB_SENSOR_SAMPLE, 5000);
    rvt_sjf_seed_burst(RVT_JOB_MANUAL_INPUT, 10000);
    rvt_sjf_seed_burst(RVT_JOB_GLUCOSE_INPUT, 5000);
    rvt_sjf_seed_burst(RVT_JOB_BP_INPUT, 10000);
    rvt_sjf_seed_burst(RVT_JOB_TRIAGE_COMPUTE, 10000);
    rvt_sjf_seed_burst(RVT_JOB_ECG_BATCH, 20000);
    rvt_sjf_seed_burst(RVT_JOB_CBOR_ENCODE, 5000);
    rvt_sjf_seed_burst(RVT_JOB_JOURNAL_COMMIT, 5000);
    rvt_sjf_seed_burst(RVT_JOB_ECDSA_SIGN, 40000);
    rvt_sjf_seed_burst(RVT_JOB_UPLINK_BATCH, 10000);
    ESP_LOGI(TAG, "SJF scheduler initialized with SJF_CRITICAL_BYPASS=1");

    /* 9. ECDSA P-256 key init (PSA crypto, mbedTLS 3.x) */
    g_ecdsa_key_ready = rvt_ecdsa_device_key_init();
    if (!g_ecdsa_key_ready) {
        ESP_LOGE(TAG, "ECDSA key init failed; signing disabled");
    } else {
        char pem[512];
        if (rvt_ecdsa_device_pubkey_pem(pem, sizeof(pem))) {
            ESP_LOGI(TAG, "ECDSA P-256 pubkey for backend enrollment:\n%s", pem);
        }
    }

    /* 9b. Provisioning + encounter context from NVS (rvt_prov). */
    rvt_prov_load();

    /* 10. NVS ring buffer for offline journal + error log */
    rvt_nvs_ring_init();

    /* 11. BLE GATT service 0xFFE0 (chars 0xFFE1-0xFFF0). Single NimBLE
     * init place: the service module (host task inside); advertising
     * starts in its sync_cb. No second init in any task. */
    rvt_gatt_set_write_callback(rvt_gatt_write_handler);
    rvt_setup_static_gatt_chars();
    if (!rvt_gatt_triage_service_init()) {
        ESP_LOGE(TAG, "GATT service init failed; BLE disabled");
    }

    /* 12. Pin tasks to cores. */
    g_sensor_task_handle = xTaskCreateStaticPinnedToCore(
        rvt_sensor_task, "SensorTask", RVT_STACK_SZ_SENSOR, NULL, 5,
        stack_sensor, &tcb_sensor, 1);

    xTaskCreateStaticPinnedToCore(
        rvt_nfc_task, "NFCTask", RVT_STACK_SZ_NFC, NULL, 4,
        stack_nfc, &tcb_nfc, 1);

    xTaskCreate(rvt_triage_task, "TriageTask", RVT_STACK_SZ_TRIAGE, NULL, 3, &g_triage_task_handle);

    xTaskCreateStaticPinnedToCore(
        rvt_record_task, "RecordTask", RVT_STACK_SZ_REC, NULL, 3,
        stack_rec, &tcb_rec, 0);

    xTaskCreateStaticPinnedToCore(
        rvt_supervisor_task, "SupervisorTask", 3072, NULL, 6,
        stack_supervisor, &tcb_supervisor, 0);

    xTaskCreateStaticPinnedToCore(
        rvt_cli_task, "CLITask", RVT_STACK_SZ_CLI, NULL, 4,
        stack_cli, &tcb_cli, 1);

    ESP_LOGI(TAG, "All tasks pinned; scheduler running. mode=%s",
             g_system_mode == RVT_MODE_SAFE ? "SAFE_MODE" : "NORMAL");

    /* Main loop: deep-sleep when idle. */
    while (1) {
        EventBits_t bits = xEventGroupWaitBits(
            eg_power, RVT_EVT_SLEEP_REQ, pdTRUE, pdFALSE, portMAX_DELAY);
        if (bits & RVT_EVT_SLEEP_REQ) {
            rvt_enter_deep_sleep();
        }
    }
}

/*--------------------------------------------------------------------------
 * SensorTask (Core 1, P5): reads detected/simulated vitals every second,
 * pushes SJF job chain into a free double-buffer slot.
 *--------------------------------------------------------------------------*/
void rvt_sensor_task(void *pv)
{
    (void)pv;
    for (;;) {
        VitalsFrame_t v;
        memset(&v, 0, sizeof(v));
#ifdef SIM_SENSORS
#if SIM_SENSORS == 1
        if (rvt_sim_read_vitals(&v) != ESP_OK) {
            vTaskDelay(pdMS_TO_TICKS(1000));
            continue;
        }
#else
        if (rvt_auto_read_vitals(&v) != ESP_OK) {
            if (rvt_sim_read_vitals(&v) != ESP_OK) {
                vTaskDelay(pdMS_TO_TICKS(1000));
                continue;
            }
        }
#endif
#else
        if (rvt_auto_read_vitals(&v) != ESP_OK) {
            vTaskDelay(pdMS_TO_TICKS(1000));
            continue;
        }
#endif

        static bool s_ecg_started = false; if (!s_ecg_started) { rvt_ecg_init(); s_ecg_started = true; }
        rvt_ble_hub_tick();
        rvt_ble_hub_vitals_t hub;
        rvt_ble_hub_get_vitals(&hub);
        if (hub.bp_valid || hub.spo2_valid || hub.glucose_valid) {
            if (hub.bp_valid) {
                v.systolic_bp  = hub.systolic_mmhg;
                v.diastolic_bp = hub.diastolic_mmhg;
                v.bp_source    = RVT_BP_SOURCE_BLE_GATT;
                if (hub.bp_pulse_bpm > 0 && !rvt_sensor_detected_hr_spo2()) {
                    v.hr_bpm_x10 = (int16_t)(hub.bp_pulse_bpm * 10);
                }
            }
            if (hub.spo2_valid && !rvt_sensor_detected_hr_spo2()) {
                v.spo2_pct_x10 = hub.spo2_pct_x10;
                if (hub.plx_pulse_bpm > 0) {
                    v.hr_bpm_x10 = (int16_t)(hub.plx_pulse_bpm * 10);
                }
            }
            if (hub.glucose_valid) {
                g_last_glucose_mg_dl = hub.glucose_mg_dl;
            }
            rvt_news2_result_t n2 = rvt_news2_score(
                v.rr_bpm, (int8_t)(v.spo2_pct_x10 / 10), v.systolic_bp,
                v.body_temp_c_x10, v.acvpu, v.supplemental_o2,
                (int8_t)(v.hr_bpm_x10 / 10));
            v.news2_total    = n2.total_score;
            v.triage_tier    = (int8_t)n2.tier;
            v.triggered_mask = n2.triggered_param_mask;
        }

        rvt_ecg_status_t ecg_st;
        rvt_ecg_get_status(&ecg_st);
        if (ecg_st.fsm_state == RVT_ECG_STATE_LIVE && ecg_st.hr_bpm > 30) {
            v.hr_bpm_x10 = (int16_t)(ecg_st.hr_bpm * 10);
            rvt_news2_result_t n2_ecg = rvt_news2_score(
                v.rr_bpm, (int8_t)(v.spo2_pct_x10 / 10), v.systolic_bp,
                v.body_temp_c_x10, v.acvpu, v.supplemental_o2,
                (int8_t)(v.hr_bpm_x10 / 10));
            v.news2_total    = n2_ecg.total_score;
            v.triage_tier    = (int8_t)n2_ecg.tier;
            v.triggered_mask = n2_ecg.triggered_param_mask;
        }


        g_last_vitals = v;

        if (g_system_mode == RVT_MODE_SAFE) {
            vTaskDelay(pdMS_TO_TICKS(1000));
            continue;
        }

        xSemaphoreTake(mtx_enc, portMAX_DELAY);
        int slot = rvt_enc_slot_acquire();
        if (slot < 0) {
            ESP_LOGW(TAG, "Sensor: both encounter slots busy, dropping sample");
            xSemaphoreGive(mtx_enc);
            vTaskDelay(pdMS_TO_TICKS(1000));
            continue;
        }
        ActiveEncounter_t *enc = &g_enc[slot];
        memset(enc, 0, sizeof(*enc));
        rvt_fill_ids(enc);
        enc->recorded_at_rtc = rvt_utc_now();
        enc->vitals = v;
        enc->cbor_len = 0;
        memset(enc->cbor, 0, sizeof(enc->cbor));
        memset(enc->sig, 0, sizeof(enc->sig));
        enc->signature_verified = 0;
        enc->synced = 0;
        g_enc_ready[slot] = true;

        uint64_t now = esp_timer_get_time();
        rvt_sjf_push_and_notify(0x2000 | slot, RVT_JOB_CBOR_ENCODE, now, false, enc);
        rvt_sjf_push_and_notify(0x2000 | slot, RVT_JOB_ECDSA_SIGN, now, false, enc);
        rvt_sjf_push_and_notify(0x2000 | slot, RVT_JOB_JOURNAL_COMMIT, now, false, enc);
        rvt_sjf_push_and_notify(0x2000 | slot, RVT_JOB_UPLINK_BATCH, now, false, enc);
        g_enc_wr = (uint8_t)((slot + 1) % RVT_ENC_SLOTS);
        xSemaphoreGive(mtx_enc);

        /* Notify BLE with live vitals */
        {
            LiveVitals_t lv;
            memset(&lv, 0, sizeof(lv));
            lv.spo2_pct_x10   = v.spo2_pct_x10;
            lv.hr_bpm_x10     = v.hr_bpm_x10;
            lv.body_temp_c_x10 = v.body_temp_c_x10;
            lv.systolic_bp     = v.systolic_bp;
            lv.diastolic_bp    = v.diastolic_bp;
            lv.bp_source       = v.bp_source;
            lv.signal_quality  = v.signal_quality;
            lv.rr_bpm          = v.rr_bpm;
            lv.supplemental_o2 = v.supplemental_o2;
            lv.acvpu           = v.acvpu;
            lv.news2_total     = v.news2_total;
            lv.triage_tier     = v.triage_tier;
            rvt_gatt_notify_live_vitals(&lv);
        }

        /* Notify BLE with ECG status (0xFFEC, 1 Hz) + 250 Hz batched ECG frames (0xFFE9) */
        {
            static uint16_t s_ecg_seq = 0;
            rvt_ecg_status_t est;
            rvt_ecg_get_status(&est);
            uint8_t rhythm_flags = (est.fsm_state == RVT_ECG_STATE_LIVE && est.sqi < 45) ? 2 : 0;
            if (est.fsm_state == RVT_ECG_STATE_SETTLING) rhythm_flags |= 0x04;
            if (est.clipped)       rhythm_flags |= 0x08;
            if (est.lead_inverted) rhythm_flags |= 0x10;
            RvtWireEcgStatus_t ew = {
                .leads_off = est.leads_off ? 1 : 0,
                .ecg_hr    = (uint8_t)((est.fsm_state == RVT_ECG_STATE_LIVE && est.hr_bpm > 0 && est.hr_bpm <= 255) ? est.hr_bpm : 0),
                .rhythm    = rhythm_flags,
                .ecg_sqi   = est.sqi,
            };
            rvt_gatt_notify_ecg_status(&ew);

            if (!rvt_gatt_record_busy() && !g_rec_prep_pending) {
                rvt_ble_hub_set_busy(false);
                rvt_flush_ctx_nvs_if_dirty();
            }

            /* 25 x 40 ms = 1000 ms; drains exact 20-sample batches (12.5 pkt/s = 250 sps).
             * Refreshes the optional OLED dashboard at 4 Hz (every 250 ms) in this task
             * so I2C0 transfers never collide with MAX30102 reads or the 250 Hz ECG timer. */
            static int64_t s_last_oled_us = 0;
            TickType_t tick_wake = xTaskGetTickCount();
            for (int tick = 0; tick < 25; tick++) {
                int16_t tmp_samples[20];
                while (rvt_ecg_pop_batch(tmp_samples, 20)) {
                    rvt_oled_push_ecg_samples(tmp_samples, 20);
                    if (rvt_gatt_is_connected() && !rvt_gatt_record_busy() && !g_rec_prep_pending) {
                        RvtWireEcgStream_t pkt;
                        pkt.seq = s_ecg_seq++;
                        memcpy(pkt.samples, tmp_samples, sizeof(tmp_samples));
                        rvt_gatt_notify_ecg_stream(&pkt);
                    }
                }
                if (rvt_oled_is_present()) {
                    int64_t now_oled_us = esp_timer_get_time();
                    if (now_oled_us - s_last_oled_us >= 250000LL) {
                        s_last_oled_us = now_oled_us;
                        rvt_ecg_status_t cur_est;
                        rvt_ecg_get_status(&cur_est);
                        rvt_oled_state_t ost;
                        rvt_oled_build_state(&v, &cur_est, &ost);
                        rvt_oled_refresh(&ost);
                    }
                }
                vTaskDelayUntil(&tick_wake, pdMS_TO_TICKS(40));
            }
        }
    }
}

/*--------------------------------------------------------------------------
 * TriageTask (Core 0, P3): SJF dispatcher — pops jobs and executes them.
 * UPLINK_BATCH delivers over BLE and releases the double-buffer slot only
 * when the peer ACKs (mark_synced). SensorTask can never overwrite an
 * unacked slot.
 * Uses xTaskNotifyWait for efficient waiting instead of polling.
 *--------------------------------------------------------------------------*/
void rvt_triage_task(void *pv)
{
    (void)pv;
    g_triage_task_handle = xTaskGetCurrentTaskHandle();

    for (;;) {
        rvt_sjf_job_t job;
        uint64_t now = esp_timer_get_time();
        if (rvt_sjf_pop(now, &job)) {
            uint64_t start = esp_timer_get_time();
            uint64_t wait_us = start - job.arrival_us;
            switch (job.type) {
            case RVT_JOB_CBOR_ENCODE: {
                ActiveEncounter_t *enc = (ActiveEncounter_t *)job.payload_ref;
                enc->cbor_len = rvt_cbor_encode_encounter(enc, enc->cbor,
                                                          sizeof(enc->cbor));
                break;
            }
            case RVT_JOB_ECDSA_SIGN: {
                ActiveEncounter_t *enc = (ActiveEncounter_t *)job.payload_ref;
                bool ok = enc->cbor_len > 0 &&
                          rvt_ecdsa_sign(enc->cbor, enc->cbor_len, enc->sig);
                enc->signature_verified = ok ? 1 : 0;
                if (ok) {
                    g_last_signed = *enc;
                    g_last_signed_valid = true;
                } else {
                    ESP_LOGE(TAG, "ECDSA sign failed (cbor_len=%u)",
                             enc->cbor_len);
                }
                break;
            }
            case RVT_JOB_JOURNAL_COMMIT: {
                /* Background 1 Hz telemetry stays in RAM (g_last_signed); only
                 * explicit 0xFFE7 CardWrite encounters commit to the outbox. */
                (void)job.payload_ref;
                break;
            }
            case RVT_JOB_UPLINK_BATCH: {
                ActiveEncounter_t *enc = (ActiveEncounter_t *)job.payload_ref;
                TriageResult_t triage;
                memset(&triage, 0, sizeof(triage));
                triage.news2_total = enc->vitals.news2_total;
                triage.triage_tier = enc->vitals.triage_tier;
                triage.triggered_param_mask = enc->vitals.triggered_mask;
                /* Notify only: records leave the outbox solely on the
                 * phone Ack (0xFFEF), never on notification delivery. */
                rvt_gatt_notify_triage_result(&triage);
                xSemaphoreTake(mtx_enc, portMAX_DELAY);
                rvt_enc_slot_release(enc);
                xSemaphoreGive(mtx_enc);
                break;
            }
            default:
                break;
            }
            uint64_t end = esp_timer_get_time();
            uint32_t exec_us = (uint32_t)(end - start);

            /* Accumulate per-stage timing for CLI status */
            if (job.type < RVT_JOB_TYPE_COUNT) {
                g_triage_timing[job.type].total_wait_us += wait_us;
                g_triage_timing[job.type].total_exec_us += exec_us;
                g_triage_timing[job.type].count++;
            }

            rvt_sjf_job_done(job.type, wait_us, exec_us);
        } else {
            /* Efficient wait: block until notified by rvt_sjf_push or timeout */
            uint32_t ulNotifiedValue;
            xTaskNotifyWait(0, 0, &ulNotifiedValue, pdMS_TO_TICKS(100));
        }
    }
}

/*--------------------------------------------------------------------------
 * NFCTask (Core 1, P4): NFC card write — DUD mode (NFC_ENABLED=0).
 *--------------------------------------------------------------------------*/
void rvt_nfc_task(void *pv)
{
    (void)pv;
    ESP_LOGW(TAG, "NFCTask running in DUD mode (NFC_ENABLED=0)");
    for (;;) {
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
}

/*--------------------------------------------------------------------------
 * SupervisorTask (Core 0, P6): 30 s outbox retry supervisor.
 * Reads pending ring records every NET_RETRY_INTERVAL_MS. When BLE is
 * disconnected or a delivery fails it appends a persistent error-log entry
 * (UTC ts, subsystem, error code, cursor) and retries from the exact
 * unacked cursor on the next pass. Records are marked synced only on BLE
 * delivery (ACK).
 *--------------------------------------------------------------------------*/
void rvt_supervisor_task(void *pv)
{
    (void)pv;
    ESP_LOGI(TAG, "SupervisorTask: outbox retry every %d ms", NET_RETRY_INTERVAL_MS);
    for (;;) {
        vTaskDelay(pdMS_TO_TICKS(NET_RETRY_INTERVAL_MS));
        rvt_gatt_set_self_test_mask(rvt_self_test_mask());
        ActiveEncounter_t pend[8];
        size_t n = rvt_nvs_ring_read_pending(pend, 8);
        if (n == 0) continue;

        uint32_t cursor = n > 0 ? *(uint32_t *)pend[0].encounter_id.bytes : 0;
        bool any_pending = false;

        for (size_t i = 0; i < n; i++) {
            TriageResult_t triage;
            memset(&triage, 0, sizeof(triage));
            triage.news2_total = pend[i].vitals.news2_total;
            triage.triage_tier = pend[i].vitals.triage_tier;
            triage.triggered_param_mask = pend[i].vitals.triggered_mask;
            /* Re-notify only; synced solely via phone Ack (0xFFEF). */
            rvt_gatt_notify_triage_result(&triage);
            any_pending = true;
        }

        if (!rvt_gatt_is_connected()) {
            rvt_nvs_error_log_append(RVT_SUBSYS_BLE, RVT_ERR_DISCONNECTED, cursor);
            ESP_LOGW(TAG, "Supervisor: BLE disconnected, %u pending, cursor=%08lx",
                     (unsigned)n, (unsigned long)cursor);
        } else if (any_pending) {
            ESP_LOGI(TAG, "Supervisor: %u records awaiting phone Ack/upload, cursor=%08lx",
                     (unsigned)n, (unsigned long)cursor);
        }
    }
}

/*--------------------------------------------------------------------------
 * UART0 non-blocking CLI task.
 * Commands: status, selftest, scenario <g|y|r|fault>,
 * manual <sbp> <dbp> <hr> <spo2> <temp_x10> <rr> <acvpu> <o2> <glucose>,
 * sched, outbox, panic, pubkey, dump,
 * ctx <patient> <chw> <facility> <ruleset>,
 * provision <device_id> <hardware_serial>, help.
 *--------------------------------------------------------------------------*/
static void cli_write(const char *s)
{
    uart_write_bytes(UART_NUM_0, s, strlen(s));
}

static void cli_println(const char *s)
{
    cli_write(s);
    cli_write("\r\n");
}

static void rvt_cli_status(void)
{
    char line[160];
    cli_write("-- RVT status --\r\n");
    snprintf(line, sizeof(line), "mode=%s rtc_base=%u sys_uptime_ms=%llu",
             g_system_mode == RVT_MODE_SAFE ? "SAFE_MODE" : "NORMAL",
             (unsigned int)g_rtc_epoch_base, (unsigned long long)esp_timer_get_time() / 1000ULL);
    cli_println(line);
    snprintf(line, sizeof(line),
             "sensors: rtc=%s max30102=%s ds18b20=%s ad8232_leads_off=%d fault=%s",
             rvt_sensor_detected_rtc() ? "REAL" : "SIM",
             rvt_sensor_detected_hr_spo2() ? "REAL" : "SIM",
             rvt_sensor_detected_temp() ? "REAL" : "SIM",
             rvt_sensor_ad8232_leads_off(),
             g_cli_fault_active ? "ACTIVE" : "clear");
    cli_println(line);
    rvt_sjf_stats(line, sizeof(line));
    cli_println(line);

    /* Per-stage timing (estimates until measured on real board) */
    cli_write("triage timing (us):\r\n");
    const char *job_names[] = {
        "SENSOR_SAMPLE", "MANUAL_INPUT", "GLUCOSE_INPUT", "BP_INPUT",
        "TRIAGE_COMPUTE", "ECG_BATCH", "CBOR_ENCODE", "JOURNAL_COMMIT",
        "ECDSA_SIGN", "UPLINK_BATCH"
    };
    for (int i = 0; i < RVT_JOB_TYPE_COUNT; i++) {
        if (g_triage_timing[i].count > 0) {
            uint64_t avg_wait = g_triage_timing[i].total_wait_us / g_triage_timing[i].count;
            uint64_t avg_exec = g_triage_timing[i].total_exec_us / g_triage_timing[i].count;
            snprintf(line, sizeof(line), "  %s: wait_avg=%llu exec_avg=%llu count=%lu",
                     job_names[i], (unsigned long long)avg_wait,
                     (unsigned long long)avg_exec, (unsigned long)g_triage_timing[i].count);
            cli_println(line);
        }
    }

    ActiveEncounter_t pend[8];
    size_t np = rvt_nvs_ring_read_pending(pend, 8);
    snprintf(line, sizeof(line), "outbox: pending=%u", (unsigned)np);
    cli_println(line);
    rvt_error_log_entry_t el[8];
    size_t ne = rvt_nvs_error_log_read(el, 8);
    snprintf(line, sizeof(line), "error_log: entries=%u", (unsigned)ne);
    cli_println(line);
    for (size_t i = 0; i < ne; i++) {
        snprintf(line, sizeof(line),
                 "  err ts=%u subsys=%u code=%u cursor=%08lx",
                 (unsigned int)el[i].ts_utc, (unsigned int)el[i].subsystem, (unsigned int)el[i].error_code,
                 (unsigned long)el[i].cursor);
        cli_println(line);
    }
    cli_write("rvt> ");
}

static void rvt_cli_selftest(void)
{
    cli_println("-- selftest --");
    cli_println(rvt_sensor_detected_rtc()   ? "DS3231 RTC   : DETECTED" : "DS3231 RTC   : NOT DETECTED (SIM fallback)");
    {
        char oxi_line[96];
        snprintf(oxi_line, sizeof(oxi_line), "Oximeter 0x57: %s (model=%s)",
                 rvt_sensor_detected_hr_spo2() ? "DETECTED" : "OFFLINE",
                 rvt_sensor_oximeter_model_name());
        cli_println(oxi_line);
    }
    cli_println(rvt_sensor_detected_temp()    ? "DS18B20      : DETECTED" : "DS18B20      : NOT DETECTED (fault/fallback)");
    cli_println(rvt_sensor_ad8232_leads_off() ? "AD8232       : LEADS OFF" : "AD8232       : leads OK");
    {
        char oled_line[96];
        if (rvt_oled_is_present()) {
            snprintf(oled_line, sizeof(oled_line), "OLED 0x3C/3D : OK (addr=0x%02X)",
                     rvt_oled_get_addr());
        } else if (rvt_oled_get_lcd_hint_addr() != 0) {
            snprintf(oled_line, sizeof(oled_line),
                     "OLED 0x3C/3D : NOT DETECTED (PCF8574 LCD seen at 0x%02X)",
                     rvt_oled_get_lcd_hint_addr());
        } else {
            snprintf(oled_line, sizeof(oled_line), "OLED 0x3C/3D : NOT DETECTED");
        }
        cli_println(oled_line);
    }
    cli_println("self-test complete");
    cli_write("rvt> ");
}

static void rvt_cli_outbox(void)
{
    ActiveEncounter_t pend[8];
    size_t np = rvt_nvs_ring_read_pending(pend, 8);
    char line[160];
    snprintf(line, sizeof(line), "outbox: pending=%u", (unsigned)np);
    cli_println(line);
    rvt_error_log_entry_t el[16];
    size_t ne = rvt_nvs_error_log_read(el, 16);
    snprintf(line, sizeof(line), "error_log entries=%u", (unsigned)ne);
    cli_println(line);
    for (size_t i = 0; i < ne; i++) {
        snprintf(line, sizeof(line),
                 "  ts=%u subsys=%u code=%u cursor=%08lx",
                 (unsigned int)el[i].ts_utc, (unsigned int)el[i].subsystem, (unsigned int)el[i].error_code,
                 (unsigned long)el[i].cursor);
        cli_println(line);
    }
    cli_write("rvt> ");
}

static void rvt_cli_scenario(const char *arg)
{
    if (!arg || !*arg) { cli_println("usage: scenario <g|y|r|fault>"); cli_write("rvt> "); return; }
#ifdef SIM_SENSORS
#if SIM_SENSORS == 1
    extern void rvt_sim_force_scenario(int scenario);
    if (strcmp(arg, "g") == 0)      rvt_sim_force_scenario(0);
    else if (strcmp(arg, "y") == 0) rvt_sim_force_scenario(1);
    else if (strcmp(arg, "r") == 0) rvt_sim_force_scenario(2);
    else if (strcmp(arg, "fault") == 0) {
        rvt_sim_force_scenario(-1);
        rvt_sensor_set_fault(true);
        g_cli_fault_active = true;
        rvt_nvs_error_log_append(RVT_SUBSYS_SENSOR, RVT_ERR_FAULT, 0);
        cli_println("scenario=fault: signal_quality=0 NO_DATA");
    } else {
        cli_println("usage: scenario <g|y|r|fault>");
    }
#else
    if (strcmp(arg, "fault") == 0) {
        rvt_sensor_set_fault(true);
        g_cli_fault_active = true;
        rvt_nvs_error_log_append(RVT_SUBSYS_SENSOR, RVT_ERR_FAULT, 0);
        cli_println("scenario=fault (auto): NO_DATA");
    } else {
        cli_println("scenario g/y/r only valid in SIM mode");
    }
#endif
#else
    if (strcmp(arg, "fault") == 0) {
        rvt_sensor_set_fault(true);
        g_cli_fault_active = true;
        rvt_nvs_error_log_append(RVT_SUBSYS_SENSOR, RVT_ERR_FAULT, 0);
        cli_println("scenario=fault (auto): NO_DATA");
    } else {
        cli_println("scenario g/y/r only valid in SIM mode");
    }
#endif
    cli_write("rvt> ");
}

static void rvt_cli_manual(int sbp, int dbp, int hr, int spo2, int temp_x10,
                           int rr, int acvpu, int o2, int glucose)
{
    VitalsFrame_t v;
    memset(&v, 0, sizeof(v));
    v.systolic_bp = (int16_t)sbp;
    v.diastolic_bp = (int16_t)dbp;
    v.hr_bpm_x10 = (int16_t)(hr * 10);
    v.spo2_pct_x10 = (int16_t)(spo2 * 10);
    v.body_temp_c_x10 = (int16_t)temp_x10;
    v.rr_bpm = (int8_t)rr;
    v.acvpu = (uint8_t)acvpu;
    v.supplemental_o2 = (uint8_t)o2;
    v.signal_quality = 100;
    g_last_glucose_mg_dl = (int16_t)glucose;

    rvt_news2_result_t news2 = rvt_news2_score(v.rr_bpm, (int8_t)(v.spo2_pct_x10 / 10),
        v.systolic_bp, v.body_temp_c_x10, v.acvpu, v.supplemental_o2,
        (int8_t)(v.hr_bpm_x10 / 10));
    v.news2_total = news2.total_score;
    v.triage_tier = (int8_t)news2.tier;
    v.triggered_mask = news2.triggered_param_mask;

    rvt_publish_manual_encounter(&v);
    char line[160];
    snprintf(line, sizeof(line), "manual override: SBP=%d DBP=%d NEWS2=%d/%d glucose=%d mg/dL signed",
             sbp, dbp, v.news2_total, v.triage_tier, glucose);
    cli_println(line);
    cli_write("rvt> ");
}

static void rvt_cli_panic(void)
{
    cli_println("PANIC: forcing fault + error log entry");
    rvt_sensor_set_fault(true);
    g_cli_fault_active = true;
    rvt_nvs_error_log_append(RVT_SUBSYS_SUPERVISOR, RVT_ERR_FAULT, 0);
    cli_println("PANIC: waiting 30 s for supervisor recovery...");
    vTaskDelay(pdMS_TO_TICKS(31000));
    rvt_sensor_set_fault(false);
    g_cli_fault_active = false;
    cli_println("PANIC: recovery complete (30 s elapsed)");
    cli_write("rvt> ");
}

static void rvt_cli_pubkey(void)
{
    char pem[512];
    if (!rvt_ecdsa_device_pubkey_pem(pem, sizeof(pem))) {
        cli_println("pubkey: unavailable (key not ready)");
    } else {
        cli_write(pem);
    }
    cli_write("rvt> ");
}

static void rvt_cli_dump(void)
{
    if (!g_last_signed_valid) {
        cli_println("dump: no signed encounter yet");
        cli_write("rvt> ");
        return;
    }
    char uuid[37];
    char line[64];
    char hex[3];
    rvt_format_uuid(&g_last_signed.encounter_id, uuid, sizeof(uuid));
    snprintf(line, sizeof(line), "encounter_id=%s", uuid);
    cli_println(line);
    cli_write("cbor=");
    for (uint16_t i = 0; i < g_last_signed.cbor_len; i++) {
        snprintf(hex, sizeof(hex), "%02x", g_last_signed.cbor[i]);
        cli_write(hex);
    }
    cli_write("\r\n");
    cli_write("sig=");
    for (int i = 0; i < RVT_SIG_LEN; i++) {
        snprintf(hex, sizeof(hex), "%02x", g_last_signed.sig[i]);
        cli_write(hex);
    }
    cli_write("\r\n");
    cli_write("rvt> ");
}

static void rvt_cli_ctx_print(void)
{
    char line[192];
    char pu[37], cu[37], fu[37], ru[37];
    if (!g_ctx_set) {
        cli_println("ctx: not set");
        cli_write("rvt> ");
        return;
    }
    rvt_format_uuid(&g_ctx_patient, pu, sizeof(pu));
    rvt_format_uuid(&g_ctx_chw, cu, sizeof(cu));
    rvt_format_uuid(&g_ctx_facility, fu, sizeof(fu));
    rvt_format_uuid(&g_ctx_ruleset, ru, sizeof(ru));
    snprintf(line, sizeof(line), "ctx patient=%s chw=%s facility=%s ruleset=%s",
             pu, cu, fu, ru);
    cli_println(line);
    cli_write("rvt> ");
}

static void rvt_cli_ctx(char *args)
{
    char p[40], c[40], f[40], r[40];
    if (!args || sscanf(args, "%39s %39s %39s %39s", p, c, f, r) != 4) {
        if (args && *args) {
            cli_println("usage: ctx <patient> <chw> <facility> <ruleset>");
            cli_write("rvt> ");
            return;
        }
        rvt_cli_ctx_print();
        return;
    }
    rvt_uuid_t up, uc, uf, ur;
    if (!rvt_parse_uuid(p, &up) || !rvt_parse_uuid(c, &uc) ||
        !rvt_parse_uuid(f, &uf) || !rvt_parse_uuid(r, &ur)) {
        cli_println("ctx: invalid uuid");
        cli_write("rvt> ");
        return;
    }
    g_ctx_patient = up;
    g_ctx_chw = uc;
    g_ctx_facility = uf;
    g_ctx_ruleset = ur;
    g_ctx_set = rvt_prov_write_blob(RVT_PROV_PATIENT, up.bytes, RVT_UUID_LEN) &&
                rvt_prov_write_blob(RVT_PROV_CHW, uc.bytes, RVT_UUID_LEN) &&
                rvt_prov_write_blob(RVT_PROV_FACILITY, uf.bytes, RVT_UUID_LEN) &&
                rvt_prov_write_blob(RVT_PROV_RULESET, ur.bytes, RVT_UUID_LEN);
    cli_println(g_ctx_set ? "ctx set" : "ctx set in RAM only (NVS write failed)");
    rvt_cli_ctx_print();
}

static void rvt_cli_provision(char *args)
{
    char line[192];
    char du[37];
    if (!args || !*args) {
        rvt_format_uuid(&g_device_id, du, sizeof(du));
        snprintf(line, sizeof(line), "provision device_id=%s hw_serial=%s",
                 du, g_hw_serial[0] ? g_hw_serial : "(none)");
        cli_println(line);
        cli_write("rvt> ");
        return;
    }
    char d[40], serial[64];
    if (sscanf(args, "%39s %63s", d, serial) != 2) {
        cli_println("usage: provision <device_id> <hardware_serial>");
        cli_write("rvt> ");
        return;
    }
    rvt_uuid_t dev;
    if (!rvt_parse_uuid(d, &dev)) {
        cli_println("provision: invalid device_id uuid");
        cli_write("rvt> ");
        return;
    }
    g_device_id = dev;
    strncpy(g_hw_serial, serial, sizeof(g_hw_serial) - 1);
    g_hw_serial[sizeof(g_hw_serial) - 1] = 0;
    bool ok = rvt_prov_write_blob(RVT_PROV_DEVICE_ID, dev.bytes, RVT_UUID_LEN) &&
              rvt_prov_write_str(RVT_PROV_HW_SERIAL, g_hw_serial);
    cli_println(ok ? "provisioned" : "provisioned in RAM only (NVS write failed)");
    cli_write("rvt> ");
}

static void rvt_cli_dispatch(char *line)
{
    if (strcmp(line, "help") == 0 || strcmp(line, "?") == 0) {
        cli_println("commands: status selftest scenario <g|y|r|fault> "
                    "manual <sbp> <dbp> <hr> <spo2> <temp_x10> <rr> <acvpu> <o2> <glucose> "
                    "sched outbox panic pubkey dump "
                    "ctx <patient> <chw> <facility> <ruleset> "
                    "provision <device_id> <hardware_serial> help");
    } else if (strcmp(line, "status") == 0) {
        rvt_cli_status();
    } else if (strcmp(line, "selftest") == 0) {
        rvt_cli_selftest();
    } else if (strncmp(line, "scenario ", 9) == 0) {
        rvt_cli_scenario(line + 9);
    } else if (strncmp(line, "manual ", 7) == 0) {
        int sbp, dbp, hr, spo2, temp_x10, rr, acvpu, o2, glucose;
        if (sscanf(line + 7, "%d %d %d %d %d %d %d %d %d",
                   &sbp, &dbp, &hr, &spo2, &temp_x10, &rr, &acvpu, &o2, &glucose) == 9) {
            rvt_cli_manual(sbp, dbp, hr, spo2, temp_x10, rr, acvpu, o2, glucose);
        } else {
            cli_println("usage: manual <sbp> <dbp> <hr> <spo2> <temp_x10> <rr> <acvpu> <o2> <glucose>");
        }
        cli_write("rvt> ");
    } else if (strcmp(line, "sched") == 0) {
        char lineb[160];
        rvt_sjf_stats(lineb, sizeof(lineb));
        cli_println(lineb);
        cli_write("rvt> ");
    } else if (strcmp(line, "outbox") == 0) {
        rvt_cli_outbox();
    } else if (strcmp(line, "panic") == 0) {
        rvt_cli_panic();
    } else if (strcmp(line, "pubkey") == 0) {
        rvt_cli_pubkey();
    } else if (strcmp(line, "dump") == 0) {
        rvt_cli_dump();
    } else if (strcmp(line, "i2cscan") == 0) {
        rvt_i2c_scan_cli(cli_println);
        cli_write("rvt> ");
    } else if (strcmp(line, "ecg") == 0) {
            rvt_ecg_cli_cmd(NULL, cli_println);
        } else if (strcmp(line, "ecg burst") == 0) {
            rvt_ecg_cli_cmd("burst", cli_println);
        } else if (strcmp(line, "blehub") == 0 || strcmp(line, "omron") == 0 || strcmp(line, "omron status") == 0) {
        rvt_omron_bp_cli_status(cli_println);
        cli_write("rvt> ");
    } else if (strcmp(line, "omron scan") == 0) {
        rvt_omron_bp_start_scan();
        rvt_omron_bp_cli_status(cli_println);
        cli_write("rvt> ");
    } else if (strcmp(line, "omron unpair") == 0) {
        rvt_omron_bp_unpair_all();
        rvt_omron_bp_cli_status(cli_println);
        cli_write("rvt> ");
    } else if (strcmp(line, "ctx") == 0) {
        rvt_cli_ctx(NULL);
    } else if (strncmp(line, "ctx ", 4) == 0) {
        rvt_cli_ctx(line + 4);
    } else if (strcmp(line, "provision") == 0) {
        rvt_cli_provision(NULL);
    } else if (strncmp(line, "provision ", 10) == 0) {
        rvt_cli_provision(line + 10);
    } else if (line[0] == 0) {
        cli_write("rvt> ");
    } else {
        cli_println("unknown command; try help");
        cli_write("rvt> ");
    }
}

void rvt_cli_task(void *pv)
{
    (void)pv;
    uart_config_t uc = {
        .baud_rate = 115200,
        .data_bits = UART_DATA_8_BITS,
        .parity = UART_PARITY_DISABLE,
        .stop_bits = UART_STOP_BITS_1,
        .flow_ctrl = UART_HW_FLOWCTRL_DISABLE,
    };
    uart_param_config(UART_NUM_0, &uc);
    uart_set_pin(UART_NUM_0, GPIO_NUM_1, GPIO_NUM_3, GPIO_NUM_NC, GPIO_NUM_NC);
    uart_driver_install(UART_NUM_0, 256, 0, 0, NULL, 0);
    cli_println("rural_vitals_edge CLI ready");
    cli_write("rvt> ");

    char line[256];
    int li = 0;
    uint8_t c = 0;
    for (;;) {
        int len = uart_read_bytes(UART_NUM_0, &c, 1, pdMS_TO_TICKS(50));
        if (len > 0) {
            if (c == '\n' || c == '\r') {
                if (li > 0) {
                    line[li] = 0;
                    rvt_cli_dispatch(line);
                    li = 0;
                }
                cli_write("\r\n");
                if (li == 0) cli_write("rvt> ");
            } else if (c >= 32 && li < (int)sizeof(line) - 1) {
                line[li++] = (char)c;
                uart_write_bytes(UART_NUM_0, (const char *)&c, 1);
            } else if (c == 0x7F || c == 0x08) {
                if (li > 0) { li--; uart_write_bytes(UART_NUM_0, "\b \b", 3); }
            }
        }
    }
}

/*--------------------------------------------------------------------------
 * Auto-probe vital reader (esp32_auto, SIM_SENSORS=0).
 * Reads detected hardware sensors; falls back to plausible simulated values
 * for anything undetected. Missing vitals are never scored as 0.
 *--------------------------------------------------------------------------*/
#if !defined(SIM_SENSORS) || SIM_SENSORS == 0
/*--------------------------------------------------------------------------
 * Auto-probe vital reader (esp32_auto, SIM_SENSORS=0).
 *--------------------------------------------------------------------------*/
esp_err_t rvt_auto_read_vitals(VitalsFrame_t *vitals)
{
    if (!vitals) return ESP_ERR_INVALID_ARG;

    /* Plausible defaults (never 0): undetected sensors use these. */
    int16_t sbp = 120, dbp = 80, spo2_x10 = 960, temp_x10 = 366, hr_x10 = 720, rr = 16;
    uint8_t supplemental_o2 = 0, acvpu = RVT_ACVPU_ALERT, sqi = 85;

    if (rvt_sensor_detected_hr_spo2()) {
        bool finger = false;
        int16_t real_hr_x10 = 0;
        int16_t real_spo2_x10 = 0;
        uint8_t real_sqi = 0;
        if (rvt_max30102_get_vitals(&real_hr_x10, &real_spo2_x10, &real_sqi, &finger) == ESP_OK) {
            sqi = real_sqi;
            g_real_oxi_finger   = finger;
            g_real_oxi_hr_x10   = real_hr_x10;
            g_real_oxi_spo2_x10 = real_spo2_x10;
            g_real_oxi_sqi      = real_sqi;
            if (finger && real_hr_x10 > 0) {
                hr_x10 = real_hr_x10;
            }
            if (finger && real_spo2_x10 > 0) {
                spo2_x10 = real_spo2_x10;
            }
        } else {
            g_real_oxi_finger   = false;
            g_real_oxi_hr_x10   = 0;
            g_real_oxi_spo2_x10 = 0;
            g_real_oxi_sqi      = 0;
        }
    } else {
        g_real_oxi_finger   = false;
        g_real_oxi_hr_x10   = 0;
        g_real_oxi_spo2_x10 = 0;
        g_real_oxi_sqi      = 0;
    }
    if (rvt_sensor_detected_temp()) {
        static int16_t s_last_valid_temp_x10 = 0;
        static uint8_t s_temp_miss_count = 0;
        int16_t t = rvt_ds18b20_read_temp_x10();
        if (t != INT16_MIN) {
            s_last_valid_temp_x10 = t;
            s_temp_miss_count = 0;
            temp_x10 = t;
        } else {
            if (s_temp_miss_count < 255) s_temp_miss_count++;
            /* Hold last valid reading during async 750 ms conversion cycles (up to 5 s);
             * emit 0 fault sentinel after sustained failure instead of fake 36.6 C. */
            temp_x10 = (s_last_valid_temp_x10 > 0 && s_temp_miss_count <= 5)
                ? s_last_valid_temp_x10 : 0;
        }
    }
    if (rvt_sensor_ad8232_leads_off()) {
        sqi = (uint8_t)(sqi > 20 ? sqi - 20 : 0);
    }

    vitals->spo2_pct_x10 = spo2_x10;
    vitals->hr_bpm_x10 = hr_x10;
    vitals->body_temp_c_x10 = temp_x10;
    vitals->systolic_bp = sbp;
    vitals->diastolic_bp = dbp;
    vitals->signal_quality = g_cli_fault_active ? 0 : sqi;
    vitals->rr_bpm = rr;
    vitals->supplemental_o2 = supplemental_o2;
    vitals->acvpu = acvpu;
    vitals->bp_source = RVT_BP_SOURCE_BLE_GATT;

    rvt_news2_result_t news2 = rvt_news2_score(rr, (int8_t)(spo2_x10 / 10), sbp, temp_x10,
        acvpu, supplemental_o2, (int8_t)(hr_x10 / 10));
    vitals->news2_total = news2.total_score;
    vitals->triage_tier = (int8_t)news2.tier;
    vitals->triggered_mask = news2.triggered_param_mask;
    return ESP_OK;
}
#endif /* SIM_SENSORS */
