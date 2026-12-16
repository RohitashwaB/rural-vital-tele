#include "ble/omron_bp_client.h"
#include "host/ble_hs.h"
#include "host/ble_gap.h"
#include "host/ble_gatt.h"
#include "host/ble_uuid.h"
#include "host/ble_store.h"
#include "esp_timer.h"
#include <stdio.h>
#include <string.h>
#include <strings.h>

enum {
    SLOT_BP      = 0, /* 0x1810 -> 0x2A35 */
    SLOT_SPO2    = 1, /* 0x1822 -> 0x2A5E / 0x2A5F */
    SLOT_GLUCOSE = 2, /* 0x1808 -> 0x2A18 */
    SLOT_COUNT   = 3
};

typedef struct {
    const char *label;
    uint16_t    svc_uuid;
    char        peer_name[24];
    char        peer_mac[20];
    uint32_t    rx_count;
    int64_t     updated_us;
    int64_t     cooldown_until_us;
} slot_info_t;

static slot_info_t g_slots[SLOT_COUNT] = {
    { "BP(0x1810)",   0x1810, "-", "-", 0, 0, 0 },
    { "SpO2(0x1822)", 0x1822, "-", "-", 0, 0, 0 },
    { "Gluc(0x1808)", 0x1808, "-", "-", 0, 0, 0 },
};

static uint8_t  g_own_addr_type = BLE_ADDR_PUBLIC;
static bool     g_ble_synced = false;
static bool     g_scan_enabled = true;
static bool     g_busy_pause = false;
static bool     g_scanning = false;
static uint16_t g_conn_handle = BLE_HS_CONN_HANDLE_NONE;
static int      g_active_slot = -1;
static int64_t  g_conn_start_us = 0;
static int64_t  g_release_at_us = 0;

static uint16_t g_svc_start = 0;
static uint16_t g_svc_end = 0;
static uint16_t g_chr_val_handle = 0;
static uint8_t  g_chr_props = 0;
static uint16_t g_cccd_handle = 0;
static bool     g_retried_sec = false;

static char     g_state[24] = "INIT";
static int      g_last_err = 0;

/* Scheduling health counters */
static uint32_t g_stat_connects = 0;
static uint32_t g_stat_disconnects = 0;
static uint32_t g_stat_sup_timeouts = 0;
static uint32_t g_stat_watchdog_kicks = 0;
static uint32_t g_stat_busy_pauses = 0;

static rvt_omron_bp_reading_t g_bp = {0};
static rvt_ble_hub_vitals_t   g_hub = {0};

static int hub_gap_event(struct ble_gap_event *event, void *arg);

static void set_state(const char *st)
{
    snprintf(g_state, sizeof(g_state), "%s", st);
}

static void format_addr(const ble_addr_t *addr, char *out, size_t len)
{
    snprintf(out, len, "%02X:%02X:%02X:%02X:%02X:%02X",
             addr->val[5], addr->val[4], addr->val[3],
             addr->val[2], addr->val[1], addr->val[0]);
}

static bool decode_sfloat(uint16_t raw, float *out)
{
    if (raw == 0x07FF || raw == 0x0800 || raw == 0x07FE ||
        raw == 0x0802 || raw == 0x0801) {
        return false;
    }
    int16_t mantissa = (int16_t)(raw & 0x0FFF);
    if (mantissa >= 0x0800) mantissa -= 0x1000;
    int8_t exponent = (int8_t)((raw >> 12) & 0x0F);
    if (exponent >= 0x08) exponent -= 0x10;

    float v = (float)mantissa;
    while (exponent > 0) { v *= 10.0f; exponent--; }
    while (exponent < 0) { v *= 0.1f;  exponent++; }
    *out = v;
    return true;
}

static void schedule_release(int slot)
{
    int64_t now = esp_timer_get_time();
    g_slots[slot].rx_count++;
    g_slots[slot].updated_us = now;
    g_slots[slot].cooldown_until_us = now + 12000000LL; /* 12s fairness cooldown */
    /* Sliding 800ms idle window after the latest record so multi-record
     * Omron history bursts finish and preserve the newest reading. */
    g_release_at_us = now + 800000LL;
}

static void parse_bp_0x2a35(const uint8_t *buf, uint16_t len)
{
    if (len < 7) return;
    uint8_t flags = buf[0];
    bool is_kpa = (flags & 0x01) != 0;

    float sys = 0.0f, dia = 0.0f, map = 0.0f, pulse = 0.0f;
    uint16_t raw_sys = (uint16_t)buf[1] | ((uint16_t)buf[2] << 8);
    uint16_t raw_dia = (uint16_t)buf[3] | ((uint16_t)buf[4] << 8);
    uint16_t raw_map = (uint16_t)buf[5] | ((uint16_t)buf[6] << 8);

    if (!decode_sfloat(raw_sys, &sys) || !decode_sfloat(raw_dia, &dia)) return;
    bool has_map = decode_sfloat(raw_map, &map);

    if (is_kpa) {
        sys *= 7.50062f;
        dia *= 7.50062f;
        if (has_map) map *= 7.50062f;
    }

    uint16_t off = 7;
    if (flags & 0x02) off += 7;
    int16_t pulse_bpm = 0;
    if ((flags & 0x04) && (off + 2 <= len)) {
        uint16_t raw_pr = (uint16_t)buf[off] | ((uint16_t)buf[off + 1] << 8);
        if (decode_sfloat(raw_pr, &pulse) && pulse > 20.0f && pulse < 250.0f) {
            pulse_bpm = (int16_t)(pulse + 0.5f);
        }
    }

    int64_t now = esp_timer_get_time();
    g_bp.systolic_mmhg  = (int16_t)(sys + 0.5f);
    g_bp.diastolic_mmhg = (int16_t)(dia + 0.5f);
    g_bp.map_mmhg       = has_map ? (int16_t)(map + 0.5f) : 0;
    g_bp.pulse_bpm      = pulse_bpm;
    g_bp.rx_count++;
    g_bp.updated_us     = now;
    g_bp.valid          = true;

    g_hub.bp_valid       = true;
    g_hub.systolic_mmhg  = g_bp.systolic_mmhg;
    g_hub.diastolic_mmhg = g_bp.diastolic_mmhg;
    g_hub.map_mmhg       = g_bp.map_mmhg;
    g_hub.bp_pulse_bpm   = pulse_bpm;

    set_state("RX_BP_OK");
    schedule_release(SLOT_BP);
}

static void parse_plx_0x2a5e(const uint8_t *buf, uint16_t len)
{
    if (len < 5) return;
    float spo2 = 0.0f, pr = 0.0f;
    uint16_t raw_spo2 = (uint16_t)buf[1] | ((uint16_t)buf[2] << 8);
    uint16_t raw_pr   = (uint16_t)buf[3] | ((uint16_t)buf[4] << 8);
    if (!decode_sfloat(raw_spo2, &spo2) || !decode_sfloat(raw_pr, &pr)) return;
    if (spo2 < 50.0f || spo2 > 100.0f) return;

    g_hub.spo2_valid    = true;
    g_hub.spo2_pct_x10  = (int16_t)(spo2 * 10.0f + 0.5f);
    if (pr > 20.0f && pr < 250.0f) {
        g_hub.plx_pulse_bpm = (int16_t)(pr + 0.5f);
    }
    set_state("RX_SPO2_OK");
    schedule_release(SLOT_SPO2);
}

static void parse_glucose_0x2a18(const uint8_t *buf, uint16_t len)
{
    if (len < 3) return;
    uint8_t flags = buf[0];
    bool is_mol = (flags & 0x04) != 0;
    uint16_t off = (len >= 12) ? 10 : 1; /* Full 12B+ SIG packet or compact 3B test */
    if ((flags & 0x01) && len >= 14) off += 2;
    if (off + 2 > len) return;

    float conc = 0.0f;
    uint16_t raw_conc = (uint16_t)buf[off] | ((uint16_t)buf[off + 1] << 8);
    if (!decode_sfloat(raw_conc, &conc) || conc <= 0.0f) return;

    /* SIG kg/L -> mg/dL (* 100000), SIG mol/L -> mg/dL (* 18015.6) */
    float mg_dl = is_mol ? (conc * 18015.6f) : (conc * 100000.0f);
    if (mg_dl < 10.0f || mg_dl > 900.0f) return;

    g_hub.glucose_valid = true;
    g_hub.glucose_mg_dl = (int16_t)(mg_dl + 0.5f);
    set_state("RX_GLUC_OK");
    schedule_release(SLOT_GLUCOSE);
}

static void begin_discovery(uint16_t conn_handle);

static int on_chr_read(uint16_t conn_handle, const struct ble_gatt_error *error,
                       struct ble_gatt_attr *attr, void *arg)
{
    (void)conn_handle; (void)arg;
    if (error->status == 0 && attr != NULL && attr->om != NULL) {
        uint16_t om_len = OS_MBUF_PKTLEN(attr->om);
        uint8_t buf[64];
        if (om_len > sizeof(buf)) om_len = sizeof(buf);
        if (ble_hs_mbuf_to_flat(attr->om, buf, om_len, NULL) == 0) {
            if (g_active_slot == SLOT_SPO2)         parse_plx_0x2a5e(buf, om_len);
            else if (g_active_slot == SLOT_GLUCOSE) parse_glucose_0x2a18(buf, om_len);
        }
    }
    return 0;
}

static int on_cccd_write(uint16_t conn_handle, const struct ble_gatt_error *error,
                         struct ble_gatt_attr *attr, void *arg)
{
    (void)attr; (void)arg;
    if (error->status == 0) {
        set_state("SUBSCRIBED");
        if ((g_active_slot == SLOT_SPO2 || g_active_slot == SLOT_GLUCOSE) &&
            (g_chr_props & BLE_GATT_CHR_PROP_READ)) {
            ble_gattc_read(conn_handle, g_chr_val_handle, on_chr_read, NULL);
        }
    } else if ((error->status == BLE_ATT_ERR_INSUFFICIENT_AUTHEN ||
                error->status == BLE_ATT_ERR_INSUFFICIENT_ENC) && !g_retried_sec) {
        g_retried_sec = true;
        set_state("PAIRING_ONDEMAND");
        ble_gap_security_initiate(conn_handle);
    } else {
        g_last_err = error->status;
        set_state("CCCD_ERR");
    }
    return 0;
}

static int on_disc_dsc(uint16_t conn_handle, const struct ble_gatt_error *error,
                       uint16_t chr_val_handle, const struct ble_gatt_dsc *dsc,
                       void *arg)
{
    (void)chr_val_handle; (void)arg;
    if (error->status == 0 && dsc != NULL) {
        if (ble_uuid_u16(&dsc->uuid.u) == 0x2902) {
            g_cccd_handle = dsc->handle;
        }
        return 0;
    }
    if (error->status == BLE_HS_EDONE) {
        if (g_cccd_handle != 0) {
            uint8_t val[2] = {0x02, 0x00}; /* Prefer Indicate if supported, else Notify */
            if (!(g_chr_props & BLE_GATT_CHR_PROP_INDICATE) &&
                (g_chr_props & BLE_GATT_CHR_PROP_NOTIFY)) {
                val[0] = 0x01;
            }
            int rc = ble_gattc_write_flat(conn_handle, g_cccd_handle, val,
                                          sizeof(val), on_cccd_write, NULL);
            if (rc != 0) g_last_err = rc;
        } else {
            set_state("NO_CCCD");
        }
    }
    return 0;
}

static bool chr_matches_slot(int slot, uint16_t u16)
{
    if (slot == SLOT_BP)      return u16 == 0x2A35;
    if (slot == SLOT_SPO2)    return (u16 == 0x2A5E || u16 == 0x2A5F);
    if (slot == SLOT_GLUCOSE) return u16 == 0x2A18;
    return false;
}

static int on_disc_chr(uint16_t conn_handle, const struct ble_gatt_error *error,
                       const struct ble_gatt_chr *chr, void *arg)
{
    (void)arg;
    if (error->status == 0 && chr != NULL) {
        uint16_t u16 = ble_uuid_u16(&chr->uuid.u);
        if (chr_matches_slot(g_active_slot, u16)) {
            g_chr_val_handle = chr->val_handle;
            g_chr_props      = chr->properties;
        }
        return 0;
    }
    if (error->status == BLE_HS_EDONE) {
        if (g_chr_val_handle != 0) {
            set_state("DISC_CCCD");
            int rc = ble_gattc_disc_all_dscs(conn_handle, g_chr_val_handle, g_svc_end,
                                             on_disc_dsc, NULL);
            if (rc != 0) g_last_err = rc;
        } else {
            set_state("NO_MEAS_CHR");
        }
    }
    return 0;
}

static int on_disc_svc(uint16_t conn_handle, const struct ble_gatt_error *error,
                       const struct ble_gatt_svc *service, void *arg)
{
    (void)arg;
    if (error->status == 0 && service != NULL) {
        g_svc_start = service->start_handle;
        g_svc_end   = service->end_handle;
        return 0;
    }
    if (error->status == BLE_HS_EDONE) {
        if (g_svc_start != 0) {
            set_state("DISC_CHRS");
            int rc = ble_gattc_disc_all_chrs(conn_handle, g_svc_start, g_svc_end,
                                             on_disc_chr, NULL);
            if (rc != 0) g_last_err = rc;
        } else {
            set_state("NO_TARGET_SVC");
        }
    }
    return 0;
}

static void begin_discovery(uint16_t conn_handle)
{
    if (g_active_slot < 0 || g_active_slot >= SLOT_COUNT) return;
    uint16_t svc = g_slots[g_active_slot].svc_uuid;
    set_state("DISC_SVC");
    int rc = ble_gattc_disc_svc_by_uuid(conn_handle, BLE_UUID16_DECLARE(svc),
                                        on_disc_svc, NULL);
    if (rc != 0) g_last_err = rc;
}

static int classify_adv(const struct ble_gap_disc_desc *disc, char *name_out, size_t nlen)
{
    struct ble_hs_adv_fields fields;
    memset(&fields, 0, sizeof(fields));
    if (ble_hs_adv_parse_fields(&fields, disc->data, disc->length_data) != 0) {
        return -1;
    }

    int slot = -1;
    for (uint8_t i = 0; i < fields.num_uuids16; i++) {
        uint16_t u = fields.uuids16[i].value;
        if (u == 0x1810) { slot = SLOT_BP; break; }
        if (u == 0x1822) { slot = SLOT_SPO2; break; }
        if (u == 0x1808) { slot = SLOT_GLUCOSE; break; }
    }

    name_out[0] = '\0';
    if (fields.name != NULL && fields.name_len > 0) {
        size_t cpy = fields.name_len < nlen - 1 ? fields.name_len : nlen - 1;
        memcpy(name_out, fields.name, cpy);
        name_out[cpy] = '\0';
        if (slot < 0) {
            if (strncasecmp(name_out, "BLESmart_", 9) == 0 ||
                strncasecmp(name_out, "OMRON", 5) == 0 ||
                strncasecmp(name_out, "HEM-", 4) == 0) {
                slot = SLOT_BP;
            }
        }
    }
    return slot;
}

static bool other_slot_ready(int skip_slot, int64_t now)
{
    for (int i = 0; i < SLOT_COUNT; i++) {
        if (i != skip_slot && now >= g_slots[i].cooldown_until_us) {
            return true;
        }
    }
    return false;
}

void rvt_omron_bp_start_scan(void)
{
    g_scan_enabled = true;
    if (!g_ble_synced || g_busy_pause || g_scanning ||
        g_conn_handle != BLE_HS_CONN_HANDLE_NONE) {
        return;
    }
    struct ble_gap_disc_params dp;
    memset(&dp, 0, sizeof(dp));
    dp.itvl = 0x00A0;   /* 100 ms interval (30% duty cycle) */
    dp.window = 0x0030; /* 30 ms window */
    dp.passive = 0;
    dp.filter_duplicates = 0;

    int rc = ble_gap_disc(g_own_addr_type, BLE_HS_FOREVER, &dp, hub_gap_event, NULL);
    if (rc == 0 || rc == BLE_HS_EALREADY) {
        g_scanning = true;
        set_state("SCANNING");
    } else {
        g_last_err = rc;
        set_state("SCAN_ERR");
    }
}

static int hub_gap_event(struct ble_gap_event *event, void *arg)
{
    (void)arg;
    switch (event->type) {
    case BLE_GAP_EVENT_DISC: {
        if (g_conn_handle != BLE_HS_CONN_HANDLE_NONE || g_busy_pause) return 0;
        char nbuf[24];
        int slot = classify_adv(&event->disc, nbuf, sizeof(nbuf));
        if (slot < 0) return 0;

        int64_t now = esp_timer_get_time();
        if (now < g_slots[slot].cooldown_until_us && other_slot_ready(slot, now)) {
            return 0; /* Yield slot to other sensors during cooldown */
        }

        g_active_slot = slot;
        format_addr(&event->disc.addr, g_slots[slot].peer_mac, sizeof(g_slots[slot].peer_mac));
        if (nbuf[0] != '\0') {
            snprintf(g_slots[slot].peer_name, sizeof(g_slots[slot].peer_name), "%s", nbuf);
        }

        ble_gap_disc_cancel();
        g_scanning = false;
        set_state("CONNECTING");

        int rc = ble_gap_connect(g_own_addr_type, &event->disc.addr, 8000,
                                 NULL, hub_gap_event, NULL);
        if (rc != 0) {
            g_last_err = rc;
            g_active_slot = -1;
            set_state("CONN_INIT_ERR");
            rvt_omron_bp_start_scan();
        }
        return 0;
    }

    case BLE_GAP_EVENT_DISC_COMPLETE:
        g_scanning = false;
        if (g_scan_enabled && !g_busy_pause && g_conn_handle == BLE_HS_CONN_HANDLE_NONE) {
            rvt_omron_bp_start_scan();
        }
        return 0;

    case BLE_GAP_EVENT_CONNECT: {
        if (event->connect.status != 0) {
            g_last_err = event->connect.status;
            g_conn_handle = BLE_HS_CONN_HANDLE_NONE;
            g_active_slot = -1;
            set_state("CONN_FAILED");
            rvt_omron_bp_start_scan();
            return 0;
        }
        g_stat_connects++;
        g_conn_handle   = event->connect.conn_handle;
        g_conn_start_us = esp_timer_get_time();
        g_release_at_us = 0;
        g_svc_start     = 0;
        g_svc_end       = 0;
        g_chr_val_handle = 0;
        g_cccd_handle   = 0;
        g_retried_sec   = false;

        /* Relaxed interval (30-50ms) + 4s supervision timeout survives NVS flash commits */
        struct ble_gap_upd_params upd;
        memset(&upd, 0, sizeof(upd));
        upd.itvl_min = 24;
        upd.itvl_max = 40;
        upd.latency = 0;
        upd.supervision_timeout = 400;
        ble_gap_update_params(g_conn_handle, &upd);

        if (g_active_slot == SLOT_BP) {
            set_state("PAIRING_OMRON");
            ble_gap_security_initiate(g_conn_handle);
        } else {
            begin_discovery(g_conn_handle);
        }
        return 0;
    }

    case BLE_GAP_EVENT_ENC_CHANGE:
        if (event->enc_change.status == 0) {
            begin_discovery(g_conn_handle);
        } else {
            g_last_err = event->enc_change.status;
            if (!g_retried_sec) {
                g_retried_sec = true;
                struct ble_gap_conn_desc desc;
                if (ble_gap_conn_find(g_conn_handle, &desc) == 0) {
                    ble_store_util_delete_peer(&desc.peer_id_addr);
                }
                set_state("REPAIRING");
                ble_gap_security_initiate(g_conn_handle);
            } else {
                set_state("ENC_FAILED");
                ble_gap_terminate(g_conn_handle, BLE_ERR_REM_USER_CONN_TERM);
            }
        }
        return 0;

    case BLE_GAP_EVENT_REPEAT_PAIRING: {
        struct ble_gap_conn_desc desc;
        if (ble_gap_conn_find(event->repeat_pairing.conn_handle, &desc) == 0) {
            ble_store_util_delete_peer(&desc.peer_id_addr);
        }
        return BLE_GAP_REPEAT_PAIRING_RETRY;
    }

    case BLE_GAP_EVENT_NOTIFY_RX: {
        uint16_t om_len = OS_MBUF_PKTLEN(event->notify_rx.om);
        uint8_t buf[64];
        if (om_len > sizeof(buf)) om_len = sizeof(buf);
        if (ble_hs_mbuf_to_flat(event->notify_rx.om, buf, om_len, NULL) == 0) {
            if (g_active_slot == SLOT_BP)      parse_bp_0x2a35(buf, om_len);
            else if (g_active_slot == SLOT_SPO2)    parse_plx_0x2a5e(buf, om_len);
            else if (g_active_slot == SLOT_GLUCOSE) parse_glucose_0x2a18(buf, om_len);
        }
        return 0;
    }

    case BLE_GAP_EVENT_DISCONNECT:
        g_stat_disconnects++;
        if (event->disconnect.reason == 520 || event->disconnect.reason == 8) {
            g_stat_sup_timeouts++;
        }
        g_conn_handle   = BLE_HS_CONN_HANDLE_NONE;
        g_active_slot   = -1;
        g_release_at_us = 0;
        set_state("IDLE_SCAN");
        if (g_scan_enabled && !g_busy_pause) {
            rvt_omron_bp_start_scan();
        }
        return 0;

    default:
        return 0;
    }
}

void rvt_ble_hub_tick(void)
{
    if (g_conn_handle == BLE_HS_CONN_HANDLE_NONE) return;
    int64_t now = esp_timer_get_time();

    if (g_release_at_us > 0 && now >= g_release_at_us) {
        g_release_at_us = 0;
        ble_gap_terminate(g_conn_handle, BLE_ERR_REM_USER_CONN_TERM);
        return;
    }
    int64_t max_conn_us = (g_active_slot == SLOT_BP) ? 15000000LL : 8000000LL;
    if (g_conn_start_us > 0 && (now - g_conn_start_us) > max_conn_us) {
        g_stat_watchdog_kicks++;
        g_conn_start_us = 0;
        if (g_active_slot >= 0 && g_active_slot < SLOT_COUNT) {
            g_slots[g_active_slot].cooldown_until_us = now + 15000000LL;
        }
        ble_gap_terminate(g_conn_handle, BLE_ERR_REM_USER_CONN_TERM);
    }
}

void rvt_ble_hub_set_busy(bool busy)
{
    g_busy_pause = busy;
    if (busy) {
        g_stat_busy_pauses++;
        if (g_scanning) {
            ble_gap_disc_cancel();
            g_scanning = false;
        }
    } else if (g_scan_enabled && g_conn_handle == BLE_HS_CONN_HANDLE_NONE) {
        rvt_omron_bp_start_scan();
    }
}

void rvt_omron_bp_on_ble_sync(uint8_t own_addr_type)
{
    g_own_addr_type = own_addr_type;
    g_ble_synced = true;
    rvt_omron_bp_start_scan();
}

void rvt_omron_bp_on_ble_reset(void)
{
    g_ble_synced = false;
    g_scanning = false;
    g_conn_handle = BLE_HS_CONN_HANDLE_NONE;
    g_active_slot = -1;
    set_state("BLE_RESET");
}

void rvt_omron_bp_unpair_all(void)
{
    if (g_conn_handle != BLE_HS_CONN_HANDLE_NONE) {
        ble_gap_terminate(g_conn_handle, BLE_ERR_REM_USER_CONN_TERM);
    }
    ble_store_clear();
    memset(&g_bp, 0, sizeof(g_bp));
    memset(&g_hub, 0, sizeof(g_hub));
    for (int i = 0; i < SLOT_COUNT; i++) {
        snprintf(g_slots[i].peer_mac, sizeof(g_slots[i].peer_mac), "-");
        snprintf(g_slots[i].peer_name, sizeof(g_slots[i].peer_name), "-");
        g_slots[i].rx_count = 0;
        g_slots[i].updated_us = 0;
        g_slots[i].cooldown_until_us = 0;
    }
    g_last_err = 0;
    set_state("UNPAIRED");
    rvt_omron_bp_start_scan();
}

bool rvt_omron_bp_get_latest(rvt_omron_bp_reading_t *out)
{
    if (!out || !g_bp.valid) return false;
    *out = g_bp;
    return true;
}

void rvt_ble_hub_get_vitals(rvt_ble_hub_vitals_t *out)
{
    if (out) *out = g_hub;
}

void rvt_omron_bp_cli_status(void (*print_fn)(const char *s))
{
    char line[160];
    ble_addr_t peers[4];
    int num_peers = 0;
    ble_store_util_bonded_peers(peers, &num_peers, 4);

    snprintf(line, sizeof(line),
             "BLE Hub : state=%s active=%s bonds=%d err=%d | conn=%lu disc=%lu sup_tmo=%lu wdt=%lu",
             g_state,
             (g_active_slot >= 0 ? g_slots[g_active_slot].label : "none"),
             num_peers, g_last_err,
             (unsigned long)g_stat_connects,
             (unsigned long)g_stat_disconnects,
             (unsigned long)g_stat_sup_timeouts,
             (unsigned long)g_stat_watchdog_kicks);
    print_fn(line);

    int64_t now = esp_timer_get_time();
    for (int i = 0; i < SLOT_COUNT; i++) {
        uint32_t age = g_slots[i].updated_us > 0
            ? (uint32_t)((now - g_slots[i].updated_us) / 1000000ULL) : 0;
        snprintf(line, sizeof(line), "  %-12s peer=%-16s mac=%-17s rx=%lu age=%us",
                 g_slots[i].label, g_slots[i].peer_name, g_slots[i].peer_mac,
                 (unsigned long)g_slots[i].rx_count, (unsigned int)age);
        print_fn(line);
    }

    snprintf(line, sizeof(line),
             "Vitals  : BP=%d/%d mmHg (HR %d) | SpO2=%d.%d%% (HR %d) | Glucose=%d mg/dL",
             g_hub.bp_valid ? g_hub.systolic_mmhg : 0,
             g_hub.bp_valid ? g_hub.diastolic_mmhg : 0,
             g_hub.bp_pulse_bpm,
             g_hub.spo2_valid ? (g_hub.spo2_pct_x10 / 10) : 0,
             g_hub.spo2_valid ? (g_hub.spo2_pct_x10 % 10) : 0,
             g_hub.plx_pulse_bpm,
             g_hub.glucose_valid ? g_hub.glucose_mg_dl : -1);
    print_fn(line);
}
