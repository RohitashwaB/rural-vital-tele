#include "ble/gatt_triage_service.h"
#include "esp_log.h"
#include "esp_err.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "host/ble_hs.h"
#include "host/ble_gap.h"
#include "host/ble_gatt.h"
#include "host/ble_uuid.h"
#include "esp_nimble_hci.h"
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include <string.h>

static const char *TAG = "gatt_triage";

static uint16_t g_svc_handle __attribute__((unused));
static uint16_t g_chr_handles[13]; /* 0xFFE1..0xFFED */
static LiveVitals_t g_live_vitals;
static TriageResult_t g_triage_result;
static DeviceInfo_t g_device_info;
static uint8_t g_ble_addr[6] __attribute__((unused));
static uint16_t g_conn_handle = 0xFFFF;
static rvt_gatt_write_cb_t g_write_cb = NULL;

/*--------------------------------------------------------------------------
 * Characteristic value buffers (static, zero heap).
 *--------------------------------------------------------------------------*/
static uint8_t g_val_device_info[sizeof(DeviceInfo_t)];
static uint8_t g_val_time_sync[sizeof(TimeSync_t)];
static uint8_t g_val_measure_ctrl[sizeof(MeasureControl_t)];
static uint8_t g_val_live_vitals[sizeof(LiveVitals_t)];
static uint8_t g_val_manual_inputs[sizeof(ManualInputs_t)];
static uint8_t g_val_triage_result[sizeof(TriageResult_t)];
static uint8_t g_val_card_write[1];
static uint8_t g_val_rules_write[1];
static uint8_t g_val_ecg_stream[1] __attribute__((unused));
static uint8_t g_val_glucose_input[1];
static uint8_t g_val_bp_extra[1];
static uint8_t g_val_ecg_status[1] __attribute__((unused));
static uint8_t g_val_aux_alerts[2] __attribute__((unused));
static uint8_t g_val_self_test[1];

/*--------------------------------------------------------------------------
 * GATT access callback: handles read/write for every 0xFFEx characteristic.
 *--------------------------------------------------------------------------*/
static int gatt_access_cb(uint16_t conn_handle, uint16_t attr_handle,
                          struct ble_gatt_access_ctxt *ctxt, void *arg)
{
    const ble_uuid_t *uuid = ctxt->chr->uuid;
    uint16_t chr_uuid = BLE_UUID16(uuid)->value;

    switch (chr_uuid) {
    case 0xFFE1: /* DeviceInfo (read) */
        if (ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR) {
            memcpy(g_val_device_info, &g_device_info, sizeof(g_device_info));
            return ble_hs_mbuf_to_flat(ctxt->om, g_val_device_info, sizeof(g_val_device_info), NULL);
        }
        return BLE_ATT_ERR_UNLIKELY;

    case 0xFFE2: /* TimeSync (write from tablet) */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
            uint16_t len = OS_MBUF_PKTLEN(ctxt->om);
            if (len > sizeof(g_val_time_sync)) len = sizeof(g_val_time_sync);
            return ble_hs_mbuf_to_flat(ctxt->om, g_val_time_sync, len, NULL);
        }
        return BLE_ATT_ERR_UNLIKELY;

    case 0xFFE3: /* MeasureControl (write) */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
            uint16_t len = OS_MBUF_PKTLEN(ctxt->om);
            if (len > sizeof(g_val_measure_ctrl)) len = sizeof(g_val_measure_ctrl);
            return ble_hs_mbuf_to_flat(ctxt->om, g_val_measure_ctrl, len, NULL);
        }
        return BLE_ATT_ERR_UNLIKELY;

    case 0xFFE4: /* LiveVitals (read/notify) */
        if (ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR) {
            memcpy(g_val_live_vitals, &g_live_vitals, sizeof(g_live_vitals));
            return ble_hs_mbuf_to_flat(ctxt->om, g_val_live_vitals, sizeof(g_val_live_vitals), NULL);
        }
        return BLE_ATT_ERR_UNLIKELY;

    case 0xFFE5: /* ManualInputs (write: CHW manual entry) */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
            uint16_t len = OS_MBUF_PKTLEN(ctxt->om);
            if (len > sizeof(g_val_manual_inputs)) len = sizeof(g_val_manual_inputs);
            return ble_hs_mbuf_to_flat(ctxt->om, g_val_manual_inputs, len, NULL);
        }
        return BLE_ATT_ERR_UNLIKELY;

    case 0xFFE6: /* TriageResult (read/notify/indicate) */
        if (ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR) {
            memcpy(g_val_triage_result, &g_triage_result, sizeof(g_triage_result));
            return ble_hs_mbuf_to_flat(ctxt->om, g_val_triage_result, sizeof(g_val_triage_result), NULL);
        }
        return BLE_ATT_ERR_UNLIKELY;

    case 0xFFE7: /* CardWrite (write, NFC dud: 0x04 NoTag) */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
            g_val_card_write[0] = 0x04; /* NoTag */
            return 0;
        }
        return BLE_ATT_ERR_UNLIKELY;

    case 0xFFE8: /* RulesWrite (write) */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
            uint16_t len = OS_MBUF_PKTLEN(ctxt->om);
            if (len > sizeof(g_val_rules_write)) len = sizeof(g_val_rules_write);
            return ble_hs_mbuf_to_flat(ctxt->om, g_val_rules_write, len, NULL);
        }
        return BLE_ATT_ERR_UNLIKELY;

    case 0xFFEA: /* GlucoseInput (write) */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
            uint16_t len = OS_MBUF_PKTLEN(ctxt->om);
            if (len > sizeof(g_val_glucose_input)) len = sizeof(g_val_glucose_input);
            if (ble_hs_mbuf_to_flat(ctxt->om, g_val_glucose_input, len, NULL) != 0)
                return BLE_ATT_ERR_UNLIKELY;
            if (g_write_cb) g_write_cb(0xFFEA, g_val_glucose_input, len);
            return 0;
        }
        return BLE_ATT_ERR_UNLIKELY;

    case 0xFFEB: /* BPExtra (write) */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
            uint16_t len = OS_MBUF_PKTLEN(ctxt->om);
            if (len > sizeof(g_val_bp_extra)) len = sizeof(g_val_bp_extra);
            if (ble_hs_mbuf_to_flat(ctxt->om, g_val_bp_extra, len, NULL) != 0)
                return BLE_ATT_ERR_UNLIKELY;
            if (g_write_cb) g_write_cb(0xFFEB, g_val_bp_extra, len);
            return 0;
        }
        return BLE_ATT_ERR_UNLIKELY;

    case 0xFFEE: /* SelfTest (write = ACK from phone/tablet) */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
            uint16_t len = OS_MBUF_PKTLEN(ctxt->om);
            if (len > sizeof(g_val_self_test)) len = sizeof(g_val_self_test);
            if (ble_hs_mbuf_to_flat(ctxt->om, g_val_self_test, len, NULL) != 0)
                return BLE_ATT_ERR_UNLIKELY;
            if (g_write_cb) g_write_cb(0xFFEE, g_val_self_test, len);
            return 0;
        }
        return BLE_ATT_ERR_UNLIKELY;

    case 0xFFE9: /* ECGStream (notify) */
    case 0xFFEC: /* ECGStatus (read) */
    case 0xFFED: /* AuxAlerts (read/notify) */
        if (ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR) {
            return 0;
        }
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
            return 0;
        }
        return BLE_ATT_ERR_UNLIKELY;

    default:
        return BLE_ATT_ERR_ATTR_NOT_FOUND;
    }
}

/*--------------------------------------------------------------------------
 * GATT service definition: Service 0xFFE0, chars 0xFFE1..0xFFED.
 *--------------------------------------------------------------------------*/
#define BLE_GATT_CHR_F_READ_WRITE  (BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_WRITE)
#define BLE_GATT_CHR_F_READ_NOTIFY (BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_NOTIFY)

static const struct ble_gatt_svc_def gatt_svr_svcs[] = {
    {
        .type = BLE_GATT_SVC_TYPE_PRIMARY,
        .uuid = BLE_UUID16_DECLARE(0xFFE0),
        .characteristics = (const struct ble_gatt_chr_def[]) {
            { .uuid = BLE_UUID16_DECLARE(0xFFE1),
              .access_cb = gatt_access_cb,
              .flags = BLE_GATT_CHR_F_READ,
              .val_handle = &g_chr_handles[0] },
            { .uuid = BLE_UUID16_DECLARE(0xFFE2),
              .access_cb = gatt_access_cb,
              .flags = BLE_GATT_CHR_F_WRITE,
              .val_handle = &g_chr_handles[1] },
            { .uuid = BLE_UUID16_DECLARE(0xFFE3),
              .access_cb = gatt_access_cb,
              .flags = BLE_GATT_CHR_F_WRITE,
              .val_handle = &g_chr_handles[2] },
            { .uuid = BLE_UUID16_DECLARE(0xFFE4),
              .access_cb = gatt_access_cb,
              .flags = BLE_GATT_CHR_F_READ_NOTIFY,
              .val_handle = &g_chr_handles[3] },
            { .uuid = BLE_UUID16_DECLARE(0xFFE5),
              .access_cb = gatt_access_cb,
              .flags = BLE_GATT_CHR_F_WRITE,
              .val_handle = &g_chr_handles[4] },
            { .uuid = BLE_UUID16_DECLARE(0xFFE6),
              .access_cb = gatt_access_cb,
              .flags = BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_NOTIFY | BLE_GATT_CHR_F_INDICATE,
              .val_handle = &g_chr_handles[5] },
            { .uuid = BLE_UUID16_DECLARE(0xFFE7),
              .access_cb = gatt_access_cb,
              .flags = BLE_GATT_CHR_F_WRITE,
              .val_handle = &g_chr_handles[6] },
            { .uuid = BLE_UUID16_DECLARE(0xFFE8),
              .access_cb = gatt_access_cb,
              .flags = BLE_GATT_CHR_F_WRITE,
              .val_handle = &g_chr_handles[7] },
            { .uuid = BLE_UUID16_DECLARE(0xFFE9),
              .access_cb = gatt_access_cb,
              .flags = BLE_GATT_CHR_F_NOTIFY,
              .val_handle = &g_chr_handles[8] },
            { .uuid = BLE_UUID16_DECLARE(0xFFEA),
              .access_cb = gatt_access_cb,
              .flags = BLE_GATT_CHR_F_WRITE,
              .val_handle = &g_chr_handles[9] },
            { .uuid = BLE_UUID16_DECLARE(0xFFEB),
              .access_cb = gatt_access_cb,
              .flags = BLE_GATT_CHR_F_WRITE,
              .val_handle = &g_chr_handles[10] },
            { .uuid = BLE_UUID16_DECLARE(0xFFEC),
              .access_cb = gatt_access_cb,
              .flags = BLE_GATT_CHR_F_READ,
              .val_handle = &g_chr_handles[11] },
            { .uuid = BLE_UUID16_DECLARE(0xFFED),
              .access_cb = gatt_access_cb,
              .flags = BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_NOTIFY,
              .val_handle = &g_chr_handles[12] },
            { 0 }, /* terminator */
        },
    },
    { 0 }, /* service terminator */
};

/*--------------------------------------------------------------------------
 * GAP event handler: handle connect/disconnect, update conn_handle.
 *--------------------------------------------------------------------------*/
static int gap_event_handler(struct ble_gap_event *event, void *arg)
{
    switch (event->type) {
    case BLE_GAP_EVENT_CONNECT:
        g_conn_handle = event->connect.conn_handle;
        ESP_LOGI(TAG, "BLE connected, conn_handle=%d", g_conn_handle);
        break;
    case BLE_GAP_EVENT_DISCONNECT:
        ESP_LOGI(TAG, "BLE disconnected (reason=%d)", event->disconnect.reason);
        g_conn_handle = 0xFFFF;
        ble_gap_adv_start(BLE_OWN_ADDR_PUBLIC, NULL, BLE_HS_FOREVER, NULL, NULL, NULL);
        break;
    default:
        break;
    }
    return 0;
}

/*--------------------------------------------------------------------------
 * Advertising setup.
 *--------------------------------------------------------------------------*/
static void adv_start(void)
{
    struct ble_hs_adv_fields fields;
    memset(&fields, 0, sizeof(fields));
    fields.flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP;
    fields.name = (uint8_t *)"RVT-Edge";
    fields.name_len = 7;
    fields.name_is_complete = 1;
    fields.appearance_is_present = 0;
    ble_gap_adv_set_fields(&fields);

    struct ble_gap_adv_params params;
    memset(&params, 0, sizeof(params));
    params.conn_mode = BLE_GAP_CONN_MODE_UND;
    params.disc_mode = BLE_GAP_DISC_MODE_GEN;
    ble_gap_adv_start(BLE_OWN_ADDR_PUBLIC, NULL, BLE_HS_FOREVER, &params,
                      gap_event_handler, NULL);
}

/*--------------------------------------------------------------------------
 * GATT registration callback: capture service handle.
 *--------------------------------------------------------------------------*/
static __attribute__((unused)) int gatt_svr_register_cb(uint16_t conn_handle, uint16_t attr_handle,
                                uint8_t cvt, void *arg)
{
    (void)conn_handle; (void)attr_handle; (void)cvt; (void)arg;
    return 0;
}

/*--------------------------------------------------------------------------
 * Public API.
 *--------------------------------------------------------------------------*/
bool rvt_gatt_triage_service_init(void)
{
    esp_err_t err = esp_nimble_hci_init();
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "esp_nimble_hci_init failed: %d", err);
        return false;
    }
    ESP_LOGI(TAG, "NimBLE HCI initialized");

    nimble_port_init();
    ESP_LOGI(TAG, "NimBLE port initialized");

    ble_hs_cfg.gatts_register_cb = NULL;
    ble_hs_cfg.gatts_register_arg = NULL;

    int rc = ble_hs_start();
    if (rc != 0) {
        ESP_LOGE(TAG, "ble_hs_start failed: %d", rc);
        return false;
    }
    ESP_LOGI(TAG, "NimBLE host started");

    rc = ble_gatts_add_svcs(gatt_svr_svcs);
    if (rc != 0) {
        ESP_LOGE(TAG, "ble_gatts_add_svcs failed: %d", rc);
        return false;
    }
    ESP_LOGI(TAG, "GATT service 0xFFE0 registered (chars 0xFFE1-0xFFED)");

    adv_start();
    ESP_LOGI(TAG, "BLE advertising started");
    return true;
}

bool rvt_gatt_notify_live_vitals(const LiveVitals_t *vitals)
{
    if (!vitals || g_conn_handle == 0xFFFF) return false;
    memcpy(&g_live_vitals, vitals, sizeof(g_live_vitals));
    memcpy(g_val_live_vitals, vitals, sizeof(LiveVitals_t));
    struct os_mbuf *om = ble_hs_mbuf_from_flat(g_val_live_vitals, sizeof(LiveVitals_t));
    if (!om) return false;
    int rc = ble_gatts_notify_custom(g_conn_handle, g_chr_handles[3], om);
    return rc == 0;
}

bool rvt_gatt_notify_triage_result(const TriageResult_t *result)
{
    if (!result || g_conn_handle == 0xFFFF) return false;
    memcpy(&g_triage_result, result, sizeof(g_triage_result));
    memcpy(g_val_triage_result, result, sizeof(TriageResult_t));
    struct os_mbuf *om = ble_hs_mbuf_from_flat(g_val_triage_result, sizeof(TriageResult_t));
    if (!om) return false;
    int rc = ble_gatts_notify_custom(g_conn_handle, g_chr_handles[5], om);
    return rc == 0;
}

bool rvt_gatt_update_device_info(const DeviceInfo_t *info)
{
    if (!info) return false;
    memcpy(&g_device_info, info, sizeof(g_device_info));
    memcpy(g_val_device_info, info, sizeof(DeviceInfo_t));
    return true;
}

bool rvt_gatt_is_connected(void)
{
    return g_conn_handle != 0xFFFF;
}

void rvt_gatt_set_write_callback(rvt_gatt_write_cb_t cb)
{
    g_write_cb = cb;
}

/*--------------------------------------------------------------------------
 * BLE task entry point (pinned to Core 0, P2).
 * Runs the NimBLE host event loop.
 *--------------------------------------------------------------------------*/
void rvt_ble_task(void *pv)
{
    (void)pv;
    ESP_LOGI(TAG, "BLETask running on Core %d", xPortGetCoreID());

    if (!rvt_gatt_triage_service_init()) {
        ESP_LOGE(TAG, "GATT service init failed; BLE disabled");
    }

    while (1) {
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
}
