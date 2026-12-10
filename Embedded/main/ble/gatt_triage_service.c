#include "ble/gatt_triage_service.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

static const char *TAG = "gatt_triage";

static uint16_t g_svc_handle;
static uint16_t g_chr_handles[8]; /* 0xFFE1..0xFFE8 */
static LiveVitals_t g_live_vitals;
static TriageResult_t g_triage_result;
static DeviceInfo_t g_device_info;

/* NOTE: IDF 6.1.1 restructured the NimBLE host headers (host/ble_attr.h,
 * host/ble_gatts.h, ble_svc_gap/gatt, nimble_port_freertos were removed or
 * relocated). The NimBLE-backed GATT service is stubbed here so the firmware
 * compiles; real BLE must be ported to the IDF 6.1.1 bt/nimble API. */
bool rvt_gatt_triage_service_init(void)
{
    ESP_LOGW(TAG, "GATT service stubbed; BLE not operational (IDF 6.1.1 nimble API restructured)");
    return false;
}

bool rvt_gatt_notify_live_vitals(const LiveVitals_t *vitals)
{
    (void)vitals;
    if (!g_svc_handle) return false;
    g_live_vitals = *vitals;
    return true;
}

bool rvt_gatt_notify_triage_result(const TriageResult_t *result)
{
    (void)result;
    if (!g_svc_handle) return false;
    g_triage_result = *result;
    return true;
}

bool rvt_gatt_update_device_info(const DeviceInfo_t *info)
{
    (void)info;
    if (!g_svc_handle) return false;
    g_device_info = *info;
    return true;
}

void rvt_ble_task(void *pv)
{
    (void)pv;
    ESP_LOGI(TAG, "BLETask running on Core %d (stubbed)", xPortGetCoreID());
    rvt_gatt_triage_service_init();
    while (1) {
        vTaskDelay(pdMS_TO_TICKS(100));
    }
}
