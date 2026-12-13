#include "storage/nvs_ring_buffer.h"
#include "esp_log.h"
#include "nvs_flash.h"
#include "nvs.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include <string.h>

static const char *TAG = "nvs_ring";

static nvs_handle_t g_nvs = 0;
static bool g_nvs_open = false;

static ActiveEncounter_t s_ring_buf[RVT_RING_RECORDS];
static StaticSemaphore_t s_ring_mtx_cb;
static SemaphoreHandle_t s_ring_mtx = NULL;

static inline void ring_lock(void)
{
    if (!s_ring_mtx) {
        s_ring_mtx = xSemaphoreCreateMutexStatic(&s_ring_mtx_cb);
    }
    xSemaphoreTake(s_ring_mtx, portMAX_DELAY);
}

static inline void ring_unlock(void)
{
    if (s_ring_mtx) {
        xSemaphoreGive(s_ring_mtx);
    }
}

/*--------------------------------------------------------------------------
 * Init NVS namespace (encrypted at rest via CONFIG_NVS_ENCRYPTION).
 *--------------------------------------------------------------------------*/
esp_err_t rvt_nvs_ring_init(void)
{
    if (!s_ring_mtx) {
        s_ring_mtx = xSemaphoreCreateMutexStatic(&s_ring_mtx_cb);
    }
    if (g_nvs_open) return ESP_OK;
    esp_err_t err = nvs_open(RVT_NVS_NS, NVS_READWRITE, &g_nvs);
    if (err != ESP_OK) return err;
    g_nvs_open = true;
    ESP_LOGI(TAG, "NVS namespace '%s' opened (encrypted)", RVT_NVS_NS);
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
 * Stored as a single NVS blob: [ActiveEncounter_t x 50][uint32 write_idx].
 *--------------------------------------------------------------------------*/
esp_err_t rvt_nvs_ring_append_encounter(const ActiveEncounter_t *enc)
{
    if (!g_nvs_open) rvt_nvs_ring_init();
    if (!enc) return ESP_ERR_INVALID_ARG;

    ring_lock();
    uint32_t idx = 0;
    size_t sz = sizeof(s_ring_buf);
    esp_err_t err = nvs_get_blob(g_nvs, RVT_NVS_KEY_RING, s_ring_buf, &sz);
    if (err != ESP_OK) {
        memset(s_ring_buf, 0, sizeof(s_ring_buf));
        idx = 0;
    } else {
        sz = sizeof(idx);
        nvs_get_blob(g_nvs, RVT_NVS_KEY_RINGIDX, &idx, &sz);
        if (idx >= RVT_RING_RECORDS) idx = 0;
    }

    s_ring_buf[idx] = *enc;
    idx = (idx + 1) % RVT_RING_RECORDS;

    err = nvs_set_blob(g_nvs, RVT_NVS_KEY_RING, s_ring_buf, sizeof(s_ring_buf));
    if (err != ESP_OK) {
        ring_unlock();
        return err;
    }
    err = nvs_set_blob(g_nvs, RVT_NVS_KEY_RINGIDX, &idx, sizeof(idx));
    if (err != ESP_OK) {
        ring_unlock();
        return err;
    }
    err = nvs_commit(g_nvs);
    ring_unlock();
    return err;
}

esp_err_t rvt_nvs_ring_mark_synced(const rvt_uuid_t *encounter_id)
{
    if (!g_nvs_open) rvt_nvs_ring_init();
    if (!encounter_id) return ESP_ERR_INVALID_ARG;

    ring_lock();
    uint32_t idx = 0;
    size_t sz = sizeof(s_ring_buf);
    esp_err_t err = nvs_get_blob(g_nvs, RVT_NVS_KEY_RING, s_ring_buf, &sz);
    if (err != ESP_OK) {
        ring_unlock();
        return err;
    }
    sz = sizeof(idx);
    nvs_get_blob(g_nvs, RVT_NVS_KEY_RINGIDX, &idx, &sz);

    bool found = false;
    for (int i = 0; i < RVT_RING_RECORDS; i++) {
        if (memcmp(s_ring_buf[i].encounter_id.bytes, encounter_id->bytes, RVT_UUID_LEN) == 0) {
            s_ring_buf[i].synced = 1;
            found = true;
        }
    }
    if (!found) {
        ring_unlock();
        return ESP_ERR_NOT_FOUND;
    }

    err = nvs_set_blob(g_nvs, RVT_NVS_KEY_RING, s_ring_buf, sizeof(s_ring_buf));
    if (err != ESP_OK) {
        ring_unlock();
        return err;
    }
    err = nvs_commit(g_nvs);
    ring_unlock();
    return err;
}

size_t rvt_nvs_ring_read_pending(ActiveEncounter_t *out, size_t max_count)
{
    if (!g_nvs_open) rvt_nvs_ring_init();
    if (!out || max_count == 0) return 0;

    ring_lock();
    size_t sz = sizeof(s_ring_buf);
    esp_err_t err = nvs_get_blob(g_nvs, RVT_NVS_KEY_RING, s_ring_buf, &sz);
    if (err != ESP_OK) {
        ring_unlock();
        return 0;
    }
    size_t n = 0;
    for (int i = 0; i < RVT_RING_RECORDS && n < max_count; i++) {
        if (s_ring_buf[i].encounter_id.bytes[0] != 0 && !s_ring_buf[i].synced) {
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
    size_t sz = sizeof(s_ring_buf);
    esp_err_t err = nvs_get_blob(g_nvs, RVT_NVS_KEY_RING, s_ring_buf, &sz);
    if (err != ESP_OK) {
        ring_unlock();
        return 0;
    }
    size_t n = 0;
    for (int i = 0; i < RVT_RING_RECORDS; i++) {
        if (s_ring_buf[i].encounter_id.bytes[0] != 0 && !s_ring_buf[i].synced) n++;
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
