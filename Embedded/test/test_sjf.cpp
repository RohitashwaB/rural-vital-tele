#include <unity.h>
#include <cstdio>
#include "config.h"
#include "sjf.h"

/* Pull sjf.c into the same translation unit so the host test links
 * without relying on PlatformIO native linking library objects. */
extern "C" {
#include "sjf.c"
}

void setUp(void) {}
void tearDown(void) {}

void test_sjf_scheduler(void) {
    rvt_sjf_init();
    rvt_sjf_seed_burst(RVT_JOB_ECDSA_SIGN, 400000);
    rvt_sjf_seed_burst(RVT_JOB_SENSOR_SAMPLE, 5000);
    rvt_sjf_push(1, RVT_JOB_ECDSA_SIGN, 0, false, nullptr);

    uint64_t now = 0;
    uint64_t a_start = 0;
    bool a_popped = false;

    for (int t = 0; t <= 4000; t += 5) {
        now = (uint64_t)t * 1000ULL;
        rvt_sjf_push(1000 + t/5, RVT_JOB_SENSOR_SAMPLE, now, false, nullptr);
        rvt_sjf_job_t out;
        if (rvt_sjf_pop(now, &out)) {
            if (out.id == 1) { a_popped = true; a_start = now; }
        }
#if AGING_US_PER_MS == 0
        TEST_ASSERT_FALSE_MESSAGE(now < 2000000ULL && a_popped, "A popped before starvation guard");
#endif
    }

    TEST_ASSERT_TRUE_MESSAGE(a_popped, "Job A was never popped");
#if AGING_US_PER_MS == 0
    TEST_ASSERT_TRUE_MESSAGE(a_start >= 2000000ULL && a_start <= 2005000ULL, "A start out of starvation window");
#else
    TEST_ASSERT_TRUE_MESSAGE(a_start <= 2000000ULL, "A popped too late");
#endif
}

int main(void) {
    UNITY_BEGIN();
    RUN_TEST(test_sjf_scheduler);
    return UNITY_END();
}
