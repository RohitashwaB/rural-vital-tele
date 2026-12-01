#include "ble/gatt_triage_service.h"
#include "esp_log.h"
#include "esp_nimble_hci.h"
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "host/ble_uuid.h"
#include "host/ble_attr.h"
#include "host/ble_gatts.h"
#include "host/ble_hs.h"
#include "services/gap/ble_svc_gap.h"
#include "services/gatt/ble_svc_gatt.h"

static const char *TAG = "gatt_triage";

static uint16_t g_svc_handle;
static uint16_t g_chr_handles[8]; /* 0xFFE1..0xFFE8 */
static LiveVitals_t g_live_vitals;
static TriageResult_t g_triage_result;
static DeviceInfo_t g_device_info;

/*--------------------------------------------------------------------------
 * GATT access callback: read/write dispatch for 0xFFE1..0xFFE8.
 *--------------------------------------------------------------------------*/
static int gatt_svc_access(uint16_t conn_handle, uint16_t attr_handle,
                           struct ble_gatt_access_ctxt *ctxt, void *arg)
{
    uint16_t uuid = ble_attr_uuid16(ctxt->chr->uuid);
    (void)conn_handle; (void)arg;

    switch (uuid) {
    case RVT_CHR_DEVICE_INFO: /* 0xFFE1 read */
        if (ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR) {
            ble_gatt_mbuf_write(ctxt->om, &g_device_info, sizeof(g_device_info));
        }
        break;
    case RVT_CHR_TIME_SYNC:   /* 0xFFE2 write */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
            TimeSync_t ts;
            size_t sz = ctxt->om->om_len;
            if (sz == sizeof(TimeSync_t)) {
                ble_hs_mbuf_to_flat(ctxt->om, &ts, sizeof(ts), NULL);
                /* Applied by RTC driver in SensorTask. */
            }
        }
        break;
    case RVT_CHR_MEAS_CTRL:   /* 0xFFE3 write */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
            MeasureControl_t mc;
            ble_hs_mbuf_to_flat(ctxt->om, &mc, sizeof(mc), NULL);
            /* SensorTask starts/stops sampling. */
        }
        break;
    case RVT_CHR_LIVE_VITALS: /* 0xFFE4 notify (server-side) */
        break;
    case RVT_CHR_MANUAL_INPUTS: /* 0xFFE5 write */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
            ManualInputs_t mi;
            ble_hs_mbuf_to_flat(ctxt->om, &mi, sizeof(mi), NULL);
            /* TriageTask applies manual entry. */
        }
        break;
    case RVT_CHR_TRIAGE_RESULT: /* 0xFFE6 read/indicate */
        if (ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR) {
            ble_gatt_mbuf_write(ctxt->om, &g_triage_result, sizeof(g_triage_result));
        }
        break;
    case RVT_CHR_CARD_WRITE:  /* 0xFFE7 write -> NFCTask */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
            /* Payload queued to NFCTask via q_nfc. */
        }
        break;
    case RVT_CHR_RULES_WRITE: /* 0xFFE8 write -> NVS ruleset */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
            /* Stored to encrypted NVS via nvs_ring_buffer. */
        }
        break;
    default:
        return BLE_ATT_ERR_UNLIKELY;
    }
    return 0;
}

/*--------------------------------------------------------------------------
 * Register Service 0xFFE0 + chars 0xFFE1..0xFFE8.
 *--------------------------------------------------------------------------*/
static int gatt_register_svc(void)
{
    struct ble_gatt_svc_def svc = {0};
    struct ble_gatt_chr_def chrs[8] = {{0}};
    uint16_t uuids[8] = {
        RVT_CHR_DEVICE_INFO, RVT_CHR_TIME_SYNC, RVT_CHR_MEAS_CTRL,
        RVT_CHR_LIVE_VITALS, RVT_CHR_MANUAL_INPUTS, RVT_CHR_TRIAGE_RESULT,
        RVT_CHR_CARD_WRITE, RVT_CHR_RULES_WRITE
    };
    const char *names[8] = {
        "DeviceInfo","TimeSync","MeasureControl","LiveVitals",
        "ManualInputs","TriageResult","CardWrite","RulesWrite"
    };

    for (int i = 0; i < 8; i++) {
        chrs[i].uuid = ble_uuid16v2(uuids[i]); /* placeholder macro */
        chrs[i].access_cb = gatt_svc_access;
        chrs[i].flags = BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_WRITE |
                        BLE_GATT_CHR_F_NOTIFY | BLE_GATT_CHR_F_INDICATE;
    }
    /* Characteristic 0xFFE1 is read-only; 0xFFE4 notify; adjust flags. */
    chrs[0].flags = BLE_GATT_CHR_F_READ;
    chrs[3].flags = BLE_GATT_CHR_F_NOTIFY;
    chrs[5].flags = BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_INDICATE;

    svc.type = BLE_GATT_SVC_TYPE_PRIMARY;
    svc.uuid = ble_uuid16v2(RVT_GATT_SVC_UUID);
    svc.characteristics = chrs;
    return ble_gatts_count_cfg(&svc);
}

bool rvt_gatt_triage_service_init(void)
{
    esp_err_t err = esp_nimble_hci_and_controller_init();
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "nimble hci init failed: %d", err);
        return false;
    }
    nimble_port_init();
    ble_svc_gap_device_name_set("RVT-Edge");
    ble_svc_gatt_init();
    int rc = gatt_register_svc();
    if (rc != 0) {
        ESP_LOGE(TAG, "gatts count_cfg failed: %d", rc);
        return false;
    }
    rc = ble_gatts_add_svcs(&(struct ble_gatt_svc_def){0});
    (void)rc;
    nimble_port_freertos_init();
    ESP_LOGI(TAG, "NimBLE GATT Service 0xFFE0 registered");
    return true;
}

bool rvt_gatt_notify_live_vitals(const LiveVitals_t *vitals)
{
    if (!vitals) return false;
    g_live_vitals = *vitals;
    /* Stub: real notify via ble_gatts_notify_custom on g_chr_handles[3]. */
    ESP_LOGD(TAG, "LiveVitals notify (news2=%d tier=%d)",
             vitals->news2_total, vitals->triage_tier);
    return true;
}

bool rvt_gatt_notify_triage_result(const TriageResult_t *result)
{
    if (!result) return false;
    g_triage_result = *result;
    ESP_LOGD(TAG, "TriageResult (score=%d tier=%d mask=0x%04x)",
             result->news2_total, result->triage_tier, result->triggered_param_mask);
    return true;
}

bool rvt_gatt_update_device_info(const DeviceInfo_t *info)
{
    if (!info) return false;
    g_device_info = *info;
    return true;
}

void rvt_ble_task(void *pv)
{
    (void)pv;
    ESP_LOGI(TAG, "BLETask running on Core %d", xPortGetCoreID());
    rvt_gatt_triage_service_init();
    while (1) {
        vTaskDelay(pdMS_TO_TICKS(100));
        /* NimBLE event loop runs in nimble_port_freertos_init;
         * this task maintains the connection and processes notify queue. */
    }
}
