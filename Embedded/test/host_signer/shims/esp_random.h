#pragma once
#include <stddef.h>
static inline void esp_fill_random(void *buf, size_t len);
void esp_fill_random_impl(void *buf, size_t len);
static inline void esp_fill_random(void *buf, size_t len)
{
    esp_fill_random_impl(buf, len);
}
