#ifndef RVT_RECORD_CHUNKER_H
#define RVT_RECORD_CHUNKER_H

#include "system_contracts.h"
#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>

/*--------------------------------------------------------------------------
 * Signed-record transfer over 0xFFE7 (CardWrite WRITE + INDICATE).
 *
 * Phone writes pid[16] to 0xFFE7. Device replies by INDICATE in chunks:
 *   chunk   = [seq u8][flags u8 (bit0=last)][payload bytes]
 *   payload = [status u8][extra?][len u16 LE][body]
 *     extra present only for status 0x10 (missing_vitals): 1-byte bitmask.
 *     body = cbor || sig(64) for ok statuses (0x00/0x04), len = body bytes.
 *     For error statuses len = 0 and there is no body.
 * Chunk total size = negotiated MTU - 3 (ATT header), fallback MTU 23
 * (20 B chunks). Pure logic: no NimBLE/ESP dependencies (host-testable).
 *--------------------------------------------------------------------------*/

#define RVT_REC_OK             0x00  /* ok, NFC written */
#define RVT_REC_OK_NO_NFC      0x04  /* ok without NFC (NFC dud always) */
#define RVT_REC_MISSING_VITALS 0x10  /* extra byte = missing bitmask */
#define RVT_REC_NO_CONTEXT     0x11
#define RVT_REC_CLOCK_UNSET    0x12
#define RVT_REC_BUSY           0x13
#define RVT_REC_SIGN_FAILED    0x14
#define RVT_REC_OUTBOX_FULL    0x15

#define RVT_REC_SIG_LEN        RVT_SIG_LEN
#define RVT_REC_HDR_MAX        4     /* status + extra + len u16 */
#define RVT_REC_MAX_PAYLOAD    (RVT_REC_HDR_MAX + RVT_CBOR_MAX_LEN + RVT_REC_SIG_LEN)
#define RVT_REC_CHUNK_HDR      2     /* seq + flags */
#define RVT_REC_FLAG_LAST      0x01
#define RVT_REC_DEFAULT_MTU    23
#define RVT_REC_MAX_CHUNKS     64    /* 836 B at MTU 23 needs 47 */

/* Missing-vitals bitmask (extra byte of the 0x10 status): */
#define RVT_REC_MISS_SPO2_HR   0x01  /* spo2/hr missing or sqi == 0 */
#define RVT_REC_MISS_TEMP      0x02
#define RVT_REC_MISS_BP        0x04
#define RVT_REC_MISS_RR        0x08

/* Build a record payload. Returns payload length, 0 on error.
 * For ok statuses cbor[0..cbor_len) and sig[64] are appended as body.
 * For error statuses cbor/sig are ignored and len = 0. */
size_t rvt_record_build_payload(uint8_t status, uint8_t extra, bool has_extra,
                                const uint8_t *cbor, uint16_t cbor_len,
                                const uint8_t sig[RVT_REC_SIG_LEN],
                                uint8_t *out, size_t out_cap);

/* Parsed payload header (view into payload, no copy). */
typedef struct {
    uint8_t        status;
    uint8_t        extra;
    bool           has_extra;
    uint16_t       body_len;
    const uint8_t *body;
} rvt_record_header_t;

/* Parse [status][extra?][len u16 LE][body]. 0 on success, -1 on malformed
 * (truncated header, or body_len inconsistent with payload length). */
int rvt_record_parse_header(const uint8_t *payload, size_t payload_len,
                            rvt_record_header_t *out);

/* Total chunk size in bytes (incl. 2 B chunk header) for a negotiated MTU.
 * MTU is clamped to >= 23 and payload capacity to >= 1 byte. */
size_t rvt_record_chunk_capacity(uint16_t mtu);

/* Number of chunks needed for payload_len at mtu (0-byte payload -> 1). */
size_t rvt_record_chunk_count(size_t payload_len, uint16_t mtu);

/* Emit chunk `index` of payload into out. Returns 0 on success and sets
 * *out_len; -1 on bad args / index out of range / out too small. */
int rvt_record_chunk(const uint8_t *payload, size_t payload_len, uint16_t mtu,
                     size_t index, uint8_t *out, size_t out_cap, size_t *out_len);

/* Reassembler (phone side; exercised by the host test against the chunker). */
typedef struct {
    uint8_t payload[RVT_REC_MAX_PAYLOAD];
    size_t  len;
    uint8_t next_seq;
    bool    started;
    bool    done;
} rvt_record_reassembler_t;

void rvt_record_reassembler_init(rvt_record_reassembler_t *r);

/* Feed one indication value ([seq][flags][payload...]).
 * Returns 1 when the final chunk completed the payload, 0 while more
 * chunks are expected, <0 on protocol error (bad seq/size/overflow). */
int rvt_record_reassembler_feed(rvt_record_reassembler_t *r,
                                const uint8_t *chunk, size_t chunk_len);

#endif /* RVT_RECORD_CHUNKER_H */
