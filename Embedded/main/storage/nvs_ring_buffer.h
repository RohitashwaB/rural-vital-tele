#ifndef RVT_NVS_RING_BUFFER_H
#define RVT_NVS_RING_BUFFER_H

#include "system_contracts.h"
#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>

/*--------------------------------------------------------------------------
 * Encrypted NVS persistence:
 *   - signed NEWS2 ruleset table
 *   - monotonic encounter sequence counter
 *   - 50-record offline ring buffer of ActiveEncounter_t
 *--------------------------------------------------------------------------*/

#define RVT_NVS_NS         "rural_vitals"
#define RVT_NVS_KEY_SEQ    "enc_seq"
#define RVT_NVS_KEY_RULE   "ruleset"
#define RVT_NVS_KEY_RING   "ring_buf"
#define RVT_NVS_KEY_RINGIDX "ring_idx"
#define RVT_NVS_KEY_ERRLOG "err_log"
#define RVT_NVS_KEY_ERRIDX "err_idx"

#define RVT_ERRLOG_RECORDS 32

typedef enum {
    RVT_SUBSYS_BLE = 1,
    RVT_SUBSYS_SENSOR = 2,
    RVT_SUBSYS_NVS = 3,
    RVT_SUBSYS_SUPERVISOR = 4,
} rvt_error_subsystem_t;

typedef enum {
    RVT_ERR_DISCONNECTED = 1,
    RVT_ERR_NO_ACK = 2,
    RVT_ERR_FAULT = 3,
    RVT_ERR_BOOTLOOP = 4,
} rvt_error_code_t;

typedef struct {
    uint32_t ts_utc;      /* UTC epoch seconds */
    uint8_t  subsystem;
    uint8_t  error_code;
    uint8_t  pad[2];
    uint32_t cursor;      /* pending sequence / encounter cursor */
} __attribute__((packed)) rvt_error_log_entry_t;

/* Initialize NVS namespace + ring buffer. */
esp_err_t rvt_nvs_ring_init(void);

/* Atomically increment and return the monotonic encounter sequence counter. */
uint32_t rvt_nvs_ring_next_seq(void);

/* Persist signed NEWS2 ruleset (encrypted at rest via NVS encryption). */
esp_err_t rvt_nvs_ring_store_ruleset(const uint8_t *ruleset, size_t len);

/* Append an ActiveEncounter_t to the 50-record ring (overwrites oldest). */
esp_err_t rvt_nvs_ring_append_encounter(const ActiveEncounter_t *enc);

/* Mark an encounter synced (set synced=1 in the ring, persisted to NVS). */
esp_err_t rvt_nvs_ring_mark_synced(const rvt_uuid_t *encounter_id);

/* Read all pending (unsynced) encounters into caller buffer. */
size_t rvt_nvs_ring_read_pending(ActiveEncounter_t *out, size_t max_count);

/* Count pending (unsynced) encounters without copying them out. */
size_t rvt_nvs_ring_pending_count(void);

/* Append a structured entry to the persistent NVS error log. */
esp_err_t rvt_nvs_error_log_append(uint8_t subsystem, uint8_t error_code, uint32_t cursor);

/* Read error log entries (most recent first). */
size_t rvt_nvs_error_log_read(rvt_error_log_entry_t *out, size_t max_count);

#endif /* RVT_NVS_RING_BUFFER_H */
