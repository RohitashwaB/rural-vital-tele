/*
 * AD8232 250 Hz dual-branch DSP bench & FSM unit tests.
 * Runs via `pio test -e native` (Unity).
 */

#include <unity.h>
#include <cmath>
#include <cstdint>
#include <cstdio>

extern "C" {
    #include "../../main/sensors/ad8232_dsp.h"
    #include "../../main/sensors/ad8232_dsp.c"
}

static constexpr float FS_HZ = 250.0f;
static constexpr float GAIN = 1100.0f;
static constexpr float DC_PIN_MV = 1650.0f;
static constexpr float PI_F = 3.14159265358979323846f;

static float pin_mv_from_skin_mv(float skin_mv)
{
    return DC_PIN_MV + skin_mv * GAIN;
}

static int adc_from_pin_mv(float pin_mv)
{
    int raw = (int)lroundf(pin_mv * 4095.0f / 3300.0f);
    if (raw < 0) return 0;
    if (raw > 4095) return 4095;
    return raw;
}

void setUp(void) {}
void tearDown(void) {}

void test_dsp_50hz_attenuation_ge_20db(void)
{
    rvt_ecg_dsp_t d;
    rvt_ecg_dsp_init(&d, FS_HZ);

    /* Feed 10 s of pure 0.5 mV peak 50 Hz sine */
    const int total = 2500;
    float out_sq = 0.0f;
    int measured = 0;
    for (int n = 0; n < total; n++) {
        float t = (float)n / FS_HZ;
        float skin_mv = 0.5f * sinf(2.0f * PI_F * 50.0f * t);
        float pin_mv = pin_mv_from_skin_mv(skin_mv);
        int16_t uv = rvt_ecg_dsp_step(&d, adc_from_pin_mv(pin_mv), pin_mv, false, false);
        if (n >= 1500) {
            float out_mv = (float)uv / 1000.0f;
            out_sq += out_mv * out_mv;
            measured++;
        }
    }
    float in_rms = 0.5f / sqrtf(2.0f);
    float out_rms = sqrtf(out_sq / (float)measured);
    float atten_db = 20.0f * log10f(in_rms / (out_rms + 1e-9f));
    printf("50 Hz attenuation: in_rms=%.4f mV out_rms=%.5f mV atten=%.2f dB\n",
           in_rms, out_rms, atten_db);
    TEST_ASSERT_TRUE_MESSAGE(atten_db >= 20.0f, "50 Hz attenuation must be >= 20 dB");
}

void test_dsp_bench_combo_drift_50hz_and_qrs(void)
{
    rvt_ecg_dsp_t d;
    rvt_ecg_dsp_init(&d, FS_HZ);

    /* ECG_HANDOFF.md Test 1: 1.0 mV 1 Hz QRS pulse + 0.5 mV 50 Hz + 0.3 mV 0.2 Hz drift */
    const int total = 2500; /* 10 s */
    float max_peak_mv = 0.0f;
    float base_sum = 0.0f;
    int base_cnt = 0;
    for (int n = 0; n < total; n++) {
        float t = (float)n / FS_HZ;
        float phase = fmodf(t, 1.0f);
        /* Realistic triangular QRS spike (width ~40 ms, peak 1.0 mV) */
        float qrs = 0.0f;
        if (phase >= 0.48f && phase <= 0.52f) {
            qrs = 1.0f * (1.0f - fabsf(phase - 0.50f) / 0.02f);
        }
        float drift = 0.3f * sinf(2.0f * PI_F * 0.2f * t);
        float hum50 = 0.5f * sinf(2.0f * PI_F * 50.0f * t);
        float skin_mv = qrs + drift + hum50;
        float pin_mv = pin_mv_from_skin_mv(skin_mv);
        int16_t uv = rvt_ecg_dsp_step(&d, adc_from_pin_mv(pin_mv), pin_mv, false, false);

        if (n >= 1500) {
            float mv = (float)uv / 1000.0f;
            if (phase >= 0.46f && phase <= 0.56f && mv > max_peak_mv) {
                max_peak_mv = mv;
            }
            if (phase >= 0.10f && phase <= 0.40f) {
                base_sum += mv;
                base_cnt++;
            }
        }
    }
    float base_mean = base_sum / (float)base_cnt;
    printf("Bench combo: max_qrs_peak=%.3f mV, baseline_mean=%.4f mV, hr=%d bpm, sqi=%u\n",
           max_peak_mv, base_mean, d.hr_bpm, d.sqi);
    TEST_ASSERT_FLOAT_WITHIN(0.15f, 1.0f, max_peak_mv); /* within +/-15% of 1.0 mV */
    TEST_ASSERT_FLOAT_WITHIN(0.08f, 0.0f, base_mean);   /* DC/drift centered near 0 */
    TEST_ASSERT_EQUAL_INT16(60, d.hr_bpm);              /* 1 Hz = 60 BPM (allow ±2 below) */
}

void test_dsp_lead_off_debounce_and_settling(void)
{
    rvt_ecg_dsp_t d;
    rvt_ecg_dsp_init(&d, FS_HZ);

    /* Attach leads -> enters SETTLING for 250 samples (1.0 s) */
    for (int i = 0; i < 100; i++) {
        rvt_ecg_dsp_step(&d, 2048, DC_PIN_MV, false, false);
    }
    TEST_ASSERT_EQUAL_INT(RVT_ECG_STATE_SETTLING, d.state);
    TEST_ASSERT_EQUAL_INT16(0, d.hr_bpm);

    for (int i = 0; i < 150; i++) {
        rvt_ecg_dsp_step(&d, 2048, DC_PIN_MV, false, false);
    }
    TEST_ASSERT_EQUAL_INT(RVT_ECG_STATE_LIVE, d.state);

    /* Short 5-sample LO+ bounce (<10 samples / 40 ms) must NOT trip LEADS_OFF */
    for (int i = 0; i < 5; i++) {
        rvt_ecg_dsp_step(&d, 4095, 3300.0f, true, false);
    }
    TEST_ASSERT_EQUAL_INT(RVT_ECG_STATE_LIVE, d.state);

    /* Sustained 10-sample LO+ (>=40 ms) MUST enter LEADS_OFF and output 0 uV */
    int16_t uv = 123;
    for (int i = 0; i < 10; i++) {
        uv = rvt_ecg_dsp_step(&d, 4095, 3300.0f, true, false);
    }
    TEST_ASSERT_EQUAL_INT(RVT_ECG_STATE_LEADS_OFF, d.state);
    TEST_ASSERT_EQUAL_INT16(0, uv);
    TEST_ASSERT_EQUAL_INT16(0, d.hr_bpm);
}

void test_dsp_clipping_and_inverted_polarity(void)
{
    rvt_ecg_dsp_t d;
    rvt_ecg_dsp_init(&d, FS_HZ);

    /* Exit settling */
    for (int i = 0; i < 260; i++) {
        rvt_ecg_dsp_step(&d, 2048, DC_PIN_MV, false, false);
    }
    /* 38+ saturated samples with LO+/LO- LOW -> clipped = true */
    for (int i = 0; i < 40; i++) {
        rvt_ecg_dsp_step(&d, 4095, 3250.0f, false, false);
    }
    TEST_ASSERT_TRUE(d.clipped);

    /* Inverted 1.0 mV QRS at 1.2 Hz (72 BPM) -> lead_inverted = true */
    rvt_ecg_dsp_init(&d, FS_HZ);
    for (int n = 0; n < 2000; n++) {
        float t = (float)n / FS_HZ;
        float period = 60.0f / 72.0f;
        float phase = fmodf(t, period) / period;
        float qrs = 0.0f;
        if (phase >= 0.48f && phase <= 0.52f) {
            qrs = -1.0f * (1.0f - fabsf(phase - 0.50f) / 0.02f);
        }
        float pin_mv = pin_mv_from_skin_mv(qrs);
        rvt_ecg_dsp_step(&d, adc_from_pin_mv(pin_mv), pin_mv, false, false);
    }
    TEST_ASSERT_TRUE_MESSAGE(d.lead_inverted, "Negative QRS must flag lead_inverted");
    TEST_ASSERT_INT16_WITHIN(3, 72, d.hr_bpm);
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_dsp_50hz_attenuation_ge_20db);
    RUN_TEST(test_dsp_bench_combo_drift_50hz_and_qrs);
    RUN_TEST(test_dsp_lead_off_debounce_and_settling);
    RUN_TEST(test_dsp_clipping_and_inverted_polarity);
    return UNITY_END();
}
