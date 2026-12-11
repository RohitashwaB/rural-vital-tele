#ifndef RVT_SJF_H
#define RVT_SJF_H

#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/*--------------------------------------------------------------------------
 * SJF scheduler — pure C, static-array min-heap, no malloc. Host-testable.
 * Mirrors Section 6.3 of the command.
 *--------------------------------------------------------------------------*/

#define RVT_SJF_MAX_JOBS 64

typedef enum {
    RVT_JOB_SENSOR_SAMPLE = 0,
    RVT_JOB_MANUAL_INPUT,
    RVT_JOB_GLUCOSE_INPUT,
    RVT_JOB_BP_INPUT,
    RVT_JOB_TRIAGE_COMPUTE,
    RVT_JOB_ECG_BATCH,
    RVT_JOB_CBOR_ENCODE,
    RVT_JOB_JOURNAL_COMMIT,
    RVT_JOB_ECDSA_SIGN,
    RVT_JOB_UPLINK_BATCH,
    RVT_JOB_TYPE_COUNT
} rvt_sjf_job_type_t;

typedef struct {
    uint64_t id;               /* unique job id */
    rvt_sjf_job_type_t type;
    uint64_t arrival_us;       /* enqueue time */
    uint32_t est_burst_us;     /* EWMA estimate */
    uint32_t critical;         /* 1 = critical bypass */
    void *payload_ref;         /* opaque pointer to payload */
} rvt_sjf_job_t;

typedef struct {
    rvt_sjf_job_t jobs[RVT_SJF_MAX_JOBS];
    uint32_t count;
    /* Per-type EWMA burst estimates (us), seeded from config defaults. */
    uint32_t type_burst_ewma[RVT_JOB_TYPE_COUNT];
    /* Stats */
    uint64_t total_dispatched;
    uint64_t total_wait_us;
    uint64_t max_wait_us;
    uint64_t starvation_promotions;
    uint64_t critical_bypasses;
} rvt_sjf_t;

extern rvt_sjf_t g_sjf;

/* Initialize scheduler with seeded burst estimates. */
void rvt_sjf_init(void);

/* Push a job into the ingest queue (returns false if full). */
bool rvt_sjf_push(uint64_t id, rvt_sjf_job_type_t type, uint64_t arrival_us,
                  bool critical, void *payload_ref);

/* Pop the next job per SJF + critical bypass + starvation guard.
 * Returns false if queue empty. now_us is the current monotonic time. */
bool rvt_sjf_pop(uint64_t now_us, rvt_sjf_job_t *out);

/* Record actual burst after a job completes; updates EWMA for its type.
 * wait_us = dispatch_time - arrival_us; burst_us = measured execution. */
void rvt_sjf_job_done(rvt_sjf_job_type_t type, uint64_t wait_us, uint32_t burst_us);

/* Scheduler stats snapshot (for debug CLI `sched`). */
void rvt_sjf_stats(char *buf, size_t buf_len);

/* Seed burst estimate for a job type (us). */
void rvt_sjf_seed_burst(rvt_sjf_job_type_t type, uint32_t burst_us);

#ifdef __cplusplus
}
#endif

#endif /* RVT_SJF_H */
