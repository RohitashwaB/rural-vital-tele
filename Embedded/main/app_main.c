#include "system_contracts.h"
#include "news2.h"
#include "drivers/i2c_sensors.h"
#include "drivers/pn532_nfc.h"
#include "crypto/cbor_encoder.h"
#include "crypto/ecdsa_signer.h"
#include "ble/gatt_triage_service.h"
#include "storage/nvs_ring_buffer.h"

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
#include "driver/i2c.h"
#include "esp_sleep.h"

static const char *TAG = "app_main";

/*--------------------------------------------------------------------------
 * Static FreeRTOS objects (compile-time allocation, zero runtime heap).
 *--------------------------------------------------------------------------*/

/* Task stacks and TCBs (static) */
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
 * Forward declarations (task entry points defined per module).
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
    esp_sleep_enable_ext0_wakeup(RVT_PIN_PN532_IRQ, 1); /* low level */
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
 * app_main: deterministic boot sequence.
 *--------------------------------------------------------------------------*/
void app_main(void)
{
    ESP_LOGI(TAG, "rural_vitals_edge boot (ESP32 Dual-Core FreeRTOS)");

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
                                  sizeof(VitalsFrame_t),
                                  q_vitals_buf, &q_vitals_cb);
    q_nfc = xQueueCreateStatic(sizeof(q_nfc_buf) / sizeof(ActiveEncounter_t),
                               sizeof(ActiveEncounter_t),
                               q_nfc_buf, &q_nfc_cb);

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

    /* 6. Pin tasks to cores.
     * Core 1 (high prio): SensorTask P5, NFCTask P4
     * Core 0 (low prio):  TriageTask P3, BLETask    P2
     */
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

    ESP_LOGI(TAG, "All tasks pinned; scheduler running. Entering idle/deep-sleep path.");

    /* app_main returns; FreeRTOS idle task handles tick. Deep sleep triggered
     * by power manager when no encounter is active (EG RVT_EVT_SLEEP_REQ). */
    while (1) {
        EventBits_t bits = xEventGroupWaitBits(
            eg_power, RVT_EVT_SLEEP_REQ, pdTRUE, pdFALSE, portMAX_DELAY);
        if (bits & RVT_EVT_SLEEP_REQ) {
            rvt_enter_deep_sleep();
        }
    }
}

/*--------------------------------------------------------------------------
 * Stage-1 stubs: task entry points have no implementation in the tree yet.
 * Pinned in app_main() above; they block on delay until real logic lands.
 *--------------------------------------------------------------------------*/
void rvt_sensor_task(void *pv)
{
    (void)pv;
    for (;;) vTaskDelay(pdMS_TO_TICKS(1000));
}

void rvt_nfc_task(void *pv)
{
    (void)pv;
    for (;;) vTaskDelay(pdMS_TO_TICKS(1000));
}

void rvt_triage_task(void *pv)
{
    (void)pv;
    for (;;) vTaskDelay(pdMS_TO_TICKS(1000));
}
