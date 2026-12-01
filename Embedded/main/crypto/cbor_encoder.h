#ifndef RVT_CBOR_ENCODER_H
#define RVT_CBOR_ENCODER_H

#include "system_contracts.h"
#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>

/*--------------------------------------------------------------------------
 * Deterministic canonical CBOR serializer.
 * Payload keys (encounterPayloadSchema per BACKEND_INTEGRATION_REPORT.md
 * Module 6):
 *   encounter_id, patient_id, card_id, device_id, facility_id,
 *   chw_user_id, ruleset_id, recorded_at_rtc, vitals{...},
 *   news2_inputs{...}, news2_total_score, triage_tier, notes
 *
 * Zero dynamic heap allocation: fixed stack buffer only.
 *--------------------------------------------------------------------------*/

/* Canonical key order (lexicographic) for deterministic output. */
typedef enum {
    RVT_CBOR_K_CHW_USER_ID,
    RVT_CBOR_K_CARD_ID,
    RVT_CBOR_K_DEVICE_ID,
    RVT_CBOR_K_ENCOUNTER_ID,
    RVT_CBOR_K_FACILITY_ID,
    RVT_CBOR_K_NEWS2_INPUTS,
    RVT_CBOR_K_NEWS2_TOTAL_SCORE,
    RVT_CBOR_K_PATIENT_ID,
    RVT_CBOR_K_RECORDED_AT_RTC,
    RVT_CBOR_K_RULESET_ID,
    RVT_CBOR_K_TRIAGE_TIER,
    RVT_CBOR_K_VITALS,
} rvt_cbor_key_t;

/* Serialize an ActiveEncounter_t into canonical CBOR bytes.
 * Returns bytes written (<= out_len) or negative error. */
int rvt_cbor_encode_encounter(const ActiveEncounter_t *enc,
                              uint8_t *out, size_t out_len);

/* Canonical CBOR primitives (append to buffer, bounds-checked). */
int rvt_cbor_append_uint(uint8_t *buf, size_t *pos, size_t len, uint64_t v);
int rvt_cbor_append_int(uint8_t *buf, size_t *pos, size_t len, int64_t v);
int rvt_cbor_append_bytes(uint8_t *buf, size_t *pos, size_t len,
                          const uint8_t *data, size_t data_len);
int rvt_cbor_append_text(uint8_t *buf, size_t *pos, size_t len,
                         const char *s);
int rvt_cbor_append_map_header(uint8_t *buf, size_t *pos, size_t len, uint8_t n);
int rvt_cbor_append_array_header(uint8_t *buf, size_t *pos, size_t len, uint8_t n);

#endif /* RVT_CBOR_ENCODER_H */
