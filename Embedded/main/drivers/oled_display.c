#include "drivers/oled_display.h"

#include <stdio.h>
#include <string.h>

#ifndef RVT_NATIVE_HOST
#include "drivers/i2c_sensors.h"
#include "driver/i2c_master.h"
#include "esp_err.h"
#include "esp_log.h"

static const char *TAG = "oled_display";
#endif

/*--------------------------------------------------------------------------
 * Compact 5x7 ASCII bitmap font (0x20 ' ' .. 0x7E '~'), column-major,
 * bit 0 = top pixel (y+0), bit 6 = bottom pixel (y+6).
 * 95 glyphs * 5 bytes = 475 bytes in flash.
 *--------------------------------------------------------------------------*/
static const uint8_t k_font5x7[95][5] = {
    {0x00, 0x00, 0x00, 0x00, 0x00}, /* 0x20 ' ' */
    {0x00, 0x00, 0x5F, 0x00, 0x00}, /* 0x21 '!' */
    {0x00, 0x07, 0x00, 0x07, 0x00}, /* 0x22 '"' */
    {0x14, 0x7F, 0x14, 0x7F, 0x14}, /* 0x23 '#' */
    {0x24, 0x2A, 0x7F, 0x2A, 0x12}, /* 0x24 '$' */
    {0x23, 0x13, 0x08, 0x64, 0x62}, /* 0x25 '%' */
    {0x36, 0x49, 0x55, 0x22, 0x50}, /* 0x26 '&' */
    {0x00, 0x05, 0x03, 0x00, 0x00}, /* 0x27 '\'' */
    {0x00, 0x1C, 0x22, 0x41, 0x00}, /* 0x28 '(' */
    {0x00, 0x41, 0x22, 0x1C, 0x00}, /* 0x29 ')' */
    {0x14, 0x08, 0x3E, 0x08, 0x14}, /* 0x2A '*' */
    {0x08, 0x08, 0x3E, 0x08, 0x08}, /* 0x2B '+' */
    {0x00, 0x50, 0x30, 0x00, 0x00}, /* 0x2C ',' */
    {0x08, 0x08, 0x08, 0x08, 0x08}, /* 0x2D '-' */
    {0x00, 0x60, 0x60, 0x00, 0x00}, /* 0x2E '.' */
    {0x20, 0x10, 0x08, 0x04, 0x02}, /* 0x2F '/' */
    {0x3E, 0x51, 0x49, 0x45, 0x3E}, /* 0x30 '0' */
    {0x00, 0x42, 0x7F, 0x40, 0x00}, /* 0x31 '1' */
    {0x42, 0x61, 0x51, 0x49, 0x46}, /* 0x32 '2' */
    {0x21, 0x41, 0x45, 0x4B, 0x31}, /* 0x33 '3' */
    {0x18, 0x14, 0x12, 0x7F, 0x10}, /* 0x34 '4' */
    {0x27, 0x45, 0x45, 0x45, 0x39}, /* 0x35 '5' */
    {0x3C, 0x4A, 0x49, 0x49, 0x30}, /* 0x36 '6' */
    {0x01, 0x71, 0x09, 0x05, 0x03}, /* 0x37 '7' */
    {0x36, 0x49, 0x49, 0x49, 0x36}, /* 0x38 '8' */
    {0x06, 0x49, 0x49, 0x29, 0x1E}, /* 0x39 '9' */
    {0x00, 0x36, 0x36, 0x00, 0x00}, /* 0x3A ':' */
    {0x00, 0x56, 0x36, 0x00, 0x00}, /* 0x3B ';' */
    {0x08, 0x14, 0x22, 0x41, 0x00}, /* 0x3C '<' */
    {0x14, 0x14, 0x14, 0x14, 0x14}, /* 0x3D '=' */
    {0x00, 0x41, 0x22, 0x14, 0x08}, /* 0x3E '>' */
    {0x02, 0x01, 0x51, 0x09, 0x06}, /* 0x3F '?' */
    {0x32, 0x49, 0x79, 0x41, 0x3E}, /* 0x40 '@' */
    {0x7E, 0x11, 0x11, 0x11, 0x7E}, /* 0x41 'A' */
    {0x7F, 0x49, 0x49, 0x49, 0x36}, /* 0x42 'B' */
    {0x3E, 0x41, 0x41, 0x41, 0x22}, /* 0x43 'C' */
    {0x7F, 0x41, 0x41, 0x22, 0x1C}, /* 0x44 'D' */
    {0x7F, 0x49, 0x49, 0x49, 0x41}, /* 0x45 'E' */
    {0x7F, 0x09, 0x09, 0x09, 0x01}, /* 0x46 'F' */
    {0x3E, 0x41, 0x49, 0x49, 0x7A}, /* 0x47 'G' */
    {0x7F, 0x08, 0x08, 0x08, 0x7F}, /* 0x48 'H' */
    {0x00, 0x41, 0x7F, 0x41, 0x00}, /* 0x49 'I' */
    {0x20, 0x40, 0x41, 0x3F, 0x01}, /* 0x4A 'J' */
    {0x7F, 0x08, 0x14, 0x22, 0x41}, /* 0x4B 'K' */
    {0x7F, 0x40, 0x40, 0x40, 0x40}, /* 0x4C 'L' */
    {0x7F, 0x02, 0x0C, 0x02, 0x7F}, /* 0x4D 'M' */
    {0x7F, 0x04, 0x08, 0x10, 0x7F}, /* 0x4E 'N' */
    {0x3E, 0x41, 0x41, 0x41, 0x3E}, /* 0x4F 'O' */
    {0x7F, 0x09, 0x09, 0x09, 0x06}, /* 0x50 'P' */
    {0x3E, 0x41, 0x51, 0x21, 0x5E}, /* 0x51 'Q' */
    {0x7F, 0x09, 0x19, 0x29, 0x46}, /* 0x52 'R' */
    {0x46, 0x49, 0x49, 0x49, 0x31}, /* 0x53 'S' */
    {0x01, 0x01, 0x7F, 0x01, 0x01}, /* 0x54 'T' */
    {0x3F, 0x40, 0x40, 0x40, 0x3F}, /* 0x55 'U' */
    {0x1F, 0x20, 0x40, 0x20, 0x1F}, /* 0x56 'V' */
    {0x3F, 0x40, 0x38, 0x40, 0x3F}, /* 0x57 'W' */
    {0x63, 0x14, 0x08, 0x14, 0x63}, /* 0x58 'X' */
    {0x07, 0x08, 0x70, 0x08, 0x07}, /* 0x59 'Y' */
    {0x61, 0x51, 0x49, 0x45, 0x43}, /* 0x5A 'Z' */
    {0x00, 0x7F, 0x41, 0x41, 0x00}, /* 0x5B '[' */
    {0x02, 0x04, 0x08, 0x10, 0x20}, /* 0x5C '\\' */
    {0x00, 0x41, 0x41, 0x7F, 0x00}, /* 0x5D ']' */
    {0x04, 0x02, 0x01, 0x02, 0x04}, /* 0x5E '^' */
    {0x40, 0x40, 0x40, 0x40, 0x40}, /* 0x5F '_' */
    {0x00, 0x01, 0x02, 0x04, 0x00}, /* 0x60 '`' */
    {0x20, 0x54, 0x54, 0x54, 0x78}, /* 0x61 'a' */
    {0x7F, 0x48, 0x44, 0x44, 0x38}, /* 0x62 'b' */
    {0x38, 0x44, 0x44, 0x44, 0x20}, /* 0x63 'c' */
    {0x38, 0x44, 0x44, 0x48, 0x7F}, /* 0x64 'd' */
    {0x38, 0x54, 0x54, 0x54, 0x18}, /* 0x65 'e' */
    {0x08, 0x7E, 0x09, 0x01, 0x02}, /* 0x66 'f' */
    {0x0C, 0x52, 0x52, 0x52, 0x3E}, /* 0x67 'g' */
    {0x7F, 0x08, 0x04, 0x04, 0x78}, /* 0x68 'h' */
    {0x00, 0x44, 0x7D, 0x40, 0x00}, /* 0x69 'i' */
    {0x20, 0x40, 0x44, 0x3D, 0x00}, /* 0x6A 'j' */
    {0x7F, 0x10, 0x28, 0x44, 0x00}, /* 0x6B 'k' */
    {0x00, 0x41, 0x7F, 0x40, 0x00}, /* 0x6C 'l' */
    {0x7C, 0x04, 0x18, 0x04, 0x78}, /* 0x6D 'm' */
    {0x7C, 0x08, 0x04, 0x04, 0x78}, /* 0x6E 'n' */
    {0x38, 0x44, 0x44, 0x44, 0x38}, /* 0x6F 'o' */
    {0x7C, 0x14, 0x14, 0x14, 0x08}, /* 0x70 'p' */
    {0x08, 0x14, 0x14, 0x18, 0x7C}, /* 0x71 'q' */
    {0x7C, 0x08, 0x04, 0x04, 0x08}, /* 0x72 'r' */
    {0x48, 0x54, 0x54, 0x54, 0x20}, /* 0x73 's' */
    {0x04, 0x3F, 0x44, 0x40, 0x20}, /* 0x74 't' */
    {0x3C, 0x40, 0x40, 0x20, 0x7C}, /* 0x75 'u' */
    {0x1C, 0x20, 0x40, 0x20, 0x1C}, /* 0x76 'v' */
    {0x3C, 0x40, 0x30, 0x40, 0x3C}, /* 0x77 'w' */
    {0x44, 0x28, 0x10, 0x28, 0x44}, /* 0x78 'x' */
    {0x0C, 0x50, 0x50, 0x50, 0x3C}, /* 0x79 'y' */
    {0x44, 0x64, 0x54, 0x4C, 0x44}, /* 0x7A 'z' */
    {0x00, 0x08, 0x36, 0x41, 0x00}, /* 0x7B '{' */
    {0x00, 0x00, 0x7F, 0x00, 0x00}, /* 0x7C '|' */
    {0x00, 0x41, 0x36, 0x08, 0x00}, /* 0x7D '}' */
    {0x08, 0x04, 0x08, 0x10, 0x08}, /* 0x7E '~' */
};

/*--------------------------------------------------------------------------
 * Pure formatting helper (truthful values only; never synthesizes defaults).
 *--------------------------------------------------------------------------*/
void rvt_oled_format_lines(const rvt_oled_state_t *st, rvt_oled_lines_t *out)
{
    if (!out) return;
    memset(out, 0, sizeof(*out));
    if (!st) return;

    /* Row 0: header + right-aligned BLE link status (21 chars exact) */
    snprintf(out->row0, sizeof(out->row0), "%s",
             st->ble_connected ? "RVT EDGE       BLE:OK"
                               : "RVT EDGE         SCAN");

    /* Row 1: AD8232 ECG status + real BPM */
    switch (st->ecg_state) {
    case RVT_OLED_ECG_SETTLING:
        snprintf(out->row1, sizeof(out->row1), "ECG:SETTLE  --");
        break;
    case RVT_OLED_ECG_LIVE:
        if (st->ecg_clipped) {
            snprintf(out->row1, sizeof(out->row1), "ECG:CLIP!   --");
        } else if (st->ecg_hr_bpm > 0) {
            int hr = (st->ecg_hr_bpm > 255) ? 255 : (int)st->ecg_hr_bpm;
            snprintf(out->row1, sizeof(out->row1), "ECG:OK  HR:%dbpm", hr);
        } else {
            snprintf(out->row1, sizeof(out->row1), "ECG:OK  HR:--");
        }
        break;
    case RVT_OLED_ECG_LEADS_OFF:
    default:
        snprintf(out->row1, sizeof(out->row1), "ECG:OFF     --");
        break;
    }

    /* Row 2: DS18B20 temperature + SQI (never display fake 36.6C) */
    char tmp_part[12];
    if (st->temp_detected && st->temp_c_x10 > 0) {
        int tx10 = (st->temp_c_x10 > 999) ? 999 : (int)st->temp_c_x10;
        snprintf(tmp_part, sizeof(tmp_part), "TMP:%d.%dC ", tx10 / 10, tx10 % 10);
    } else {
        snprintf(tmp_part, sizeof(tmp_part), "TMP:-- OFF");
    }

    char sqi_part[8];
    if (st->sqi_valid) {
        unsigned sqi = (st->sqi > 100U) ? 100U : (unsigned)st->sqi;
        snprintf(sqi_part, sizeof(sqi_part), "SQI:%u", sqi);
    } else {
        snprintf(sqi_part, sizeof(sqi_part), "SQI:--");
    }
    snprintf(out->row2, sizeof(out->row2), "%.10s %.7s", tmp_part, sqi_part);

    /* Row 3: MAX30102 / Part-ID status */
    switch (st->oxi_model) {
    case RVT_OLED_OXI_MAX30102:
        if (st->oxi_finger && st->oxi_spo2_pct_x10 > 0 && st->oxi_hr_bpm_x10 > 0) {
            int spo2 = ((int)st->oxi_spo2_pct_x10 + 5) / 10;
            int hr   = ((int)st->oxi_hr_bpm_x10 + 5) / 10;
            if (spo2 > 100) spo2 = 100;
            if (hr > 255) hr = 255;
            snprintf(out->row3, sizeof(out->row3), "OXY:%d%% HR:%d", spo2, hr);
        } else if (st->oxi_finger) {
            snprintf(out->row3, sizeof(out->row3), "OXY:-- READING");
        } else {
            snprintf(out->row3, sizeof(out->row3), "OXY:-- NO FINGER");
        }
        break;
    case RVT_OLED_OXI_MAX30100:
        snprintf(out->row3, sizeof(out->row3), "OXY:MAX30100?");
        break;
    case RVT_OLED_OXI_UNKNOWN:
        snprintf(out->row3, sizeof(out->row3), "OXY:UNK (0x57)");
        break;
    case RVT_OLED_OXI_NONE:
    default:
        snprintf(out->row3, sizeof(out->row3), "OXY:-- (0x57 OFF)");
        break;
    }
}

/*--------------------------------------------------------------------------
 * Pure framebuffer drawing primitives (128x64, page-major SSD1306 layout).
 *--------------------------------------------------------------------------*/
static inline void fb_set_pixel(uint8_t fb[RVT_OLED_FB_SIZE], int x, int y)
{
    if (x < 0 || x >= RVT_OLED_WIDTH || y < 0 || y >= RVT_OLED_HEIGHT) return;
    fb[(y >> 3) * RVT_OLED_WIDTH + x] |= (uint8_t)(1U << (y & 7));
}

void rvt_oled_fb_clear(uint8_t fb[RVT_OLED_FB_SIZE])
{
    if (!fb) return;
    memset(fb, 0, RVT_OLED_FB_SIZE);
}

void rvt_oled_fb_draw_hline(uint8_t fb[RVT_OLED_FB_SIZE], int y)
{
    if (!fb || y < 0 || y >= RVT_OLED_HEIGHT) return;
    const uint8_t mask = (uint8_t)(1U << (y & 7));
    uint8_t *row = &fb[(y >> 3) * RVT_OLED_WIDTH];
    for (int x = 0; x < RVT_OLED_WIDTH; x++) {
        row[x] |= mask;
    }
}

void rvt_oled_fb_draw_text(uint8_t fb[RVT_OLED_FB_SIZE], int x, int y, const char *text)
{
    if (!fb || !text) return;
    int cx = x;
    for (const char *p = text; *p != '\0' && cx < RVT_OLED_WIDTH; p++) {
        unsigned char ch = (unsigned char)*p;
        if (ch < 0x20 || ch > 0x7E) ch = '?';
        const uint8_t *glyph = k_font5x7[ch - 0x20];
        for (int col = 0; col < 5; col++) {
            uint8_t bits = glyph[col];
            for (int row = 0; row < 7; row++) {
                if (bits & (uint8_t)(1U << row)) {
                    fb_set_pixel(fb, cx + col, y + row);
                }
            }
        }
        cx += 6;
    }
}

static int trace_uv_to_y(int16_t uv)
{
    int v = (int)uv;
    if (v > RVT_OLED_TRACE_RANGE_UV)  v = RVT_OLED_TRACE_RANGE_UV;
    if (v < -RVT_OLED_TRACE_RANGE_UV) v = -RVT_OLED_TRACE_RANGE_UV;
    const int span_y = RVT_OLED_TRACE_Y_BOTTOM - RVT_OLED_TRACE_Y_TOP; /* 17 px */
    const int full_uv = 2 * RVT_OLED_TRACE_RANGE_UV;                   /* 3000 uV */
    int y = RVT_OLED_TRACE_Y_TOP + ((RVT_OLED_TRACE_RANGE_UV - v) * span_y + RVT_OLED_TRACE_RANGE_UV) / full_uv;
    if (y < RVT_OLED_TRACE_Y_TOP)    y = RVT_OLED_TRACE_Y_TOP;
    if (y > RVT_OLED_TRACE_Y_BOTTOM) y = RVT_OLED_TRACE_Y_BOTTOM;
    return y;
}

void rvt_oled_fb_draw_ecg_trace(uint8_t fb[RVT_OLED_FB_SIZE],
                                const int16_t *samples_uv,
                                size_t count,
                                bool leads_off)
{
    if (!fb) return;

    if (leads_off || !samples_uv || count == 0) {
        rvt_oled_fb_draw_hline(fb, RVT_OLED_TRACE_Y_BASE);
        return;
    }

    size_t n = (count > RVT_OLED_WIDTH) ? RVT_OLED_WIDTH : count;
    size_t start = count - n;
    int x_offset = RVT_OLED_WIDTH - (int)n;

    /* Flat baseline prefix if fewer than 128 samples have arrived */
    for (int x = 0; x < x_offset; x++) {
        fb_set_pixel(fb, x, RVT_OLED_TRACE_Y_BASE);
    }

    int prev_y = (x_offset > 0) ? RVT_OLED_TRACE_Y_BASE : trace_uv_to_y(samples_uv[start]);
    for (size_t i = 0; i < n; i++) {
        int x = x_offset + (int)i;
        int y = trace_uv_to_y(samples_uv[start + i]);
        int y0 = (prev_y < y) ? prev_y : y;
        int y1 = (prev_y > y) ? prev_y : y;
        for (int yy = y0; yy <= y1; yy++) {
            fb_set_pixel(fb, x, yy);
        }
        prev_y = y;
    }
}

void rvt_oled_render_fb(uint8_t fb[RVT_OLED_FB_SIZE],
                        const rvt_oled_state_t *st,
                        const int16_t *ecg_uv,
                        size_t ecg_count)
{
    if (!fb || !st) return;

    rvt_oled_lines_t lines;
    rvt_oled_format_lines(st, &lines);

    rvt_oled_fb_clear(fb);
    rvt_oled_fb_draw_text(fb, 0, 0, lines.row0);
    rvt_oled_fb_draw_hline(fb, 9);
    rvt_oled_fb_draw_text(fb, 0, 12, lines.row1);
    rvt_oled_fb_draw_text(fb, 0, 22, lines.row2);
    rvt_oled_fb_draw_text(fb, 0, 32, lines.row3);

    /* Subtle dotted separator framing the bottom 18 px ECG trace area (y=46..63) */
    for (int x = 0; x < RVT_OLED_WIDTH; x += 2) {
        fb_set_pixel(fb, x, 44);
    }

    rvt_oled_fb_draw_ecg_trace(fb, ecg_uv, ecg_count,
                               st->ecg_state == RVT_OLED_ECG_LEADS_OFF);
}

/*--------------------------------------------------------------------------
 * Hardware driver (ESP-IDF driver/i2c_master.h, shared I2C0 bus).
 *--------------------------------------------------------------------------*/
#ifndef RVT_NATIVE_HOST

static bool                    g_have_oled = false;
static uint8_t                 g_oled_addr = 0;
static uint8_t                 g_pcf8574_addr = 0;
static i2c_master_dev_handle_t s_oled_dev = NULL;

/* Static buffers to keep SensorTask's 4 KB stack untouched */
static uint8_t s_fb[RVT_OLED_FB_SIZE];
static uint8_t s_page_tx[1 + RVT_OLED_WIDTH];
static int16_t s_ecg_ring[RVT_OLED_TRACE_LEN];
static int16_t s_ecg_linear[RVT_OLED_TRACE_LEN];
static uint8_t s_ecg_wr = 0;

static esp_err_t oled_send_cmd_bytes(const uint8_t *cmds, size_t len)
{
    if (!s_oled_dev || !cmds || len == 0) return ESP_ERR_INVALID_STATE;
    uint8_t tx[32];
    if (len + 1 > sizeof(tx)) return ESP_ERR_INVALID_SIZE;
    tx[0] = 0x00; /* Co=0, D/C#=0 (command stream) */
    memcpy(&tx[1], cmds, len);
    return i2c_master_transmit(s_oled_dev, tx, len + 1, 50);
}

static esp_err_t oled_flush_fb_locked(void)
{
    if (!s_oled_dev) return ESP_ERR_INVALID_STATE;
    const uint8_t col = (uint8_t)(RVT_OLED_COL_OFFSET & 0x0F);
    const uint8_t col_hi = (uint8_t)((RVT_OLED_COL_OFFSET >> 4) & 0x0F);

    s_page_tx[0] = 0x40; /* Co=0, D/C#=1 (GDDRAM data stream) */
    for (uint8_t page = 0; page < 8; page++) {
        uint8_t page_cmd[3] = {
            (uint8_t)(0xB0U | page),
            (uint8_t)(0x00U | col),
            (uint8_t)(0x10U | col_hi),
        };
        esp_err_t err = oled_send_cmd_bytes(page_cmd, sizeof(page_cmd));
        if (err != ESP_OK) return err;
        memcpy(&s_page_tx[1], &s_fb[page * RVT_OLED_WIDTH], RVT_OLED_WIDTH);
        err = i2c_master_transmit(s_oled_dev, s_page_tx, sizeof(s_page_tx), 50);
        if (err != ESP_OK) return err;
    }
    return ESP_OK;
}

void rvt_oled_init(void)
{
    g_have_oled = false;
    g_oled_addr = 0;
    g_pcf8574_addr = 0;
    memset(s_ecg_ring, 0, sizeof(s_ecg_ring));
    s_ecg_wr = 0;

    i2c_master_bus_handle_t bus = rvt_i2c0_get_bus();
    if (!bus) {
        ESP_LOGW(TAG, "I2C0 bus unavailable; OLED disabled");
        return;
    }
    if (!rvt_i2c0_lock(200)) {
        ESP_LOGW(TAG, "I2C0 lock timeout; OLED init skipped");
        return;
    }

    uint8_t found_addr = 0;
    if (i2c_master_probe(bus, RVT_OLED_ADDR_PRIMARY, 50) == ESP_OK) {
        found_addr = RVT_OLED_ADDR_PRIMARY;
    } else if (i2c_master_probe(bus, RVT_OLED_ADDR_SECONDARY, 50) == ESP_OK) {
        found_addr = RVT_OLED_ADDR_SECONDARY;
    }

    if (found_addr == 0) {
        if (i2c_master_probe(bus, RVT_PCF8574_ADDR_1, 50) == ESP_OK) {
            g_pcf8574_addr = RVT_PCF8574_ADDR_1;
        } else if (i2c_master_probe(bus, RVT_PCF8574_ADDR_2, 50) == ESP_OK) {
            g_pcf8574_addr = RVT_PCF8574_ADDR_2;
        }
        rvt_i2c0_unlock();

        if (g_pcf8574_addr != 0) {
            ESP_LOGW(TAG,
                     "OLED not found at 0x3C/0x3D, but PCF8574 I2C LCD detected at 0x%02X "
                     "(16x2 character LCD is not supported by the SSD1306/SH1106 driver)",
                     g_pcf8574_addr);
        } else {
            ESP_LOGI(TAG, "OLED not detected at 0x3C/0x3D; continuing headless");
        }
        return;
    }

    i2c_device_config_t dev_cfg = {
        .dev_addr_length = I2C_ADDR_BIT_LEN_7,
        .device_address  = found_addr,
        .scl_speed_hz    = 400000,
    };
    esp_err_t err = i2c_master_bus_add_device(bus, &dev_cfg, &s_oled_dev);
    if (err != ESP_OK) {
        rvt_i2c0_unlock();
        ESP_LOGW(TAG, "OLED add_device failed (0x%02X): %s", found_addr, esp_err_to_name(err));
        s_oled_dev = NULL;
        return;
    }

    /* Minimal SSD1306 128x64 init (page addressing mode, works for SSD1306 & SH1106) */
    static const uint8_t k_init_cmds[] = {
        0xAE,       /* Display OFF */
        0xD5, 0x80, /* Set display clock divide ratio / osc freq */
        0xA8, 0x3F, /* Set multiplex ratio (1/64 duty) */
        0xD3, 0x00, /* Set display offset = 0 */
        0x40,       /* Set display start line = 0 */
        0x8D, 0x14, /* Enable charge pump */
        0x20, 0x02, /* Memory addressing mode: page addressing */
        0xA1,       /* Segment remap (col 127 mapped to SEG0) */
        0xC8,       /* COM scan direction: remapped */
        0xDA, 0x12, /* COM pins hardware config (128x64) */
        0x81, 0xCF, /* Set contrast = 0xCF */
        0xD9, 0xF1, /* Set pre-charge period */
        0xDB, 0x40, /* Set VCOMH deselect level */
        0xA4,       /* Entire display ON follows RAM */
        0xA6,       /* Normal display (not inverted) */
        0xAF,       /* Display ON */
    };
    err = oled_send_cmd_bytes(k_init_cmds, sizeof(k_init_cmds));
    if (err == ESP_OK) {
        rvt_oled_fb_clear(s_fb);
        err = oled_flush_fb_locked();
    }
    if (err != ESP_OK) {
        i2c_master_bus_rm_device(s_oled_dev);
        s_oled_dev = NULL;
        rvt_i2c0_unlock();
        ESP_LOGW(TAG, "OLED init failed at 0x%02X: %s", found_addr, esp_err_to_name(err));
        return;
    }

    rvt_i2c0_unlock();
    g_have_oled = true;
    g_oled_addr = found_addr;
    ESP_LOGI(TAG, "OLED initialized at 0x%02X (128x64, col_offset=%d, 400 kHz)",
             g_oled_addr, RVT_OLED_COL_OFFSET);
}

bool rvt_oled_is_present(void)          { return g_have_oled; }
uint8_t rvt_oled_get_addr(void)         { return g_oled_addr; }
uint8_t rvt_oled_get_lcd_hint_addr(void){ return g_pcf8574_addr; }

void rvt_oled_push_ecg_samples(const int16_t *samples_uv, size_t count)
{
    if (!g_have_oled || !samples_uv || count == 0) return;
    for (size_t i = 0; i < count; i++) {
        s_ecg_ring[s_ecg_wr] = samples_uv[i];
        s_ecg_wr = (uint8_t)((s_ecg_wr + 1U) % RVT_OLED_TRACE_LEN);
    }
}

void rvt_oled_refresh(const rvt_oled_state_t *st)
{
    if (!g_have_oled || !st) return;
    uint8_t wr = s_ecg_wr;
    for (size_t i = 0; i < RVT_OLED_TRACE_LEN; i++) {
        s_ecg_linear[i] = s_ecg_ring[(wr + i) % RVT_OLED_TRACE_LEN];
    }
    rvt_oled_render_fb(s_fb, st, s_ecg_linear, RVT_OLED_TRACE_LEN);

    if (!rvt_i2c0_lock(50)) return;
    esp_err_t err = oled_flush_fb_locked();
    rvt_i2c0_unlock();
    if (err != ESP_OK) {
        ESP_LOGD(TAG, "OLED flush skipped/failed: %s", esp_err_to_name(err));
    }
}

#else /* RVT_NATIVE_HOST */

void    rvt_oled_init(void) {}
bool    rvt_oled_is_present(void) { return false; }
uint8_t rvt_oled_get_addr(void) { return 0; }
uint8_t rvt_oled_get_lcd_hint_addr(void) { return 0; }
void    rvt_oled_push_ecg_samples(const int16_t *samples_uv, size_t count) { (void)samples_uv; (void)count; }
void    rvt_oled_refresh(const rvt_oled_state_t *st) { (void)st; }

#endif /* RVT_NATIVE_HOST */
