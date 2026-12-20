/* Host unit tests for the OLED dashboard formatter and framebuffer renderer.
 * Compiled into the single Unity native binary via test_news2_and_contract.cpp.
 */
#include <unity.h>
#include <cstring>
#include <cstdint>

extern "C" {
#include "../main/drivers/oled_display.c"
}

static bool fb_get_pixel(const uint8_t fb[RVT_OLED_FB_SIZE], int x, int y)
{
    if (x < 0 || x >= RVT_OLED_WIDTH || y < 0 || y >= RVT_OLED_HEIGHT) return false;
    return (fb[(y >> 3) * RVT_OLED_WIDTH + x] & (uint8_t)(1U << (y & 7))) != 0;
}

extern "C" {

void test_oled_format_leads_off_absent_temp_and_oxi_none(void)
{
    rvt_oled_state_t st;
    memset(&st, 0, sizeof(st));
    st.ble_connected    = false;
    st.ecg_state        = RVT_OLED_ECG_LEADS_OFF;
    st.ecg_hr_bpm       = 74;    /* must be ignored while LEADS_OFF */
    st.temp_detected    = false;
    st.temp_c_x10       = 366;   /* fake default must NEVER be displayed */
    st.sqi_valid        = false;
    st.sqi              = 85;    /* fake default must NEVER be displayed */
    st.oxi_model        = RVT_OLED_OXI_NONE;
    st.oxi_finger       = true;
    st.oxi_spo2_pct_x10 = 960;
    st.oxi_hr_bpm_x10   = 720;

    rvt_oled_lines_t out;
    rvt_oled_format_lines(&st, &out);

    TEST_ASSERT_EQUAL_STRING("RVT EDGE         SCAN", out.row0);
    TEST_ASSERT_EQUAL_STRING("ECG:OFF     --", out.row1);
    TEST_ASSERT_EQUAL_STRING("TMP:-- OFF SQI:--", out.row2);
    TEST_ASSERT_EQUAL_STRING("OXY:-- (0x57 OFF)", out.row3);
}

void test_oled_format_settling_clip_and_live_zero_hr(void)
{
    rvt_oled_state_t st;
    memset(&st, 0, sizeof(st));
    st.ble_connected = true;
    st.ecg_state     = RVT_OLED_ECG_SETTLING;
    st.ecg_hr_bpm    = 68;

    rvt_oled_lines_t out;
    rvt_oled_format_lines(&st, &out);
    TEST_ASSERT_EQUAL_STRING("RVT EDGE       BLE:OK", out.row0);
    TEST_ASSERT_EQUAL_STRING("ECG:SETTLE  --", out.row1);

    st.ecg_state   = RVT_OLED_ECG_LIVE;
    st.ecg_clipped = true;
    st.ecg_hr_bpm  = 90;
    rvt_oled_format_lines(&st, &out);
    TEST_ASSERT_EQUAL_STRING("ECG:CLIP!   --", out.row1);

    st.ecg_clipped = false;
    st.ecg_hr_bpm  = 0;
    rvt_oled_format_lines(&st, &out);
    TEST_ASSERT_EQUAL_STRING("ECG:OK  HR:--", out.row1);
}

void test_oled_format_live_temp_and_oxi_models(void)
{
    rvt_oled_state_t st;
    memset(&st, 0, sizeof(st));
    st.ble_connected    = true;
    st.ecg_state        = RVT_OLED_ECG_LIVE;
    st.ecg_clipped      = false;
    st.ecg_hr_bpm       = 74;
    st.temp_detected    = true;
    st.temp_c_x10       = 368;
    st.sqi_valid        = true;
    st.sqi              = 92;
    st.oxi_model        = RVT_OLED_OXI_MAX30102;
    st.oxi_finger       = true;
    st.oxi_spo2_pct_x10 = 982;
    st.oxi_hr_bpm_x10   = 718;

    rvt_oled_lines_t out;
    rvt_oled_format_lines(&st, &out);
    TEST_ASSERT_EQUAL_STRING("RVT EDGE       BLE:OK", out.row0);
    TEST_ASSERT_EQUAL_STRING("ECG:OK  HR:74bpm", out.row1);
    TEST_ASSERT_EQUAL_STRING("TMP:36.8C  SQI:92", out.row2);
    TEST_ASSERT_EQUAL_STRING("OXY:98% HR:72", out.row3);

    /* Detected DS18B20 reporting 0 sentinel must show OFF, never 0.0C */
    st.temp_c_x10 = 0;
    rvt_oled_format_lines(&st, &out);
    TEST_ASSERT_EQUAL_STRING("TMP:-- OFF SQI:92", out.row2);

    /* MAX30102 with no finger vs reading */
    st.oxi_spo2_pct_x10 = 0;
    rvt_oled_format_lines(&st, &out);
    TEST_ASSERT_EQUAL_STRING("OXY:-- READING", out.row3);

    st.oxi_finger = false;
    rvt_oled_format_lines(&st, &out);
    TEST_ASSERT_EQUAL_STRING("OXY:-- NO FINGER", out.row3);

    /* MAX30100 (Part ID 0x11) and UNKNOWN (0x57) */
    st.oxi_model = RVT_OLED_OXI_MAX30100;
    rvt_oled_format_lines(&st, &out);
    TEST_ASSERT_EQUAL_STRING("OXY:MAX30100?", out.row3);

    st.oxi_model = RVT_OLED_OXI_UNKNOWN;
    rvt_oled_format_lines(&st, &out);
    TEST_ASSERT_EQUAL_STRING("OXY:UNK (0x57)", out.row3);
}

void test_oled_framebuffer_divider_and_trace_mapping(void)
{
    uint8_t fb[RVT_OLED_FB_SIZE];
    int16_t samples[RVT_OLED_TRACE_LEN];
    for (int i = 0; i < RVT_OLED_TRACE_LEN; i++) {
        samples[i] = 1200; /* non-zero stale sample */
    }

    rvt_oled_state_t st;
    memset(&st, 0, sizeof(st));
    st.ble_connected = true;
    st.ecg_state     = RVT_OLED_ECG_LEADS_OFF;
    rvt_oled_render_fb(fb, &st, samples, RVT_OLED_TRACE_LEN);

    /* Solid divider at y=9 */
    for (int x = 0; x < RVT_OLED_WIDTH; x++) {
        TEST_ASSERT_TRUE(fb_get_pixel(fb, x, 9));
    }

    /* Flat baseline at y=55 when LEADS_OFF, zero pixels elsewhere in y=46..63 */
    for (int x = 0; x < RVT_OLED_WIDTH; x++) {
        TEST_ASSERT_TRUE(fb_get_pixel(fb, x, RVT_OLED_TRACE_Y_BASE));
        for (int y = RVT_OLED_TRACE_Y_TOP; y <= RVT_OLED_TRACE_Y_BOTTOM; y++) {
            if (y != RVT_OLED_TRACE_Y_BASE) {
                TEST_ASSERT_FALSE(fb_get_pixel(fb, x, y));
            }
        }
    }

    /* Live trace: verify +1500 uV -> y=46, 0 uV -> y=55, -1500 uV -> y=63 */
    memset(samples, 0, sizeof(samples));
    samples[10] = 1500;
    samples[20] = 0;
    samples[30] = -1500;
    st.ecg_state = RVT_OLED_ECG_LIVE;
    rvt_oled_render_fb(fb, &st, samples, RVT_OLED_TRACE_LEN);

    TEST_ASSERT_TRUE(fb_get_pixel(fb, 10, RVT_OLED_TRACE_Y_TOP));
    TEST_ASSERT_TRUE(fb_get_pixel(fb, 20, RVT_OLED_TRACE_Y_BASE));
    TEST_ASSERT_TRUE(fb_get_pixel(fb, 30, RVT_OLED_TRACE_Y_BOTTOM));
}

} /* extern "C" */
