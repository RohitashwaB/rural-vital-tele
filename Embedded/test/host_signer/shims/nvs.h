#pragma once
#include <stdint.h>
#include <stddef.h>
#include "esp_err.h"

typedef int nvs_handle_t;

typedef enum {
    NVS_READONLY = 0,
    NVS_READWRITE = 1,
} nvs_open_mode_t;

esp_err_t nvs_open(const char *ns, nvs_open_mode_t mode, nvs_handle_t *handle);
esp_err_t nvs_close(nvs_handle_t handle);
esp_err_t nvs_commit(nvs_handle_t handle);
esp_err_t nvs_get_blob(nvs_handle_t handle, const char *key, void *data, size_t *len);
esp_err_t nvs_set_blob(nvs_handle_t handle, const char *key, const void *data, size_t len);
esp_err_t nvs_get_str(nvs_handle_t handle, const char *key, char *data, size_t *len);
esp_err_t nvs_set_str(nvs_handle_t handle, const char *key, const char *data);
