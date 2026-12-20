#ifndef RVT_OLED_DISPLAY_H
#define RVT_OLED_DISPLAY_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/*--------------------------------------------------------------------------
 * 4-pin I2C OLED dashboard driver (SSD1306 128x64 @ 0x3C, fallback 0x3D).
 * Pure C11, zero external libraries, ESP-IDF driver/i2c_master.h only.
 * Reuses the shared I2C0 bus handle (SDA=GPIO21 / SCL=GPIO22) from
 * i2c_sensors.{h,c} under rvt_i2c0_lock().
 *
 * Set RVT_OLED_COL_OFFSET to:
 *   0 for 0.96" SSD1306 (default)
 *   2 for 1.3"  SH1106
 *--------------------------------------------------------------------------*/
#ifndef RVT_OLED_COL_OFFSET
#define RVT_OLED_COL_OFFSET 0
#endif

#define RVT_OLED_WIDTH      128
#define RVT_OLED_HEIGHT     64
#define RVT_OLED_FB_SIZE    (RVT_OLED_WIDTH * RVT_OLED_HEIGHT / 8) /* 1024 B */
#define RVT_OLED_LINE_CHARS 22                                     /* 21 + NUL */
#define RVT_OLED_TRACE_LEN  128

#define RVT_OLED_ADDR_PRIMARY   0x3C
#define RVT_OLED_ADDR_SECONDARY 0x3D
#define RVT_PCF8574_ADDR_1      0x27
#define RVT_PCF8574_ADDR_2      0x3F

#define RVT_OLED_TRACE_Y_TOP    46
#define RVT_OLED_TRACE_Y_BOTTOM 63
#define RVT_OLED_TRACE_Y_BASE   55
#define RVT_OLED_TRACE_RANGE_UV 1500 /* +/- 1.5 mV full scale */

typedef enum {
    RVT_OLED_OXI_NONE     = 0,
    RVT_OLED_OXI_MAX30102 = 1,
    RVT_OLED_OXI_MAX30100 = 2,
    RVT_OLED_OXI_UNKNOWN  = 3,
} rvt_oled_oxi_model_t;

typedef enum {
    RVT_OLED_ECG_LEADS_OFF = 0,
    RVT_OLED_ECG_SETTLING  = 1,
    RVT_OLED_ECG_LIVE      = 2,
} rvt_oled_ecg_state_t;

typedef struct {
    bool                 ble_connected;
    rvt_oled_ecg_state_t ecg_state;
    bool                 ecg_clipped;
    int16_t              ecg_hr_bpm;
    bool                 temp_detected;
    int16_t              temp_c_x10;       /* <= 0 treated as unavailable */
    bool                 sqi_valid;
    uint8_t              sqi;              /* 0..100 */
    rvt_oled_oxi_model_t oxi_model;
    bool                 oxi_finger;
    int16_t              oxi_spo2_pct_x10;
    int16_t              oxi_hr_bpm_x10;
} rvt_oled_state_t;

typedef struct {
    char row0[RVT_OLED_LINE_CHARS];
    char row1[RVT_OLED_LINE_CHARS];
    char row2[RVT_OLED_LINE_CHARS];
    char row3[RVT_OLED_LINE_CHARS];
} rvt_oled_lines_t;

/* Pure host-testable formatting & framebuffer helpers */
void rvt_oled_format_lines(const rvt_oled_state_t *st, rvt_oled_lines_t *out);
void rvt_oled_fb_clear(uint8_t fb[RVT_OLED_FB_SIZE]);
void rvt_oled_fb_draw_hline(uint8_t fb[RVT_OLED_FB_SIZE], int y);
void rvt_oled_fb_draw_text(uint8_t fb[RVT_OLED_FB_SIZE], int x, int y, const char *text);
void rvt_oled_fb_draw_ecg_trace(uint8_t fb[RVT_OLED_FB_SIZE],
                                const int16_t *samples_uv,
                                size_t count,
                                bool leads_off);
void rvt_oled_render_fb(uint8_t fb[RVT_OLED_FB_SIZE],
                        const rvt_oled_state_t *st,
                        const int16_t *ecg_uv,
                        size_t ecg_count);

/* Hardware API (no-ops when OLED absent or RVT_NATIVE_HOST=1) */
void    rvt_oled_init(void);
bool    rvt_oled_is_present(void);
uint8_t rvt_oled_get_addr(void);
uint8_t rvt_oled_get_lcd_hint_addr(void);
void    rvt_oled_push_ecg_samples(const int16_t *samples_uv, size_t count);
void    rvt_oled_refresh(const rvt_oled_state_t *st);

#ifdef __cplusplus
}
#endif

#endif /* RVT_OLED_DISPLAY_H */
