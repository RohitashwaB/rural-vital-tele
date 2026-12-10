#include "sjf.h"
#include "config.h"
#include <string.h>
#include <stdio.h>

rvt_sjf_t g_sjf = {0};

static uint32_t clamp_u32(uint32_t v, uint32_t lo, uint32_t hi)
{
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

/* EWMA update: new = alpha * sample + (1-alpha) * old.
 * Fixed point: alpha = EWMA_ALPHA / 1024. */
static uint32_t ewma_update(uint32_t old_est, uint32_t sample)
{
    return (uint32_t)(((uint64_t)EWMA_ALPHA * sample +
                       (uint64_t)(1024 - EWMA_ALPHA) * old_est) / 1024);
}

/* effective_burst = est_burst_us - wait_ms * AGING_US_PER_MS */
static int64_t effective_burst(const rvt_sjf_job_t *j, uint64_t now_us)
{
    int64_t wait_ms = (int64_t)((now_us - j->arrival_us) / 1000);
    if (wait_ms < 0) wait_ms = 0;
    return (int64_t)j->est_burst_us - (int64_t)wait_ms * AGING_US_PER_MS;
}

void rvt_sjf_init(void)
{
    memset(&g_sjf, 0, sizeof(g_sjf));
    g_sjf.type_burst_ewma[RVT_JOB_SENSOR_SAMPLE]  = BURST_SENSOR_SAMPLE_US;
    g_sjf.type_burst_ewma[RVT_JOB_MANUAL_INPUT]   = BURST_MANUAL_INPUT_US;
    g_sjf.type_burst_ewma[RVT_JOB_GLUCOSE_INPUT]  = BURST_GLUCOSE_INPUT_US;
    g_sjf.type_burst_ewma[RVT_JOB_BP_INPUT]       = BURST_BP_INPUT_US;
    g_sjf.type_burst_ewma[RVT_JOB_TRIAGE_COMPUTE] = BURST_TRIAGE_COMPUTE_US;
    g_sjf.type_burst_ewma[RVT_JOB_ECG_BATCH]      = BURST_ECG_BATCH_US;
    g_sjf.type_burst_ewma[RVT_JOB_CBOR_ENCODE]    = BURST_CBOR_ENCODE_US;
    g_sjf.type_burst_ewma[RVT_JOB_JOURNAL_COMMIT] = BURST_JOURNAL_COMMIT_US;
    g_sjf.type_burst_ewma[RVT_JOB_ECDSA_SIGN]     = BURST_ECDSA_SIGN_US;
    g_sjf.type_burst_ewma[RVT_JOB_UPLINK_BATCH]   = BURST_UPLINK_BATCH_US;
}

bool rvt_sjf_push(uint64_t id, rvt_sjf_job_type_t type, uint64_t arrival_us,
                  bool critical, void *payload_ref)
{
    if (g_sjf.count >= RVT_SJF_MAX_JOBS) return false;
    rvt_sjf_job_t *j = &g_sjf.jobs[g_sjf.count++];
    j->id = id;
    j->type = type;
    j->arrival_us = arrival_us;
    j->est_burst_us = g_sjf.type_burst_ewma[type];
    j->critical = critical ? 1 : 0;
    j->payload_ref = payload_ref;
    return true;
}

/* Compare two jobs by effective_burst at now_us. Lower = runs first. */
static int job_less(const rvt_sjf_job_t *a, const rvt_sjf_job_t *b, uint64_t now_us)
{
    int64_t ea = effective_burst(a, now_us);
    int64_t eb = effective_burst(b, now_us);
    if (ea != eb) return ea < eb;
    return a->arrival_us < b->arrival_us;
}

static void swap_jobs(rvt_sjf_job_t *a, rvt_sjf_job_t *b)
{
    rvt_sjf_job_t t = *a; *a = *b; *b = t;
}

static void sift_down(rvt_sjf_job_t *arr, uint32_t n, uint32_t i, uint64_t now_us)
{
    uint32_t smallest = i;
    uint32_t l = 2 * i + 1, r = 2 * i + 2;
    if (l < n && job_less(&arr[l], &arr[smallest], now_us)) smallest = l;
    if (r < n && job_less(&arr[r], &arr[smallest], now_us)) smallest = r;
    if (smallest != i) {
        swap_jobs(&arr[i], &arr[smallest]);
        sift_down(arr, n, smallest, now_us);
    }
}

/* Rebuild heap keyed by effective_burst at now_us. */
static void heapify(rvt_sjf_job_t *arr, uint32_t n, uint64_t now_us)
{
    for (int32_t i = (int32_t)n / 2 - 1; i >= 0; i--)
        sift_down(arr, n, (uint32_t)i, now_us);
}

bool rvt_sjf_pop(uint64_t now_us, rvt_sjf_job_t *out)
{
    if (g_sjf.count == 0) return false;

    /* Rebuild heap with current effective_burst keys. */
    heapify(g_sjf.jobs, g_sjf.count, now_us);

    /* --- Critical bypass (SJF_CRITICAL_BYPASS=1 default) --- */
    uint32_t pick = 0;
#if SJF_CRITICAL_BYPASS
    /* Find the critical job with the smallest effective_burst. */
    int64_t best_key = 0;
    int have_crit = 0;
    for (uint32_t i = 0; i < g_sjf.count; i++) {
        if (!g_sjf.jobs[i].critical) continue;
        int64_t key = effective_burst(&g_sjf.jobs[i], now_us);
        if (!have_crit || key < best_key) {
            best_key = key;
            pick = i;
            have_crit = 1;
        }
    }
    if (have_crit) {
        g_sjf.critical_bypasses++;
    }
#endif

    /* --- Starvation guard: any job waiting > SJF_MAX_WAIT_MS promoted --- */
    uint64_t max_wait_us = 0;
    uint32_t starve_pick = pick;
    for (uint32_t i = 0; i < g_sjf.count; i++) {
        int64_t wait_us = (int64_t)(now_us - g_sjf.jobs[i].arrival_us);
        if (wait_us < 0) wait_us = 0;
        if (wait_us > (int64_t)max_wait_us) max_wait_us = wait_us;
    }
    if (max_wait_us > (uint64_t)SJF_MAX_WAIT_MS * 1000ULL) {
        /* Promote the oldest waiting job (regardless of critical/SJF). */
        uint64_t oldest_arrival = 0;
        for (uint32_t i = 0; i < g_sjf.count; i++) {
            if (i == pick) continue;
            if (oldest_arrival == 0 || g_sjf.jobs[i].arrival_us < oldest_arrival) {
                oldest_arrival = g_sjf.jobs[i].arrival_us;
                starve_pick = i;
            }
        }
        pick = starve_pick;
        g_sjf.starvation_promotions++;
    }

    *out = g_sjf.jobs[pick];
    /* Remove from heap: swap with last, sift down. */
    g_sjf.count--;
    if (pick < g_sjf.count) {
        g_sjf.jobs[pick] = g_sjf.jobs[g_sjf.count];
        heapify(g_sjf.jobs, g_sjf.count, now_us);
    }

    int64_t wait_us = (int64_t)(now_us - out->arrival_us);
    if (wait_us < 0) wait_us = 0;
    g_sjf.total_dispatched++;
    g_sjf.total_wait_us += (uint64_t)wait_us;
    if ((uint64_t)wait_us > g_sjf.max_wait_us) g_sjf.max_wait_us = (uint64_t)wait_us;
    return true;
}

void rvt_sjf_job_done(rvt_sjf_job_type_t type, uint64_t wait_us, uint32_t burst_us)
{
    g_sjf.type_burst_ewma[type] = ewma_update(g_sjf.type_burst_ewma[type], burst_us);
}

void rvt_sjf_stats(char *buf, size_t buf_len)
{
    int n = snprintf(buf, buf_len,
        "SJF stats: dispatched=%llu mean_wait_us=%llu max_wait_us=%llu "
        "starve_promotes=%llu crit_bypasses=%llu queue=%u",
        (unsigned long long)g_sjf.total_dispatched,
        g_sjf.total_dispatched ? (unsigned long long)(g_sjf.total_wait_us / g_sjf.total_dispatched) : 0,
        (unsigned long long)g_sjf.max_wait_us,
        (unsigned long long)g_sjf.starvation_promotions,
        (unsigned long long)g_sjf.critical_bypasses,
        (unsigned int)g_sjf.count);
    if (n < 0 || (size_t)n >= buf_len) buf[buf_len - 1] = 0;
}

void rvt_sjf_seed_burst(rvt_sjf_job_type_t type, uint32_t burst_us)
{
    if (type < RVT_JOB_TYPE_COUNT)
        g_sjf.type_burst_ewma[type] = burst_us;
}
