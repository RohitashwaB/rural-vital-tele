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

/* Initialize NVS namespace + ring buffer. */
esp_err_t rvt_nvs_ring_init(void);

/* Atomically increment and return the monotonic encounter sequence counter. */
uint32_t rvt_nvs_ring_next_seq(void);

/* Persist signed NEWS2 ruleset (encrypted at rest via NVS encryption). */
esp_err_t rvt_nvs_ring_store_ruleset(const uint8_t *ruleset, size_t len);

/* Append an ActiveEncounter_t to the 50-record ring (overwrites oldest). */
esp_err_t rvt_nvs_ring_append_encounter(const ActiveEncounter_t *enc);

/* Mark an encounter synced (set synced flag). */
esp_err_t rvt_nvs_ring_mark_synced(const rvt_uuid_t *encounter_id);

/* Read all pending (unsynced) encounters into caller buffer. */
size_t rvt_nvs_ring_read_pending(ActiveEncounter_t *out, size_t max_count);

#endif /* RVT_NVS_RING_BUFFER_H */
