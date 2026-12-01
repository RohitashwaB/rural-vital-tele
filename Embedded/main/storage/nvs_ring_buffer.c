#include "storage/nvs_ring_buffer.h"
#include "esp_log.h"
#include "nvs_flash.h"
#include "nvs.h"
#include <string.h>

static const char *TAG = "nvs_ring";

static nvs_handle_t g_nvs = 0;
static bool g_nvs_open = false;

/*--------------------------------------------------------------------------
 * Init NVS namespace (encrypted at rest via CONFIG_NVS_ENCRYPTION).
 *--------------------------------------------------------------------------*/
esp_err_t rvt_nvs_ring_init(void)
{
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

    ActiveEncounter_t ring[RVT_RING_RECORDS];
    uint32_t idx = 0;
    size_t sz = sizeof(ring);
    esp_err_t err = nvs_get_blob(g_nvs, RVT_NVS_KEY_RING, ring, &sz);
    if (err != ESP_OK) {
        memset(ring, 0, sizeof(ring));
        idx = 0;
    } else {
        sz = sizeof(idx);
        nvs_get_blob(g_nvs, RVT_NVS_KEY_RINGIDX, &idx, &sz);
        if (idx >= RVT_RING_RECORDS) idx = 0;
    }

    ring[idx] = *enc;
    idx = (idx + 1) % RVT_RING_RECORDS;

    err = nvs_set_blob(g_nvs, RVT_NVS_KEY_RING, ring, sizeof(ring));
    if (err != ESP_OK) return err;
    err = nvs_set_blob(g_nvs, RVT_NVS_KEY_RINGIDX, &idx, sizeof(idx));
    if (err != ESP_OK) return err;
    return nvs_commit(g_nvs);
}

esp_err_t rvt_nvs_ring_mark_synced(const rvt_uuid_t *encounter_id)
{
    (void)encounter_id;
    /* Stub: scan ring, set synced=1, rewrite blob. */
    return ESP_OK;
}

size_t rvt_nvs_ring_read_pending(ActiveEncounter_t *out, size_t max_count)
{
    if (!g_nvs_open) rvt_nvs_ring_init();
    if (!out || max_count == 0) return 0;
    ActiveEncounter_t ring[RVT_RING_RECORDS];
    size_t sz = sizeof(ring);
    esp_err_t err = nvs_get_blob(g_nvs, RVT_NVS_KEY_RING, ring, &sz);
    if (err != ESP_OK) return 0;
    size_t n = 0;
    for (int i = 0; i < RVT_RING_RECORDS && n < max_count; i++) {
        if (ring[i].encounter_id.bytes[0] != 0 && !ring[i].synced) {
            out[n++] = ring[i];
        }
    }
    return n;
}
