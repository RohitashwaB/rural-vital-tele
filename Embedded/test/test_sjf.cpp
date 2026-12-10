#include <cassert>
#include <cstdio>
#include "config.h"
#include "sjf.h"

static void run_case() {
    rvt_sjf_init();
    // A: 400 ms burst
    rvt_sjf_seed_burst(RVT_JOB_ECDSA_SIGN, 400000);
    rvt_sjf_seed_burst(RVT_JOB_SENSOR_SAMPLE, 5000);
    rvt_sjf_push(1, RVT_JOB_ECDSA_SIGN, 0, false, nullptr); // A at now=0

    uint64_t now = 0;
    uint64_t a_start = 0;
    bool a_popped = false;
    uint32_t pops = 0;
    uint64_t starve_before = g_sjf.starvation_promotions;

    for (int t = 0; t <= 4000; t += 5) {
        now = (uint64_t)t * 1000ULL;
        // push new 5ms job
        rvt_sjf_push(1000 + t/5, RVT_JOB_SENSOR_SAMPLE, now, false, nullptr);
        // pop one
        rvt_sjf_job_t out;
        if (rvt_sjf_pop(now, &out)) {
            pops++;
            if (out.id == 1) { a_popped = true; a_start = now; }
        }
        // assert A not popped before 2000 (hard guard)
#if AGING_US_PER_MS == 0
        if (now < 2000000ULL && a_popped) { std::printf("FAIL: A popped early at %llu\n", (unsigned long long)now); assert(false); }
#endif
        now += 5000; // advance by 5 ms (us) -- but loop sets now next iter
        // Actually advance handled by t increment; reset now not needed
    }

    // find A if not popped? It should be popped
    assert(a_popped);
#if AGING_US_PER_MS == 0
    assert(a_start >= 2000000ULL);
    assert(a_start <= 2005000ULL);
    assert(g_sjf.starvation_promotions - starve_before == 1);
    std::printf("T1 PASS: a_start=%llu starve_promotions=%llu\n",
        (unsigned long long)a_start, (unsigned long long)(g_sjf.starvation_promotions - starve_before));
#else
    assert(a_start <= 2000000ULL);
    std::printf("T2 PASS: a_start=%llu\n", (unsigned long long)a_start);
#endif
}

int main() {
    run_case();
    std::printf("ALL OK\n");
    return 0;
}
