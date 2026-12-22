#pragma once
typedef int esp_err_t;
#define ESP_OK 0
#define ESP_ERR_INVALID_ARG (-1)
#define ESP_ERR_NOT_FOUND (-2)
#define ESP_ERR_NVS_NOT_FOUND 0x1102
#define ESP_ERR_NVS_INVALID_LENGTH 0x110D
static inline const char *esp_err_to_name(esp_err_t err) {
    (void)err;
    return "ERR";
}
