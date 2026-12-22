#include "storage/nvs_ring_buffer.h"
#include "esp_log.h"
#include "nvs_flash.h"
#include "nvs.h"
#ifndef RVT_NATIVE_HOST
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#endif
#include <stdio.h>
#include <string.h>

static const char *TAG = "nvs_ring";

static nvs_handle_t g_nvs = 0;
static bool g_nvs_open = false;

static ActiveEncounter_t s_ring_buf[RVT_RING_RECORDS];
static uint32_t s_ring_idx = 0;
static bool s_ring_loaded = false;
#ifndef RVT_NATIVE_HOST
static StaticSemaphore_t s_ring_mtx_cb;
static SemaphoreHandle_t s_ring_mtx = NULL;
#endif

static void slot_key(uint32_t slot, char out[8])
{
    snprintf(out, 8, "e%02u", (unsigned)(slot % RVT_RING_RECORDS));
}

static void load_ring_locked(void)
{
    if (s_ring_loaded || !g_nvs_open) return;
    memset(s_ring_buf, 0, sizeof(s_ring_buf));
    /* Remove any legacy monolithic 49KB blob that exceeded 24K NVS partition */
    nvs_erase_key(g_nvs, RVT_NVS_KEY_RING);
    size_t sz = sizeof(s_ring_idx);
    if (nvs_get_blob(g_nvs, RVT_NVS_KEY_RINGIDX, &s_ring_idx, &sz) != ESP_OK ||
        s_ring_idx >= RVT_RING_RECORDS) {
        s_ring_idx = 0;
    }
    for (uint32_t i = 0; i < RVT_RING_RECORDS; i++) {
        char k[8];
        slot_key(i, k);
        size_t esz = sizeof(ActiveEncounter_t);
        if (nvs_get_blob(g_nvs, k, &s_ring_buf[i], &esz) != ESP_OK ||
            esz != sizeof(ActiveEncounter_t)) {
            memset(&s_ring_buf[i], 0, sizeof(ActiveEncounter_t));
        }
    }
    s_ring_loaded = true;
}

static inline void ring_lock(void)
{
#ifndef RVT_NATIVE_HOST
    if (!s_ring_mtx) {
        s_ring_mtx = xSemaphoreCreateMutexStatic(&s_ring_mtx_cb);
    }
    xSemaphoreTake(s_ring_mtx, portMAX_DELAY);
#endif
}

static inline void ring_unlock(void)
{
#ifndef RVT_NATIVE_HOST
    if (s_ring_mtx) {
        xSemaphoreGive(s_ring_mtx);
    }
#endif
}

/*--------------------------------------------------------------------------
 * Init NVS namespace (encrypted at rest via CONFIG_NVS_ENCRYPTION).
 *--------------------------------------------------------------------------*/
esp_err_t rvt_nvs_ring_init(void)
{
#ifndef RVT_NATIVE_HOST
    if (!s_ring_mtx) {
        s_ring_mtx = xSemaphoreCreateMutexStatic(&s_ring_mtx_cb);
    }
#endif
    if (g_nvs_open) return ESP_OK;
    esp_err_t err = nvs_open(RVT_NVS_NS, NVS_READWRITE, &g_nvs);
    if (err != ESP_OK) return err;
    g_nvs_open = true;
    ESP_LOGI(TAG, "NVS namespace '%s' opened", RVT_NVS_NS);
    return ESP_OK;
}

/*--------------------------------------------------------------------------
 * Monotonic encounter sequence counter.
 *--------------------------------------------------------------------------*/
uint32_t rvt_nvs_ring_next_seq(void)
{
    if (!g_nvs_open) rvt_nvs_ring_init();
    uint32_t seq = 0;
    size_t sz = sizeof(seq);
    esp_err_t err = nvs_get_blob(g_nvs, RVT_NVS_KEY_SEQ, &seq, &sz);
    if (err != ESP_OK) seq = 0;
    seq++;
    nvs_set_blob(g_nvs, RVT_NVS_KEY_SEQ, &seq, sizeof(seq));
    nvs_commit(g_nvs);
    return seq;
}

/*--------------------------------------------------------------------------
 * Store signed NEWS2 ruleset.
 *--------------------------------------------------------------------------*/
esp_err_t rvt_nvs_ring_store_ruleset(const uint8_t *ruleset, size_t len)
{
    if (!g_nvs_open) rvt_nvs_ring_init();
    if (!ruleset || len == 0 || len > 4096) return ESP_ERR_INVALID_ARG;
    esp_err_t err = nvs_set_blob(g_nvs, RVT_NVS_KEY_RULE, ruleset, len);
    if (err != ESP_OK) return err;
    return nvs_commit(g_nvs);
}

/*--------------------------------------------------------------------------
 * 50-record offline ring buffer of ActiveEncounter_t.
 * Stored as 50 distinct NVS blobs ("e00".."e49") plus a write index.
 *--------------------------------------------------------------------------*/
esp_err_t rvt_nvs_ring_append_encounter(const ActiveEncounter_t *enc)
{
    if (!g_nvs_open) rvt_nvs_ring_init();
    if (!enc) return ESP_ERR_INVALID_ARG;

    ring_lock();
    load_ring_locked();

    uint32_t write_slot = s_ring_idx;
    s_ring_buf[write_slot] = *enc;
    s_ring_buf[write_slot].valid = 1;
    s_ring_idx = (s_ring_idx + 1) % RVT_RING_RECORDS;

    char k[8];
    slot_key(write_slot, k);
    esp_err_t err = nvs_set_blob(g_nvs, k, &s_ring_buf[write_slot], sizeof(ActiveEncounter_t));
    if (err == ESP_OK) {
        nvs_set_blob(g_nvs, RVT_NVS_KEY_RINGIDX, &s_ring_idx, sizeof(s_ring_idx));
        err = nvs_commit(g_nvs);
    }
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "NVS slot %s persist failed (%s); kept in RAM ring",
                 k, esp_err_to_name(err));
    }
    ring_unlock();
    return ESP_OK;
}

esp_err_t rvt_nvs_ring_mark_synced(const rvt_uuid_t *encounter_id)
{
    if (!g_nvs_open) rvt_nvs_ring_init();
    if (!encounter_id) return ESP_ERR_INVALID_ARG;

    ring_lock();
    load_ring_locked();

    bool found = false;
    for (int i = 0; i < RVT_RING_RECORDS; i++) {
        if (s_ring_buf[i].valid &&
            memcmp(s_ring_buf[i].encounter_id.bytes, encounter_id->bytes, RVT_UUID_LEN) == 0) {
            s_ring_buf[i].synced = 1;
            found = true;
            char k[8];
            slot_key((uint32_t)i, k);
            nvs_set_blob(g_nvs, k, &s_ring_buf[i], sizeof(ActiveEncounter_t));
        }
    }
    if (!found) {
        ring_unlock();
        return ESP_ERR_NOT_FOUND;
    }

    esp_err_t err = nvs_commit(g_nvs);
    ring_unlock();
    return err;
}

size_t rvt_nvs_ring_read_pending(ActiveEncounter_t *out, size_t max_count)
{
    if (!g_nvs_open) rvt_nvs_ring_init();
    if (!out || max_count == 0) return 0;

    ring_lock();
    load_ring_locked();
    size_t n = 0;
    for (int i = 0; i < RVT_RING_RECORDS && n < max_count; i++) {
        if (s_ring_buf[i].valid && !s_ring_buf[i].synced) {
            out[n++] = s_ring_buf[i];
        }
    }
    ring_unlock();
    return n;
}

size_t rvt_nvs_ring_pending_count(void)
{
    if (!g_nvs_open) rvt_nvs_ring_init();

    ring_lock();
    load_ring_locked();
    size_t n = 0;
    for (int i = 0; i < RVT_RING_RECORDS; i++) {
        if (s_ring_buf[i].valid && !s_ring_buf[i].synced) n++;
    }
    ring_unlock();
    return n;
}

/*--------------------------------------------------------------------------
 * Persistent NVS error log: fixed-size entry ring, stored as one blob plus
 * a write index. Oldest entries are evicted when full.
 *--------------------------------------------------------------------------*/
esp_err_t rvt_nvs_error_log_append(uint8_t subsystem, uint8_t error_code, uint32_t cursor)
{
    if (!g_nvs_open) rvt_nvs_ring_init();

    rvt_error_log_entry_t ring[RVT_ERRLOG_RECORDS];
    uint32_t idx = 0;
    size_t sz = sizeof(ring);
    esp_err_t err = nvs_get_blob(g_nvs, RVT_NVS_KEY_ERRLOG, ring, &sz);
    if (err != ESP_OK) {
        memset(ring, 0, sizeof(ring));
        idx = 0;
    } else {
        sz = sizeof(idx);
        nvs_get_blob(g_nvs, RVT_NVS_KEY_ERRIDX, &idx, &sz);
        if (idx >= RVT_ERRLOG_RECORDS) idx = 0;
    }

    rvt_error_log_entry_t *e = &ring[idx];
    e->ts_utc = 0;
    e->subsystem = subsystem;
    e->error_code = error_code;
    e->pad[0] = e->pad[1] = 0;
    e->cursor = cursor;
    idx = (idx + 1) % RVT_ERRLOG_RECORDS;

    err = nvs_set_blob(g_nvs, RVT_NVS_KEY_ERRLOG, ring, sizeof(ring));
    if (err != ESP_OK) return err;
    err = nvs_set_blob(g_nvs, RVT_NVS_KEY_ERRIDX, &idx, sizeof(idx));
    if (err != ESP_OK) return err;
    return nvs_commit(g_nvs);
}

size_t rvt_nvs_error_log_read(rvt_error_log_entry_t *out, size_t max_count)
{
    if (!g_nvs_open) rvt_nvs_ring_init();
    if (!out || max_count == 0) return 0;
    rvt_error_log_entry_t ring[RVT_ERRLOG_RECORDS];
    uint32_t idx = 0;
    size_t sz = sizeof(ring);
    esp_err_t err = nvs_get_blob(g_nvs, RVT_NVS_KEY_ERRLOG, ring, &sz);
    if (err != ESP_OK) return 0;
    sz = sizeof(idx);
    nvs_get_blob(g_nvs, RVT_NVS_KEY_ERRIDX, &idx, &sz);
    size_t n = 0;
    for (uint32_t i = 0; i < RVT_ERRLOG_RECORDS && n < max_count; i++) {
        uint32_t pos = (idx + i) % RVT_ERRLOG_RECORDS;
        if (ring[pos].subsystem != 0 || ring[pos].error_code != 0) {
            out[n++] = ring[pos];
        }
    }
    return n;
}
