#include "ble/record_chunker.h"

#include <string.h>

static bool rec_is_ok_status(uint8_t status)
{
    return status == RVT_REC_OK || status == RVT_REC_OK_NO_NFC;
}

size_t rvt_record_build_payload(uint8_t status, uint8_t extra, bool has_extra,
                                const uint8_t *cbor, uint16_t cbor_len,
                                const uint8_t sig[RVT_REC_SIG_LEN],
                                uint8_t *out, size_t out_cap)
{
    if (!out) return 0;
    size_t pos = 0;
    size_t hdr = 1 + (has_extra ? 1u : 0u) + 2;

    uint16_t body_len = 0;
    if (rec_is_ok_status(status)) {
        if (!cbor || !sig || cbor_len == 0) return 0;
        body_len = (uint16_t)(cbor_len + RVT_REC_SIG_LEN);
    }
    if (hdr + body_len > out_cap) return 0;

    out[pos++] = status;
    if (has_extra) out[pos++] = extra;
    out[pos++] = (uint8_t)(body_len & 0xFF);
    out[pos++] = (uint8_t)((body_len >> 8) & 0xFF);
    if (body_len > 0) {
        memcpy(out + pos, cbor, cbor_len);
        pos += cbor_len;
        memcpy(out + pos, sig, RVT_REC_SIG_LEN);
        pos += RVT_REC_SIG_LEN;
    }
    return pos;
}

int rvt_record_parse_header(const uint8_t *payload, size_t payload_len,
                            rvt_record_header_t *out)
{
    if (!payload || !out || payload_len < 3) return -1;
    memset(out, 0, sizeof(*out));
    out->status = payload[0];
    size_t pos = 1;
    if (out->status == RVT_REC_MISSING_VITALS) {
        if (payload_len < 4) return -1;
        out->has_extra = true;
        out->extra = payload[pos++];
    }
    out->body_len = (uint16_t)(payload[pos] | ((uint16_t)payload[pos + 1] << 8));
    pos += 2;
    if (pos + out->body_len != payload_len) return -1;
    out->body = payload + pos;
    return 0;
}

size_t rvt_record_chunk_capacity(uint16_t mtu)
{
    if (mtu < RVT_REC_DEFAULT_MTU) mtu = RVT_REC_DEFAULT_MTU;
    size_t total = (size_t)mtu - 3; /* ATT notification/indication header */
    if (total <= RVT_REC_CHUNK_HDR) total = RVT_REC_CHUNK_HDR + 1;
    return total;
}

size_t rvt_record_chunk_count(size_t payload_len, uint16_t mtu)
{
    size_t per = rvt_record_chunk_capacity(mtu) - RVT_REC_CHUNK_HDR;
    if (payload_len == 0) return 1;
    return (payload_len + per - 1) / per;
}

int rvt_record_chunk(const uint8_t *payload, size_t payload_len, uint16_t mtu,
                     size_t index, uint8_t *out, size_t out_cap, size_t *out_len)
{
    if (!payload || !out || !out_len) return -1;
    size_t per = rvt_record_chunk_capacity(mtu) - RVT_REC_CHUNK_HDR;
    size_t count = rvt_record_chunk_count(payload_len, mtu);
    if (index >= count || index > 0xFE) return -1;

    size_t off = index * per;
    size_t take = payload_len - off;
    if (take > per) take = per;
    size_t total = RVT_REC_CHUNK_HDR + take;
    if (total > out_cap) return -1;

    out[0] = (uint8_t)index;
    out[1] = (index == count - 1) ? RVT_REC_FLAG_LAST : 0;
    if (take > 0) memcpy(out + RVT_REC_CHUNK_HDR, payload + off, take);
    *out_len = total;
    return 0;
}

void rvt_record_reassembler_init(rvt_record_reassembler_t *r)
{
    if (!r) return;
    memset(r, 0, sizeof(*r));
}

int rvt_record_reassembler_feed(rvt_record_reassembler_t *r,
                                const uint8_t *chunk, size_t chunk_len)
{
    if (!r || !chunk || chunk_len < RVT_REC_CHUNK_HDR) return -1;
    if (r->done) return -1;

    uint8_t seq = chunk[0];
    uint8_t flags = chunk[1];
    if (seq != r->next_seq) return -2;
    if (seq >= RVT_REC_MAX_CHUNKS) return -3;

    size_t take = chunk_len - RVT_REC_CHUNK_HDR;
    if (r->len + take > sizeof(r->payload)) return -4;
    memcpy(r->payload + r->len, chunk + RVT_REC_CHUNK_HDR, take);
    r->len += take;
    r->started = true;
    r->next_seq = (uint8_t)(seq + 1);

    if (flags & RVT_REC_FLAG_LAST) {
        rvt_record_header_t h;
        if (rvt_record_parse_header(r->payload, r->len, &h) != 0) return -5;
        r->done = true;
        return 1;
    }
    return 0;
}
