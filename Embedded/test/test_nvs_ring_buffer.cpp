#include <unity.h>
#include <cstring>
#include <map>
#include <string>
#include <vector>

#include "nvs.h"

namespace {
std::map<std::string, std::vector<uint8_t>> g_store;
}

extern "C" {
esp_err_t nvs_open(const char *, nvs_open_mode_t, nvs_handle_t *handle) {
    *handle = 1;
    return ESP_OK;
}
esp_err_t nvs_close(nvs_handle_t) { return ESP_OK; }
esp_err_t nvs_commit(nvs_handle_t) { return ESP_OK; }
esp_err_t nvs_erase_key(nvs_handle_t, const char *key) {
    g_store.erase(key);
    return ESP_OK;
}
esp_err_t nvs_get_blob(nvs_handle_t, const char *key, void *data, size_t *len) {
    auto it = g_store.find(key);
    if (it == g_store.end()) return ESP_ERR_NVS_NOT_FOUND;
    if (!data) {
        *len = it->second.size();
        return ESP_OK;
    }
    if (*len < it->second.size()) return ESP_ERR_NVS_INVALID_LENGTH;
    std::memcpy(data, it->second.data(), it->second.size());
    *len = it->second.size();
    return ESP_OK;
}
esp_err_t nvs_set_blob(nvs_handle_t, const char *key, const void *data, size_t len) {
    const uint8_t *p = static_cast<const uint8_t *>(data);
    g_store[key] = std::vector<uint8_t>(p, p + len);
    return ESP_OK;
}

#include "../main/storage/nvs_ring_buffer.c"

void test_nvs_ring_buffer_durability_and_zero_uuid(void) {
    g_store.clear();
    g_nvs_open = false;
    s_ring_loaded = false;
    s_ring_idx = 0;
    std::memset(s_ring_buf, 0, sizeof(s_ring_buf));

    TEST_ASSERT_EQUAL(ESP_OK, rvt_nvs_ring_init());

    // Append 20 encounters (> old 8-slot wrap limit); slot 0 has leading 0x00 byte
    for (int i = 0; i < 20; i++) {
        ActiveEncounter_t enc;
        std::memset(&enc, 0, sizeof(enc));
        enc.encounter_id.bytes[0] = static_cast<uint8_t>(i); // i=0 -> leading 0x00!
        enc.encounter_id.bytes[15] = static_cast<uint8_t>(0xA0 + i);
        enc.recorded_at_rtc = static_cast<uint32_t>(1797935400U + i);
        TEST_ASSERT_EQUAL(ESP_OK, rvt_nvs_ring_append_encounter(&enc));
    }

    // All 20 records must be pending (including slot 0 whose UUID starts with 0x00)
    TEST_ASSERT_EQUAL_UINT32(20U, static_cast<uint32_t>(rvt_nvs_ring_pending_count()));

    // Verify 20 distinct flash keys exist ("e00".."e19")
    for (int i = 0; i < 20; i++) {
        char k[8];
        std::snprintf(k, sizeof(k), "e%02d", i);
        TEST_ASSERT_TRUE(g_store.find(k) != g_store.end());
    }

    // Mark slot 10 synced; slot 2 (previously sharing 10 % 8 == 2) must stay pending
    rvt_uuid_t id10;
    std::memset(&id10, 0, sizeof(id10));
    id10.bytes[0] = 10;
    id10.bytes[15] = static_cast<uint8_t>(0xA0 + 10);
    TEST_ASSERT_EQUAL(ESP_OK, rvt_nvs_ring_mark_synced(&id10));
    TEST_ASSERT_EQUAL_UINT32(19U, static_cast<uint32_t>(rvt_nvs_ring_pending_count()));

    // Simulate power loss / reboot by wiping RAM state and reloading from NVS
    s_ring_loaded = false;
    std::memset(s_ring_buf, 0, sizeof(s_ring_buf));
    s_ring_idx = 0;

    TEST_ASSERT_EQUAL_UINT32(19U, static_cast<uint32_t>(rvt_nvs_ring_pending_count()));
    ActiveEncounter_t pending[25];
    size_t n = rvt_nvs_ring_read_pending(pending, 25);
    TEST_ASSERT_EQUAL_UINT32(19U, static_cast<uint32_t>(n));

    bool saw_slot0 = false;
    bool saw_slot2 = false;
    bool saw_slot10 = false;
    for (size_t i = 0; i < n; i++) {
        if (pending[i].encounter_id.bytes[0] == 0 && pending[i].encounter_id.bytes[15] == 0xA0) {
            saw_slot0 = true;
        }
        if (pending[i].encounter_id.bytes[0] == 2 && pending[i].encounter_id.bytes[15] == 0xA2) {
            saw_slot2 = true;
        }
        if (pending[i].encounter_id.bytes[0] == 10 && pending[i].encounter_id.bytes[15] == 0xAA) {
            saw_slot10 = true;
        }
    }
    TEST_ASSERT_TRUE(saw_slot0);
    TEST_ASSERT_TRUE(saw_slot2);
    TEST_ASSERT_FALSE(saw_slot10);

    // Mark leading-zero UUID (slot 0) synced and verify count drops to 18
    rvt_uuid_t id0;
    std::memset(&id0, 0, sizeof(id0));
    id0.bytes[0] = 0;
    id0.bytes[15] = 0xA0;
    TEST_ASSERT_EQUAL(ESP_OK, rvt_nvs_ring_mark_synced(&id0));
    TEST_ASSERT_EQUAL_UINT32(18U, static_cast<uint32_t>(rvt_nvs_ring_pending_count()));
}

} // extern "C"
