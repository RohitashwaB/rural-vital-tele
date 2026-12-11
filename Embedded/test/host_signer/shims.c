#include "nvs.h"
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <sys/random.h>

typedef struct {
    char ns[32];
    char key[32];
    int is_str;
    uint8_t data[256];
    size_t len;
} shim_entry_t;

static shim_entry_t g_entries[16];
static int g_n_entries = 0;
static char g_handle_ns[8][32];
static int g_n_handles = 0;
static int g_seeded = 0;

static int hex_val(char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

static void seed_from_env(void)
{
    if (g_seeded) return;
    g_seeded = 1;
    const char *hex = getenv("RVT_HOST_PRIV_HEX");
    if (!hex || strlen(hex) != 64) return;
    shim_entry_t *e = &g_entries[g_n_entries++];
    memset(e, 0, sizeof(*e));
    strcpy(e->ns, "rvt_keys");
    strcpy(e->key, "priv_key");
    e->is_str = 0;
    e->len = 32;
    for (int i = 0; i < 32; i++) {
        int a = hex_val(hex[2 * i]);
        int b = hex_val(hex[2 * i + 1]);
        e->data[i] = (uint8_t)(((a < 0 ? 0 : a) << 4) | (b < 0 ? 0 : b));
    }
}

static shim_entry_t *find_entry(const char *ns, const char *key)
{
    seed_from_env();
    for (int i = 0; i < g_n_entries; i++) {
        if (strcmp(g_entries[i].ns, ns) == 0 &&
            strcmp(g_entries[i].key, key) == 0) {
            return &g_entries[i];
        }
    }
    return NULL;
}

esp_err_t nvs_open(const char *ns, nvs_open_mode_t mode, nvs_handle_t *handle)
{
    (void)mode;
    seed_from_env();
    if (!ns || !handle || g_n_handles >= 8) return ESP_ERR_INVALID_ARG;
    strncpy(g_handle_ns[g_n_handles], ns, 31);
    g_handle_ns[g_n_handles][31] = 0;
    *handle = g_n_handles++;
    return ESP_OK;
}

esp_err_t nvs_close(nvs_handle_t handle)
{
    (void)handle;
    return ESP_OK;
}

esp_err_t nvs_commit(nvs_handle_t handle)
{
    (void)handle;
    return ESP_OK;
}

esp_err_t nvs_get_blob(nvs_handle_t handle, const char *key, void *data,
                       size_t *len)
{
    shim_entry_t *e = find_entry(g_handle_ns[handle], key);
    if (!e || e->is_str) return ESP_ERR_NVS_NOT_FOUND;
    if (!data) {
        *len = e->len;
        return ESP_OK;
    }
    if (*len < e->len) return ESP_ERR_NVS_INVALID_LENGTH;
    memcpy(data, e->data, e->len);
    *len = e->len;
    return ESP_OK;
}

esp_err_t nvs_set_blob(nvs_handle_t handle, const char *key, const void *data,
                       size_t len)
{
    if (len > sizeof(g_entries[0].data)) return ESP_ERR_NVS_INVALID_LENGTH;
    shim_entry_t *e = find_entry(g_handle_ns[handle], key);
    if (!e) {
        if (g_n_entries >= 16) return ESP_ERR_INVALID_ARG;
        e = &g_entries[g_n_entries++];
        memset(e, 0, sizeof(*e));
        strncpy(e->ns, g_handle_ns[handle], 31);
        strncpy(e->key, key, 31);
    }
    memcpy(e->data, data, len);
    e->len = len;
    e->is_str = 0;
    const char *out = getenv("RVT_HOST_PRIV_OUT");
    if (out && strcmp(key, "priv_key") == 0) {
        FILE *f = fopen(out, "w");
        if (f) {
            for (size_t i = 0; i < len; i++) fprintf(f, "%02x", e->data[i]);
            fclose(f);
        }
    }
    return ESP_OK;
}

esp_err_t nvs_get_str(nvs_handle_t handle, const char *key, char *data,
                      size_t *len)
{
    shim_entry_t *e = find_entry(g_handle_ns[handle], key);
    if (!e || !e->is_str) return ESP_ERR_NVS_NOT_FOUND;
    if (*len < e->len + 1) return ESP_ERR_NVS_INVALID_LENGTH;
    memcpy(data, e->data, e->len + 1);
    *len = e->len;
    return ESP_OK;
}

esp_err_t nvs_set_str(nvs_handle_t handle, const char *key, const char *data)
{
    size_t len = strlen(data);
    if (len >= sizeof(g_entries[0].data)) return ESP_ERR_NVS_INVALID_LENGTH;
    shim_entry_t *e = find_entry(g_handle_ns[handle], key);
    if (!e) {
        if (g_n_entries >= 16) return ESP_ERR_INVALID_ARG;
        e = &g_entries[g_n_entries++];
        memset(e, 0, sizeof(*e));
        strncpy(e->ns, g_handle_ns[handle], 31);
        strncpy(e->key, key, 31);
    }
    memcpy(e->data, data, len + 1);
    e->len = len;
    e->is_str = 1;
    return ESP_OK;
}

void esp_fill_random_impl(void *buf, size_t len)
{
    uint8_t *p = (uint8_t *)buf;
    size_t done = 0;
    while (done < len) {
        ssize_t n = getrandom(p + done, len - done, 0);
        if (n <= 0) break;
        done += (size_t)n;
    }
    for (size_t i = done; i < len; i++) p[i] = (uint8_t)rand();
}
