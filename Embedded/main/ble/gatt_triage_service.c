#include "ble/gatt_triage_service.h"
#include "ble/omron_bp_client.h"
void ble_store_config_init(void);
#include "ble/record_chunker.h"
#include "esp_log.h"
#include "host/ble_hs.h"
#include "host/ble_gap.h"
#include "host/ble_gatt.h"
#include "host/ble_uuid.h"
#include "host/util/util.h"
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "services/gap/ble_svc_gap.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/semphr.h"
#include <string.h>

static const char *TAG = "gatt_triage";

#define RVT_DEVICE_NAME "RVT-Edge"
_Static_assert(sizeof(RVT_DEVICE_NAME) - 1 == 8, "device name must be 8 chars");

#define CHR_IDX(uuid_) ((uuid_) - 0xFFE1) /* handles[] index for 0xFFE1.. */
#define CHR_COUNT 16                      /* 0xFFE1..0xFFF0 */
#define REC_TARGET_MTU 247 /* requested MTU; chunking never exceeds this */

static uint16_t g_chr_handles[CHR_COUNT];
static uint16_t g_svc_handle __attribute__((unused));
static RvtWireDeviceInfo_t g_device_info;
static RvtWireLiveVitals_t g_live_vitals;
static RvtWireTriageResult_t g_triage_result;
static RvtWireEcgStream_t g_ecg_stream;
static RvtWireEcgStatus_t g_ecg_status;
static RvtWireAuxAlerts_t g_aux_alerts;
static uint32_t g_self_test_mask;
static uint8_t g_own_addr_type;
static uint16_t g_conn_handle = 0xFFFF;
static uint16_t g_mtu = RVT_REC_DEFAULT_MTU;
static rvt_gatt_write_cb_t g_write_cb = NULL;
static bool g_nimble_started = false;

/*--------------------------------------------------------------------------
 * Characteristic value buffers (static, zero heap), sized by wire struct.
 *--------------------------------------------------------------------------*/
static uint8_t g_val_device_info[sizeof(RvtWireDeviceInfo_t)];
static uint8_t g_val_time_sync[sizeof(RvtWireTimeSync_t)];
static uint8_t g_val_measure_ctrl[sizeof(RvtWireMeasureControl_t)];
static uint8_t g_val_live_vitals[sizeof(RvtWireLiveVitals_t)];
static uint8_t g_val_manual_inputs[sizeof(RvtWireManualInputs_t)];
static uint8_t g_val_triage_result[sizeof(RvtWireTriageResult_t)];
static uint8_t g_val_card_write[RVT_UUID_LEN];
static uint8_t g_val_rules_write[1]; /* 0xFFE8: legacy handling, unchanged */
static uint8_t g_val_ecg_stream[sizeof(RvtWireEcgStream_t)];
static uint8_t g_val_glucose[sizeof(RvtWireGlucose_t)];
static uint8_t g_val_bp_extra[sizeof(RvtWireBpExtra_t)];
static uint8_t g_val_ecg_status[sizeof(RvtWireEcgStatus_t)];
static uint8_t g_val_aux_alerts[sizeof(RvtWireAuxAlerts_t)];
static uint8_t g_val_self_test[sizeof(RvtWireSelfTest_t)];
static uint8_t g_val_ack[sizeof(RvtWireAck_t)];
static uint8_t g_val_context[sizeof(RvtWireContext_t)];

/*--------------------------------------------------------------------------
 * Helpers.
 *--------------------------------------------------------------------------*/
static int handle_exact_write(struct ble_gatt_access_ctxt *ctxt, uint8_t *buf,
                              uint16_t expected_len, uint16_t chr_uuid)
{
    uint16_t len = OS_MBUF_PKTLEN(ctxt->om);
    if (len != expected_len) {
        ESP_LOGW(TAG, "chr 0x%04x: bad write len %u (expected %u)",
                 chr_uuid, len, expected_len);
        return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
    }
    uint16_t written = 0;
    int rc = ble_hs_mbuf_to_flat(ctxt->om, buf, expected_len, &written);
    if (rc != 0 || written != expected_len) return BLE_ATT_ERR_UNLIKELY;
    if (g_write_cb) g_write_cb(chr_uuid, buf, len);
    return 0;
}

static int handle_read(struct ble_gatt_access_ctxt *ctxt, const void *buf, uint16_t len)
{
    return os_mbuf_append(ctxt->om, buf, len);
}

static char tier_char(int8_t tier)
{
    switch (tier) {
    case 0: return 'G';
    case 1: return 'Y';
    case 2: return 'R';
    default: return '?';
    }
}

static uint8_t clamp_u8(int v)
{
    if (v < 0) return 0;
    if (v > 255) return 255;
    return (uint8_t)v;
}

/*--------------------------------------------------------------------------
 * GATT access callback: exact-length writes forwarded to the handler.
 *--------------------------------------------------------------------------*/
static int gatt_access_cb(uint16_t conn_handle, uint16_t attr_handle,
                          struct ble_gatt_access_ctxt *ctxt, void *arg)
{
    (void)conn_handle; (void)attr_handle; (void)arg;
    const ble_uuid_t *uuid = ctxt->chr->uuid;
    uint16_t chr_uuid = BLE_UUID16(uuid)->value;

    switch (chr_uuid) {
    case 0xFFE1: /* DeviceInfo READ */
        if (ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR) {
            memcpy(g_val_device_info, &g_device_info, sizeof(g_device_info));
            return handle_read(ctxt, g_val_device_info, sizeof(g_val_device_info));
        }
        return BLE_ATT_ERR_WRITE_NOT_PERMITTED;

    case 0xFFE2: /* TimeSync WRITE u64 */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR)
            return handle_exact_write(ctxt, g_val_time_sync,
                                      sizeof(RvtWireTimeSync_t), chr_uuid);
        return BLE_ATT_ERR_READ_NOT_PERMITTED;

    case 0xFFE3: /* MeasureControl WRITE u8 */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR)
            return handle_exact_write(ctxt, g_val_measure_ctrl,
                                      sizeof(RvtWireMeasureControl_t), chr_uuid);
        return BLE_ATT_ERR_READ_NOT_PERMITTED;

    case 0xFFE4: /* LiveVitals NOTIFY (last value readable via store) */
        if (ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR)
            return handle_read(ctxt, g_val_live_vitals, sizeof(g_val_live_vitals));
        return BLE_ATT_ERR_WRITE_NOT_PERMITTED;

    case 0xFFE5: /* ManualInputs WRITE 7 B */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR)
            return handle_exact_write(ctxt, g_val_manual_inputs,
                                      sizeof(RvtWireManualInputs_t), chr_uuid);
        return BLE_ATT_ERR_READ_NOT_PERMITTED;

    case 0xFFE6: /* TriageResult NOTIFY/READ 4 B */
        if (ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR) {
            memcpy(g_val_triage_result, &g_triage_result, sizeof(g_triage_result));
            return handle_read(ctxt, g_val_triage_result, sizeof(g_val_triage_result));
        }
        return BLE_ATT_ERR_WRITE_NOT_PERMITTED;

    case 0xFFE7: /* CardWrite WRITE pid[16] + INDICATE record chunks */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR)
            return handle_exact_write(ctxt, g_val_card_write,
                                      RVT_UUID_LEN, chr_uuid);
        return BLE_ATT_ERR_READ_NOT_PERMITTED;

    case 0xFFE8: /* RulesWrite WRITE (legacy: keep first byte, as before) */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
            uint16_t len = OS_MBUF_PKTLEN(ctxt->om);
            if (len > sizeof(g_val_rules_write)) len = sizeof(g_val_rules_write);
            return ble_hs_mbuf_to_flat(ctxt->om, g_val_rules_write, len, NULL);
        }
        return BLE_ATT_ERR_READ_NOT_PERMITTED;

    case 0xFFE9: /* EcgStream NOTIFY (shell until F4) */
        if (ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR)
            return handle_read(ctxt, g_val_ecg_stream, sizeof(g_val_ecg_stream));
        return BLE_ATT_ERR_WRITE_NOT_PERMITTED;

    case 0xFFEA: /* Glucose WRITE 4 B */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR)
            return handle_exact_write(ctxt, g_val_glucose,
                                      sizeof(RvtWireGlucose_t), chr_uuid);
        return BLE_ATT_ERR_READ_NOT_PERMITTED;

    case 0xFFEB: /* BpExtra WRITE 4 B */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR)
            return handle_exact_write(ctxt, g_val_bp_extra,
                                      sizeof(RvtWireBpExtra_t), chr_uuid);
        return BLE_ATT_ERR_READ_NOT_PERMITTED;

    case 0xFFEC: /* EcgStatus READ/NOTIFY 4 B */
        if (ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR) {
            memcpy(g_val_ecg_status, &g_ecg_status, sizeof(g_ecg_status));
            return handle_read(ctxt, g_val_ecg_status, sizeof(g_val_ecg_status));
        }
        return BLE_ATT_ERR_WRITE_NOT_PERMITTED;

    case 0xFFED: /* AuxAlerts READ/NOTIFY 2 B */
        if (ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR) {
            memcpy(g_val_aux_alerts, &g_aux_alerts, sizeof(g_aux_alerts));
            return handle_read(ctxt, g_val_aux_alerts, sizeof(g_val_aux_alerts));
        }
        return BLE_ATT_ERR_WRITE_NOT_PERMITTED;

    case 0xFFEE: /* SelfTest READ u32 bitmask (no longer an ACK sink) */
        if (ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR) {
            memcpy(g_val_self_test, &g_self_test_mask, sizeof(g_self_test_mask));
            return handle_read(ctxt, g_val_self_test, sizeof(g_val_self_test));
        }
        return BLE_ATT_ERR_WRITE_NOT_PERMITTED;

    case 0xFFEF: /* Ack WRITE encounter_id[16] */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR)
            return handle_exact_write(ctxt, g_val_ack,
                                      sizeof(RvtWireAck_t), chr_uuid);
        return BLE_ATT_ERR_READ_NOT_PERMITTED;

    case 0xFFF0: /* Context WRITE 64 B */
        if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR)
            return handle_exact_write(ctxt, g_val_context,
                                      sizeof(RvtWireContext_t), chr_uuid);
        return BLE_ATT_ERR_READ_NOT_PERMITTED;

    default:
        return BLE_ATT_ERR_ATTR_NOT_FOUND;
    }
}

/*--------------------------------------------------------------------------
 * GATT service definition: Service 0xFFE0, chars 0xFFE1..0xFFF0.
 *--------------------------------------------------------------------------*/
#define BLE_GATT_CHR_F_READ_WRITE  (BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_WRITE)
#define BLE_GATT_CHR_F_READ_NOTIFY (BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_NOTIFY)

#ifndef RVT_BLE_REQUIRE_ENCRYPTION
#define RVT_BLE_REQUIRE_ENCRYPTION 1
#endif
#if RVT_BLE_REQUIRE_ENCRYPTION
#define RVT_GATT_F_WRITE        (BLE_GATT_CHR_F_WRITE | BLE_GATT_CHR_F_WRITE_ENC)
#define RVT_GATT_F_READ_NOTIFY  (BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_READ_ENC | BLE_GATT_CHR_F_NOTIFY)
#define RVT_GATT_F_WRITE_IND    (BLE_GATT_CHR_F_WRITE | BLE_GATT_CHR_F_WRITE_ENC | BLE_GATT_CHR_F_INDICATE)
#else
#define RVT_GATT_F_WRITE        BLE_GATT_CHR_F_WRITE
#define RVT_GATT_F_READ_NOTIFY  (BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_NOTIFY)
#define RVT_GATT_F_WRITE_IND    (BLE_GATT_CHR_F_WRITE | BLE_GATT_CHR_F_INDICATE)
#endif

static const struct ble_gatt_svc_def gatt_svr_svcs[] = {
    {
        .type = BLE_GATT_SVC_TYPE_PRIMARY,
        .uuid = BLE_UUID16_DECLARE(0xFFE0),
        .characteristics = (const struct ble_gatt_chr_def[]) {
            { .uuid = BLE_UUID16_DECLARE(0xFFE1), .access_cb = gatt_access_cb,
              .flags = BLE_GATT_CHR_F_READ, .val_handle = &g_chr_handles[CHR_IDX(0xFFE1)] },
            { .uuid = BLE_UUID16_DECLARE(0xFFE2), .access_cb = gatt_access_cb,
              .flags = RVT_GATT_F_WRITE, .val_handle = &g_chr_handles[CHR_IDX(0xFFE2)] },
            { .uuid = BLE_UUID16_DECLARE(0xFFE3), .access_cb = gatt_access_cb,
              .flags = RVT_GATT_F_WRITE, .val_handle = &g_chr_handles[CHR_IDX(0xFFE3)] },
            { .uuid = BLE_UUID16_DECLARE(0xFFE4), .access_cb = gatt_access_cb,
              .flags = RVT_GATT_F_READ_NOTIFY, .val_handle = &g_chr_handles[CHR_IDX(0xFFE4)] },
            { .uuid = BLE_UUID16_DECLARE(0xFFE5), .access_cb = gatt_access_cb,
              .flags = RVT_GATT_F_WRITE, .val_handle = &g_chr_handles[CHR_IDX(0xFFE5)] },
            { .uuid = BLE_UUID16_DECLARE(0xFFE6), .access_cb = gatt_access_cb,
              .flags = RVT_GATT_F_READ_NOTIFY, .val_handle = &g_chr_handles[CHR_IDX(0xFFE6)] },
            { .uuid = BLE_UUID16_DECLARE(0xFFE7), .access_cb = gatt_access_cb,
              .flags = RVT_GATT_F_WRITE_IND,
              .val_handle = &g_chr_handles[CHR_IDX(0xFFE7)] },
            { .uuid = BLE_UUID16_DECLARE(0xFFE8), .access_cb = gatt_access_cb,
              .flags = RVT_GATT_F_WRITE, .val_handle = &g_chr_handles[CHR_IDX(0xFFE8)] },
            { .uuid = BLE_UUID16_DECLARE(0xFFE9), .access_cb = gatt_access_cb,
              .flags = BLE_GATT_CHR_F_NOTIFY, .val_handle = &g_chr_handles[CHR_IDX(0xFFE9)] },
            { .uuid = BLE_UUID16_DECLARE(0xFFEA), .access_cb = gatt_access_cb,
              .flags = RVT_GATT_F_WRITE, .val_handle = &g_chr_handles[CHR_IDX(0xFFEA)] },
            { .uuid = BLE_UUID16_DECLARE(0xFFEB), .access_cb = gatt_access_cb,
              .flags = RVT_GATT_F_WRITE, .val_handle = &g_chr_handles[CHR_IDX(0xFFEB)] },
            { .uuid = BLE_UUID16_DECLARE(0xFFEC), .access_cb = gatt_access_cb,
              .flags = RVT_GATT_F_READ_NOTIFY, .val_handle = &g_chr_handles[CHR_IDX(0xFFEC)] },
            { .uuid = BLE_UUID16_DECLARE(0xFFED), .access_cb = gatt_access_cb,
              .flags = RVT_GATT_F_READ_NOTIFY, .val_handle = &g_chr_handles[CHR_IDX(0xFFED)] },
            { .uuid = BLE_UUID16_DECLARE(0xFFEE), .access_cb = gatt_access_cb,
              .flags = BLE_GATT_CHR_F_READ, .val_handle = &g_chr_handles[CHR_IDX(0xFFEE)] },
            { .uuid = BLE_UUID16_DECLARE(0xFFEF), .access_cb = gatt_access_cb,
              .flags = RVT_GATT_F_WRITE, .val_handle = &g_chr_handles[CHR_IDX(0xFFEF)] },
            { .uuid = BLE_UUID16_DECLARE(0xFFF0), .access_cb = gatt_access_cb,
              .flags = RVT_GATT_F_WRITE, .val_handle = &g_chr_handles[CHR_IDX(0xFFF0)] },
            { 0 }, /* terminator */
        },
    },
    { 0 }, /* service terminator */
};

/*--------------------------------------------------------------------------
 * Advertising. Started only from sync_cb (host synced, address valid)
 * and restarted from the GAP event handler after disconnect / failed
 * connect / advertising completion, always with proper params + cb.
 *--------------------------------------------------------------------------*/
/* Forward declaration for GAP disconnect / NOTIFY_TX signaling. */
static StaticSemaphore_t g_ind_sem_cb;
static SemaphoreHandle_t g_ind_sem;
static volatile int g_ind_status = 0;

static int gap_event_handler(struct ble_gap_event *event, void *arg);

static int adv_start(void)
{
    static const ble_uuid16_t svc_uuid = BLE_UUID16_INIT(0xFFE0);

    struct ble_hs_adv_fields fields;
    memset(&fields, 0, sizeof(fields));
    fields.flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP;
    fields.uuids16 = &svc_uuid;
    fields.num_uuids16 = 1;
    fields.uuids16_is_complete = 1;
    fields.name = (uint8_t *)RVT_DEVICE_NAME;
    fields.name_len = (uint8_t)(sizeof(RVT_DEVICE_NAME) - 1);
    fields.name_is_complete = 1;

    int rc = ble_gap_adv_set_fields(&fields);
    if (rc != 0) {
        ESP_LOGE(TAG, "ble_gap_adv_set_fields failed: %d", rc);
        return rc;
    }

    struct ble_gap_adv_params params;
    memset(&params, 0, sizeof(params));
    params.conn_mode = BLE_GAP_CONN_MODE_UND;
    params.disc_mode = BLE_GAP_DISC_MODE_GEN;
    params.itvl_min = BLE_GAP_ADV_ITVL_MS(100);
    params.itvl_max = BLE_GAP_ADV_ITVL_MS(150);

    rc = ble_gap_adv_start(g_own_addr_type, NULL, BLE_HS_FOREVER, &params,
                           gap_event_handler, NULL);
    if (rc != 0) ESP_LOGE(TAG, "ble_gap_adv_start failed: %d", rc);
    return rc;
}

static int gap_event_handler(struct ble_gap_event *event, void *arg)
{
    (void)arg;
    switch (event->type) {
    case BLE_GAP_EVENT_CONNECT:
        if (event->connect.status != 0) {
            ESP_LOGW(TAG, "BLE connect failed (status=%d); re-advertising",
                     event->connect.status);
            adv_start();
            break;
        }
        g_conn_handle = event->connect.conn_handle;
        g_mtu = RVT_REC_DEFAULT_MTU;
        ESP_LOGI(TAG, "BLE connected, conn_handle=%d", g_conn_handle);
        /* Peripheral-side MTU 247 request: preferred MTU the stack
         * negotiates with when the central runs MTU exchange (the
         * negotiated value arrives via BLE_GAP_EVENT_MTU). */
        ble_att_set_preferred_mtu(REC_TARGET_MTU);
        /* Tolerant connection parameters (30-50 ms interval, latency 4,
         * 5.0s supervision timeout) prevent Android GATT status 8 drops
         * during NVS commits, ECDSA signing, and dual-role Omron scans. */
        struct ble_gap_upd_params upd;
        memset(&upd, 0, sizeof(upd));
        upd.itvl_min = 24; /* 30 ms */
        upd.itvl_max = 40; /* 50 ms */
        upd.latency = 4;
        upd.supervision_timeout = 500; /* 500 * 10 ms = 5.0 s (>= 400) */
        ble_gap_update_params(g_conn_handle, &upd);
        break;

    case BLE_GAP_EVENT_DISCONNECT:
        ESP_LOGI(TAG, "BLE disconnected (reason=%d)", event->disconnect.reason);
        g_conn_handle = 0xFFFF;
        g_mtu = RVT_REC_DEFAULT_MTU;
        g_ind_status = BLE_HS_ENOTCONN;
        if (g_ind_sem) xSemaphoreGive(g_ind_sem);
        rvt_ble_hub_set_busy(false);
        adv_start();
        break;

    case BLE_GAP_EVENT_NOTIFY_TX:
        if (event->notify_tx.indication &&
            event->notify_tx.attr_handle == g_chr_handles[CHR_IDX(0xFFE7)] &&
            event->notify_tx.status != 0) {
            g_ind_status = event->notify_tx.status;
            if (g_ind_sem) xSemaphoreGive(g_ind_sem);
        }
        break;

    case BLE_GAP_EVENT_MTU:
        g_mtu = event->mtu.value;
        ESP_LOGI(TAG, "BLE MTU negotiated: %u", g_mtu);
        break;

    case BLE_GAP_EVENT_CONN_UPDATE:
        ESP_LOGI(TAG, "BLE conn params updated: status=%d",
                 event->conn_update.status);
        break;

    case BLE_GAP_EVENT_ADV_COMPLETE:
        ESP_LOGI(TAG, "BLE advertising complete (reason=%d)", event->adv_complete.reason);
        if (g_conn_handle == 0xFFFF) adv_start();
        break;

    default:
        break;
    }
    return 0;
}

static void on_sync(void)
{
    int rc = ble_hs_util_ensure_addr(0);
    if (rc != 0) {
        ESP_LOGE(TAG, "ble_hs_util_ensure_addr failed: %d", rc);
        return;
    }
    rc = ble_hs_id_infer_auto(0, &g_own_addr_type);
    if (rc != 0) {
        ESP_LOGE(TAG, "ble_hs_id_infer_auto failed: %d", rc);
        g_own_addr_type = BLE_ADDR_PUBLIC;
        return;
    }
    rc = adv_start();
    if (rc == 0) ESP_LOGI(TAG, "BLE advertising started (name=%s)", RVT_DEVICE_NAME);
    rvt_omron_bp_on_ble_sync(g_own_addr_type);
}

static void on_reset(int reason)
{
    ESP_LOGE(TAG, "NimBLE host reset (reason=%d)", reason);
    g_conn_handle = 0xFFFF;
    g_mtu = RVT_REC_DEFAULT_MTU;
    rvt_omron_bp_on_ble_reset();
}

static void host_task(void *pv)
{
    (void)pv;
    nimble_port_run();
    nimble_port_freertos_deinit();
}

/*--------------------------------------------------------------------------
 * Record TX task: sends 0xFFE7 indications one handshake at a time.
 * NimBLE allows a single outstanding indication per connection
 * (BLE_HS_EALREADY), so RecTxTask blocks on g_ind_sem signaled from
 * BLE_GAP_EVENT_NOTIFY_TX (BLE_HS_EDONE) instead of polling every 20 ms.
 *--------------------------------------------------------------------------*/
#define REC_TX_STACK_SZ 4096
#define REC_CHUNK_TIMEOUT_MS 10000

typedef enum { REC_FREE = 0, REC_BUILDING, REC_READY } rec_state_t;

typedef struct {
    uint8_t     payload[RVT_REC_MAX_PAYLOAD];
    uint16_t    len;
    rec_state_t state;
} rec_slot_t;

static rec_slot_t g_rec_slots[2];
static int8_t g_rec_cur = -1;  /* slot being sent */
static int8_t g_rec_pend = -1; /* slot queued behind cur */
static StaticSemaphore_t g_rec_mtx_cb;
static SemaphoreHandle_t g_rec_mtx;
static StaticSemaphore_t g_rec_sem_cb;
static SemaphoreHandle_t g_rec_sem;
static StaticTask_t g_rec_tcb;
static StackType_t g_rec_stack[REC_TX_STACK_SZ / sizeof(StackType_t)];

static bool rec_send_slot(const rec_slot_t *slot)
{
    uint16_t mtu = g_mtu;
    if (mtu < RVT_REC_DEFAULT_MTU) mtu = RVT_REC_DEFAULT_MTU;
    if (mtu > REC_TARGET_MTU) mtu = REC_TARGET_MTU;
    size_t nchunks = rvt_record_chunk_count(slot->len, mtu);
    uint8_t chunk[REC_TARGET_MTU - 3 + 3]; /* >= max chunk at target MTU */
    ESP_LOGI(TAG, "record TX: %u payload B, mtu=%u, %u chunks",
             slot->len, mtu, (unsigned)nchunks);

    for (size_t i = 0; i < nchunks; i++) {
        size_t chunk_len = 0;
        if (rvt_record_chunk(slot->payload, slot->len, mtu, i,
                             chunk, sizeof(chunk), &chunk_len) != 0) {
            ESP_LOGE(TAG, "record chunk %u build failed", (unsigned)i);
            return false;
        }
        for (;;) {
            if (g_conn_handle == 0xFFFF) {
                ESP_LOGW(TAG, "record TX aborted: disconnected at chunk %u",
                         (unsigned)i);
                return false;
            }
            /* Drain any stale confirmation before submitting this chunk. */
            xSemaphoreTake(g_ind_sem, 0);
            g_ind_status = 0;
            struct os_mbuf *om = ble_hs_mbuf_from_flat(chunk, (uint16_t)chunk_len);
            if (!om) {
                ESP_LOGE(TAG, "record chunk %u: mbuf alloc failed", (unsigned)i);
                return false;
            }
            int rc = ble_gatts_indicate_custom(
                g_conn_handle, g_chr_handles[CHR_IDX(0xFFE7)], om);
            if (rc == 0) {
                /* Wait for ATT indication confirmation (BLE_HS_EDONE) before advancing. */
                if (xSemaphoreTake(g_ind_sem, pdMS_TO_TICKS(REC_CHUNK_TIMEOUT_MS)) != pdTRUE) {
                    ESP_LOGE(TAG, "record chunk %u: indication confirm timeout",
                             (unsigned)i);
                    return false;
                }
                if (g_ind_status != BLE_HS_EDONE) {
                    ESP_LOGW(TAG, "record chunk %u: indication ended with status=%d",
                             (unsigned)i, g_ind_status);
                    return false;
                }
                break;
            }
            if (rc == BLE_HS_EALREADY) {
                if (xSemaphoreTake(g_ind_sem, pdMS_TO_TICKS(REC_CHUNK_TIMEOUT_MS)) != pdTRUE) {
                    ESP_LOGE(TAG, "record chunk %u: prior indication timeout",
                             (unsigned)i);
                    return false;
                }
                continue;
            }
            ESP_LOGE(TAG, "record chunk %u indicate failed: %d",
                     (unsigned)i, rc);
            return false;
        }
    }
    return true;
}

static void record_tx_task(void *pv)
{
    (void)pv;
    for (;;) {
        xSemaphoreTake(g_rec_sem, portMAX_DELAY);

        xSemaphoreTake(g_rec_mtx, portMAX_DELAY);
        if (g_rec_cur < 0 && g_rec_pend >= 0) {
            g_rec_cur = g_rec_pend;
            g_rec_pend = -1;
        }
        if (g_rec_cur < 0 || g_rec_slots[g_rec_cur].state != REC_READY) {
            xSemaphoreGive(g_rec_mtx);
            continue; /* nothing ready (still building): wait for next signal */
        }
        rec_slot_t slot = g_rec_slots[g_rec_cur];
        xSemaphoreGive(g_rec_mtx);

        bool ok = rec_send_slot(&slot);
        ESP_LOGI(TAG, "record TX %s (status=0x%02x, %u B)",
                 ok ? "complete" : "failed", slot.payload[0], slot.len);

        xSemaphoreTake(g_rec_mtx, portMAX_DELAY);
        g_rec_slots[g_rec_cur].state = REC_FREE;
        g_rec_slots[g_rec_cur].len = 0;
        g_rec_cur = -1;
        xSemaphoreGive(g_rec_mtx);
        xSemaphoreGive(g_rec_sem); /* wake to promote any queued slot */
    }
}

bool rvt_gatt_send_record(uint8_t status, uint8_t extra, bool has_extra,
                          const uint8_t *cbor, uint16_t cbor_len,
                          const uint8_t sig[RVT_SIG_LEN])
{
    if (!g_rec_mtx || !g_rec_sem) return false;
    if ((status == RVT_REC_OK || status == RVT_REC_OK_NO_NFC) &&
        (!cbor || !sig || cbor_len == 0)) {
        return false;
    }

    /* Reserve a slot first; build directly into it (no big stack tmp). */
    xSemaphoreTake(g_rec_mtx, portMAX_DELAY);
    int slot = -1;
    for (int i = 0; i < 2; i++) {
        if (g_rec_slots[i].state == REC_FREE &&
            i != g_rec_cur && i != g_rec_pend) { slot = i; break; }
    }
    if (slot < 0) {
        xSemaphoreGive(g_rec_mtx);
        ESP_LOGW(TAG, "record TX slots busy; dropping status=0x%02x", status);
        return false;
    }
    g_rec_slots[slot].state = REC_BUILDING;
    if (g_rec_cur < 0) {
        g_rec_cur = (int8_t)slot;
    } else {
        g_rec_pend = (int8_t)slot;
    }
    xSemaphoreGive(g_rec_mtx);

    size_t len = rvt_record_build_payload(status, extra, has_extra,
                                          cbor, cbor_len, sig,
                                          g_rec_slots[slot].payload,
                                          sizeof(g_rec_slots[slot].payload));
    xSemaphoreTake(g_rec_mtx, portMAX_DELAY);
    if (len == 0) {
        ESP_LOGE(TAG, "record payload build failed (status=0x%02x len=%u)",
                 status, cbor_len);
        g_rec_slots[slot].state = REC_FREE;
        if (g_rec_cur == slot) g_rec_cur = -1;
        if (g_rec_pend == slot) g_rec_pend = -1;
        xSemaphoreGive(g_rec_mtx);
        xSemaphoreGive(g_rec_sem);
        return false;
    }
    g_rec_slots[slot].len = (uint16_t)len;
    g_rec_slots[slot].state = REC_READY;
    xSemaphoreGive(g_rec_mtx);
    xSemaphoreGive(g_rec_sem);
    return true;
}

bool rvt_gatt_record_busy(void)
{
    if (!g_rec_mtx) return false;
    xSemaphoreTake(g_rec_mtx, portMAX_DELAY);
    bool busy = (g_rec_cur >= 0 || g_rec_pend >= 0);
    xSemaphoreGive(g_rec_mtx);
    return busy;
}

/*--------------------------------------------------------------------------
 * Public API.
 *--------------------------------------------------------------------------*/
static void gatt_svr_register_cb(struct ble_gatt_register_ctxt *ctxt, void *arg)
{
    (void)arg;
    if (ctxt && ctxt->op == BLE_GATT_REGISTER_OP_SVC && g_svc_handle == 0) {
        g_svc_handle = ctxt->svc.handle;
    }
}

bool rvt_gatt_triage_service_init(void)
{
    if (g_nimble_started) return true;

    esp_err_t err = nimble_port_init(); /* controller + HCI + host, once */
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "nimble_port_init failed: %d", err);
        return false;
    }

    ble_hs_cfg.sync_cb = on_sync;
    ble_hs_cfg.reset_cb = on_reset;
    ble_hs_cfg.gatts_register_cb = gatt_svr_register_cb;
    ble_hs_cfg.sm_io_cap = BLE_SM_IO_CAP_NO_IO;
    ble_hs_cfg.sm_bonding = 1;
    ble_hs_cfg.sm_mitm = 0;
    ble_hs_cfg.sm_sc = 1;
    ble_hs_cfg.sm_our_key_dist = BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID;
    ble_hs_cfg.sm_their_key_dist = BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID;
    ble_store_config_init();

    ble_svc_gap_init();
    int rc = ble_gatts_count_cfg(gatt_svr_svcs);
    if (rc != 0) {
        ESP_LOGE(TAG, "ble_gatts_count_cfg failed: %d", rc);
        return false;
    }
    rc = ble_gatts_add_svcs(gatt_svr_svcs);
    if (rc != 0) {
        ESP_LOGE(TAG, "ble_gatts_add_svcs failed: %d", rc);
        return false;
    }
    ESP_LOGI(TAG, "GATT service 0xFFE0 registered (chars 0xFFE1-0xFFF0)");

    rc = ble_svc_gap_device_name_set(RVT_DEVICE_NAME);
    if (rc != 0) {
        ESP_LOGE(TAG, "ble_svc_gap_device_name_set failed: %d", rc);
        return false;
    }

    g_rec_mtx = xSemaphoreCreateMutexStatic(&g_rec_mtx_cb);
    g_rec_sem = xSemaphoreCreateBinaryStatic(&g_rec_sem_cb);
    g_ind_sem = xSemaphoreCreateBinaryStatic(&g_ind_sem_cb);
    if (!g_rec_mtx || !g_rec_sem || !g_ind_sem) return false;
    if (xTaskCreateStaticPinnedToCore(record_tx_task, "RecTxTask",
                                      REC_TX_STACK_SZ, NULL, 3,
                                      g_rec_stack, &g_rec_tcb, 0) == NULL) {
        ESP_LOGE(TAG, "record TX task create failed");
        return false;
    }

    /* Start the host task last; advertising begins in on_sync. */
    nimble_port_freertos_init(host_task);
    g_nimble_started = true;
    ESP_LOGI(TAG, "NimBLE host task started");
    return true;
}

bool rvt_gatt_notify_live_vitals(const LiveVitals_t *vitals)
{
    if (!vitals) return false;
    memset(&g_live_vitals, 0, sizeof(g_live_vitals));
    g_live_vitals.spo2 = clamp_u8(vitals->spo2_pct_x10 / 10);
    g_live_vitals.hr = clamp_u8(vitals->hr_bpm_x10 / 10);
    g_live_vitals.temp_x10 = (uint16_t)vitals->body_temp_c_x10;
    g_live_vitals.sqi = vitals->signal_quality;
    g_live_vitals.sbp = vitals->systolic_bp > 0 ? (uint16_t)vitals->systolic_bp : 0;
    g_live_vitals.dbp = vitals->diastolic_bp > 0 ? (uint16_t)vitals->diastolic_bp : 0;
    g_live_vitals.bp_source = vitals->bp_source;
    memcpy(g_val_live_vitals, &g_live_vitals, sizeof(g_live_vitals));
    if (g_conn_handle == 0xFFFF) return false;
    struct os_mbuf *om = ble_hs_mbuf_from_flat(g_val_live_vitals,
                                               sizeof(g_val_live_vitals));
    if (!om) return false;
    return ble_gatts_notify_custom(g_conn_handle,
                                   g_chr_handles[CHR_IDX(0xFFE4)], om) == 0;
}

bool rvt_gatt_notify_triage_result(const TriageResult_t *result)
{
    if (!result || g_conn_handle == 0xFFFF) return false;
    memset(&g_triage_result, 0, sizeof(g_triage_result));
    g_triage_result.score = (uint8_t)result->news2_total;
    g_triage_result.tier = (uint8_t)tier_char(result->triage_tier);
    g_triage_result.triggers = result->triggered_param_mask;
    memcpy(g_val_triage_result, &g_triage_result, sizeof(g_triage_result));
    struct os_mbuf *om = ble_hs_mbuf_from_flat(g_val_triage_result,
                                               sizeof(g_val_triage_result));
    if (!om) return false;
    return ble_gatts_notify_custom(g_conn_handle,
                                   g_chr_handles[CHR_IDX(0xFFE6)], om) == 0;
}

bool rvt_gatt_notify_ecg_stream(const RvtWireEcgStream_t *stream)
{
    if (!stream || g_conn_handle == 0xFFFF) return false;
    memcpy(&g_ecg_stream, stream, sizeof(g_ecg_stream));
    memcpy(g_val_ecg_stream, stream, sizeof(g_val_ecg_stream));
    struct os_mbuf *om = ble_hs_mbuf_from_flat(g_val_ecg_stream,
                                               sizeof(g_val_ecg_stream));
    if (!om) return false;
    return ble_gatts_notify_custom(g_conn_handle,
                                   g_chr_handles[CHR_IDX(0xFFE9)], om) == 0;
}

bool rvt_gatt_notify_ecg_status(const RvtWireEcgStatus_t *status)
{
    if (!status || g_conn_handle == 0xFFFF) return false;
    memcpy(&g_ecg_status, status, sizeof(g_ecg_status));
    memcpy(g_val_ecg_status, status, sizeof(g_val_ecg_status));
    struct os_mbuf *om = ble_hs_mbuf_from_flat(g_val_ecg_status,
                                               sizeof(g_val_ecg_status));
    if (!om) return false;
    return ble_gatts_notify_custom(g_conn_handle,
                                   g_chr_handles[CHR_IDX(0xFFEC)], om) == 0;
}

bool rvt_gatt_notify_aux_alerts(uint16_t alerts)
{
    if (g_conn_handle == 0xFFFF) return false;
    g_aux_alerts.alerts = alerts;
    memcpy(g_val_aux_alerts, &alerts, sizeof(alerts));
    struct os_mbuf *om = ble_hs_mbuf_from_flat(g_val_aux_alerts,
                                               sizeof(g_val_aux_alerts));
    if (!om) return false;
    return ble_gatts_notify_custom(g_conn_handle,
                                   g_chr_handles[CHR_IDX(0xFFED)], om) == 0;
}

bool rvt_gatt_update_device_info(const RvtWireDeviceInfo_t *info)
{
    if (!info) return false;
    memcpy(&g_device_info, info, sizeof(g_device_info));
    memcpy(g_val_device_info, info, sizeof(g_val_device_info));
    return true;
}

void rvt_gatt_set_self_test_mask(uint32_t mask)
{
    g_self_test_mask = mask;
    memcpy(g_val_self_test, &mask, sizeof(mask));
}

bool rvt_gatt_is_connected(void)
{
    return g_conn_handle != 0xFFFF;
}

uint16_t rvt_gatt_mtu(void)
{
    return g_mtu;
}

void rvt_gatt_set_write_callback(rvt_gatt_write_cb_t cb)
{
    g_write_cb = cb;
}
