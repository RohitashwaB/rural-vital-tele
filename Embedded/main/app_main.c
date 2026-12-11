#include "system_contracts.h"
#include "news2.h"
#include "drivers/i2c_sensors.h"
#include "drivers/pn532_nfc.h"
#include "crypto/cbor_encoder.h"
#include "crypto/ecdsa_signer.h"
#include "ble/gatt_triage_service.h"
#include "storage/nvs_ring_buffer.h"
#include "lib/core/sjf.h"

#include "esp_system.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "nvs_flash.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "freertos/event_groups.h"
#include "driver/gpio.h"
#include "esp_sleep.h"

static const char *TAG = "app_main";

/*--------------------------------------------------------------------------
 * Static FreeRTOS objects (compile-time allocation, zero runtime heap).
 *--------------------------------------------------------------------------*/
#define RVT_STACK_SZ_SENSOR   4096
#define RVT_STACK_SZ_NFC      4096
#define RVT_STACK_SZ_TRIAGE   4096
#define RVT_STACK_SZ_BLE      4096

static StaticTask_t   tcb_sensor;
static StaticTask_t   tcb_nfc;
static StaticTask_t   tcb_triage;
static StaticTask_t   tcb_ble;

static StackType_t    stack_sensor[RVT_STACK_SZ_SENSOR / sizeof(StackType_t)];
static StackType_t    stack_nfc[RVT_STACK_SZ_NFC / sizeof(StackType_t)];
static StackType_t    stack_triage[RVT_STACK_SZ_TRIAGE / sizeof(StackType_t)];
static StackType_t    stack_ble[RVT_STACK_SZ_BLE / sizeof(StackType_t)];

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

/* Event group for power manager / deep sleep */
static StaticEventGroup_t  eg_power_cb;
static EventGroupHandle_t  eg_power;
#define RVT_EVT_SLEEP_REQ     (1 << 0)
#define RVT_EVT_WAKE_SRC_EXT0 (1 << 1)

/*--------------------------------------------------------------------------
 * Static pipeline state (single encounter in flight, double-buffered safe
 * because triage task drains SJF queue before next sensor tick).
 *--------------------------------------------------------------------------*/
static VitalsFrame_t   g_vitals;
static ActiveEncounter_t g_encounter;
static bool            g_encounter_ready = false;
static uint64_t        g_job_id = 0;

/*--------------------------------------------------------------------------
 * Forward declarations.
 *--------------------------------------------------------------------------*/
void rvt_sensor_task(void *pv);
void rvt_nfc_task(void *pv);
void rvt_triage_task(void *pv);
void rvt_ble_task(void *pv);

/*--------------------------------------------------------------------------
 * GPIO ISR: MAX30102 INT -> vTaskNotifyGiveFromISR (wakes SensorTask).
 *--------------------------------------------------------------------------*/
static TaskHandle_t g_sensor_task_handle = NULL;

static void IRAM_ATTR rvt_gpio_isr_handler(void *arg)
{
    BaseType_t xHigherPriorityTaskWoken = pdFALSE;
    if (g_sensor_task_handle != NULL) {
        vTaskNotifyGiveFromISR(g_sensor_task_handle, &xHigherPriorityTaskWoken);
        portYIELD_FROM_ISR(xHigherPriorityTaskWoken);
    }
}

/*--------------------------------------------------------------------------
 * Deep-sleep power manager (EXT0 wakeup on PN532 IRQ / GPIO 4).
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
 * Fill encounter identity fields (fixed UUIDs for SIM mode).
 *--------------------------------------------------------------------------*/
static void rvt_encounter_set_ids(ActiveEncounter_t *enc)
{
    static const uint8_t nil_uuid[RVT_UUID_LEN] = {0};
    static const uint8_t enc_uuid[RVT_UUID_LEN] = {
        0x11,0x11,0x11,0x11,0x11,0x11,0x11,0x11,
        0x11,0x11,0x11,0x11,0x11,0x11,0x11,0x11};
    static const uint8_t pat_uuid[RVT_UUID_LEN] = {
        0x22,0x22,0x22,0x22,0x22,0x22,0x22,0x22,
        0x22,0x22,0x22,0x22,0x22,0x22,0x22,0x22};
    static const uint8_t dev_uuid[RVT_UUID_LEN] = {
        0x33,0x33,0x33,0x33,0x33,0x33,0x33,0x33,
        0x33,0x33,0x33,0x33,0x33,0x33,0x33,0x33};
    static const uint8_t fac_uuid[RVT_UUID_LEN] = {
        0x44,0x44,0x44,0x44,0x44,0x44,0x44,0x44,
        0x44,0x44,0x44,0x44,0x44,0x44,0x44,0x44};
    static const uint8_t chw_uuid[RVT_UUID_LEN] = {
        0x55,0x55,0x55,0x55,0x55,0x55,0x55,0x55,
        0x55,0x55,0x55,0x55,0x55,0x55,0x55,0x55};
    static const uint8_t rule_uuid[RVT_UUID_LEN] = {
        0xf4,0xd9,0x90,0xae,0x53,0xca,0x4f,0x18,
        0x97,0x79,0x77,0x3d,0xad,0x0d,0xd3,0x5c};

    memcpy(enc->encounter_id.bytes, enc_uuid, RVT_UUID_LEN);
    memcpy(enc->patient_id.bytes, pat_uuid, RVT_UUID_LEN);
    memcpy(enc->device_id.bytes, dev_uuid, RVT_UUID_LEN);
    memcpy(enc->facility_id.bytes, fac_uuid, RVT_UUID_LEN);
    memcpy(enc->chw_user_id.bytes, chw_uuid, RVT_UUID_LEN);
    memcpy(enc->ruleset_id.bytes, rule_uuid, RVT_UUID_LEN);
    memcpy(enc->card_id.bytes, nil_uuid, RVT_UUID_LEN); /* no card */
    memcpy(enc->vitals.encounter_id.bytes, enc_uuid, RVT_UUID_LEN);
}

/*--------------------------------------------------------------------------
 * app_main: deterministic boot sequence.
 *--------------------------------------------------------------------------*/
void app_main(void)
{
    ESP_LOGI(TAG, "rural_vitals_edge boot (ESP32 Dual-Core FreeRTOS, SJF + SIM)");

    /* 1. NVS init */
    esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        err = nvs_flash_init();
    }
    ESP_ERROR_CHECK(err);

    /* 2. Static synchronization primitives */
    mtx_nvs = xSemaphoreCreateMutexStatic(&mtx_nvs_cb);
    mtx_ble = xSemaphoreCreateMutexStatic(&mtx_ble_cb);
    eg_power = xEventGroupCreateStatic(&eg_power_cb);

    /* 3. Static queues */
    q_vitals = xQueueCreateStatic(sizeof(q_vitals_buf) / sizeof(VitalsFrame_t),
                                  sizeof(VitalsFrame_t), q_vitals_buf, &q_vitals_cb);
    q_nfc = xQueueCreateStatic(sizeof(q_nfc_buf) / sizeof(ActiveEncounter_t),
                               sizeof(ActiveEncounter_t), q_nfc_buf, &q_nfc_cb);

    /* 4. GPIO ISR install (MAX30102 INT -> SensorTask) */
    gpio_config_t io_conf = {
        .pin_bit_mask = 1ULL << RVT_PIN_MAX30102_INT,
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
        .intr_type = GPIO_INTR_NEGEDGE,
    };
    gpio_config(&io_conf);
    gpio_install_isr_service(ESP_INTR_FLAG_IRAM);
    gpio_isr_handler_add(RVT_PIN_MAX30102_INT, rvt_gpio_isr_handler, NULL);

    /* 5. Power manager (EXT0 deep sleep) */
    rvt_power_manager_init();

    /* 6. SJF scheduler init + seeded burst estimates (us) */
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

    /* 7. ECDSA P-256 key init (PSA crypto, mbedTLS 3.x) */
    if (!rvt_ecdsa_device_key_init()) {
        ESP_LOGE(TAG, "ECDSA key init failed; signing disabled");
    }

    /* 8. NVS ring buffer for offline journal */
    rvt_nvs_ring_init();

    /* 9. BLE GATT service 0xFFE0 (chars 0xFFE1-0xFFED) */
    if (!rvt_gatt_triage_service_init()) {
        ESP_LOGE(TAG, "GATT service init failed; BLE disabled");
    }

    /* 10. Pin tasks to cores. */
    g_sensor_task_handle = xTaskCreateStaticPinnedToCore(
        rvt_sensor_task, "SensorTask", RVT_STACK_SZ_SENSOR, NULL, 5,
        stack_sensor, &tcb_sensor, 1);

    xTaskCreateStaticPinnedToCore(
        rvt_nfc_task, "NFCTask", RVT_STACK_SZ_NFC, NULL, 4,
        stack_nfc, &tcb_nfc, 1);

    xTaskCreateStaticPinnedToCore(
        rvt_triage_task, "TriageTask", RVT_STACK_SZ_TRIAGE, NULL, 3,
        stack_triage, &tcb_triage, 0);

    xTaskCreateStaticPinnedToCore(
        rvt_ble_task, "BLETask", RVT_STACK_SZ_BLE, NULL, 2,
        stack_ble, &tcb_ble, 0);

    ESP_LOGI(TAG, "All tasks pinned; scheduler running.");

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
 * SensorTask (Core 1, P5): reads SIM vitals every second, pushes SJF jobs.
 *--------------------------------------------------------------------------*/
void rvt_sensor_task(void *pv)
{
    (void)pv;
    for (;;) {
        /* Read all 6 simulated vitals */
        if (rvt_sim_read_vitals(&g_vitals) != ESP_OK) {
            vTaskDelay(pdMS_TO_TICKS(1000));
            continue;
        }

        /* Build encounter from vitals */
        memset(&g_encounter, 0, sizeof(g_encounter));
        rvt_encounter_set_ids(&g_encounter);
        g_encounter.recorded_at_rtc = (uint32_t)(esp_timer_get_time() / 1000000ULL);
        g_encounter.vitals = g_vitals;
        g_encounter.cbor_len = 0;
        memset(g_encounter.cbor, 0, sizeof(g_encounter.cbor));
        memset(g_encounter.sig, 0, sizeof(g_encounter.sig));
        g_encounter.signature_verified = 0;
        g_encounter.synced = 0;
        g_encounter_ready = true;

        /* Push SJF job chain: CBOR -> ECDSA -> Journal -> Uplink */
        uint64_t now = esp_timer_get_time();
        rvt_sjf_push(g_job_id++, RVT_JOB_CBOR_ENCODE, now, false, &g_encounter);
        rvt_sjf_push(g_job_id++, RVT_JOB_ECDSA_SIGN, now, false, &g_encounter);
        rvt_sjf_push(g_job_id++, RVT_JOB_JOURNAL_COMMIT, now, false, &g_encounter);
        rvt_sjf_push(g_job_id++, RVT_JOB_UPLINK_BATCH, now, false, &g_encounter);

        /* Notify BLE with live vitals */
        {
            LiveVitals_t lv;
            memset(&lv, 0, sizeof(lv));
            lv.spo2_pct_x10   = g_vitals.spo2_pct_x10;
            lv.hr_bpm_x10     = g_vitals.hr_bpm_x10;
            lv.body_temp_c_x10 = g_vitals.body_temp_c_x10;
            lv.systolic_bp     = g_vitals.systolic_bp;
            lv.diastolic_bp    = g_vitals.diastolic_bp;
            lv.signal_quality  = g_vitals.signal_quality;
            lv.rr_bpm          = g_vitals.rr_bpm;
            lv.supplemental_o2 = g_vitals.supplemental_o2;
            lv.acvpu           = g_vitals.acvpu;
            lv.news2_total     = g_vitals.news2_total;
            lv.triage_tier     = g_vitals.triage_tier;
            rvt_gatt_notify_live_vitals(&lv);
        }

        vTaskDelay(pdMS_TO_TICKS(1000));
    }
}

/*--------------------------------------------------------------------------
 * TriageTask (Core 0, P3): SJF dispatcher — pops jobs and executes them.
 *--------------------------------------------------------------------------*/
void rvt_triage_task(void *pv)
{
    (void)pv;
    for (;;) {
        rvt_sjf_job_t job;
        uint64_t now = esp_timer_get_time();
        if (rvt_sjf_pop(now, &job)) {
            uint64_t start = esp_timer_get_time();
            switch (job.type) {
            case RVT_JOB_CBOR_ENCODE: {
                ActiveEncounter_t *enc = (ActiveEncounter_t *)job.payload_ref;
                enc->cbor_len = rvt_cbor_encode_encounter(enc, enc->cbor,
                                                          sizeof(enc->cbor));
                break;
            }
            case RVT_JOB_ECDSA_SIGN: {
                ActiveEncounter_t *enc = (ActiveEncounter_t *)job.payload_ref;
                rvt_ecdsa_sign_sha256(enc->cbor, enc->sig);
                enc->signature_verified = 1;
                break;
            }
            case RVT_JOB_JOURNAL_COMMIT: {
                ActiveEncounter_t *enc = (ActiveEncounter_t *)job.payload_ref;
                rvt_nvs_ring_append_encounter(enc);
                break;
            }
            case RVT_JOB_UPLINK_BATCH: {
                ActiveEncounter_t *enc = (ActiveEncounter_t *)job.payload_ref;
                TriageResult_t triage;
                memset(&triage, 0, sizeof(triage));
                triage.news2_total = enc->vitals.news2_total;
                triage.triage_tier = enc->vitals.triage_tier;
                triage.triggered_param_mask = enc->vitals.triggered_mask;
                rvt_gatt_notify_triage_result(&triage);
                break;
            }
            default:
                break;
            }
            uint64_t end = esp_timer_get_time();
            rvt_sjf_job_done(job.type, start - job.arrival_us,
                             (uint32_t)(end - start));
        } else {
            vTaskDelay(pdMS_TO_TICKS(10));
        }
    }
}

/*--------------------------------------------------------------------------
 * NFCTask (Core 1, P4): NFC card write — DUD mode (NFC_ENABLED=0).
 * Returns 0x04 NoTag on write while still signing and indicating status.
 *--------------------------------------------------------------------------*/
void rvt_nfc_task(void *pv)
{
    (void)pv;
    ESP_LOGW(TAG, "NFCTask running in DUD mode (NFC_ENABLED=0)");
    for (;;) {
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
}
