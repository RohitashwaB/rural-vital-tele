/* F2 host test: record chunker/reassembler (main/ble/record_chunker.c).
 * Random payload lengths x MTUs {23, 100, 247}; deterministic LCG seed.
 * Run: pio test -e native -f test_record_chunker (host-tested)
 */
#include <unity.h>
#include <cstdio>
#include <cstring>
#include <cstdint>

extern "C" {
#include "../main/ble/record_chunker.c"
}

/* Registered from test_news2_and_contract.cpp main() (single Unity binary). */
extern "C" {

static uint32_t g_rng = 0x5EED1234u;
static uint32_t rng_next(void)
{
    g_rng = g_rng * 1664525u + 1013904223u;
    return g_rng >> 8;
}

static void fill_random(uint8_t *buf, size_t len)
{
    for (size_t i = 0; i < len; i++) buf[i] = (uint8_t)(rng_next() & 0xFF);
}

/* Chunk a raw payload at mtu; verify chunk headers/sizes and reassemble by
 * plain concatenation (the chunker alone makes no payload-format claims). */
static void roundtrip_raw(const uint8_t *payload, size_t len, uint16_t mtu)
{
    size_t n = rvt_record_chunk_count(len, mtu);
    TEST_ASSERT_GREATER_OR_EQUAL(1, n);
    uint8_t chunk[300];
    uint8_t joined[RVT_REC_MAX_PAYLOAD];
    size_t joined_len = 0;
    for (size_t i = 0; i < n; i++) {
        size_t clen = 0;
        TEST_ASSERT_EQUAL(0, rvt_record_chunk(payload, len, mtu, i,
                                              chunk, sizeof(chunk), &clen));
        TEST_ASSERT_LESS_OR_EQUAL(mtu - 3, clen);
        TEST_ASSERT_EQUAL_UINT8(i, chunk[0]);
        TEST_ASSERT_EQUAL_UINT8((i == n - 1) ? RVT_REC_FLAG_LAST : 0, chunk[1]);
        memcpy(joined + joined_len, chunk + RVT_REC_CHUNK_HDR,
               clen - RVT_REC_CHUNK_HDR);
        joined_len += clen - RVT_REC_CHUNK_HDR;
    }
    TEST_ASSERT_EQUAL(len, joined_len);
    TEST_ASSERT_EQUAL_MEMORY(payload, joined, len);
}

/* Same, through the phone-side reassembler (valid record payloads only:
 * the reassembler validates the [status][extra?][len] header). */
static void roundtrip_record(const uint8_t *payload, size_t len, uint16_t mtu)
{
    rvt_record_reassembler_t r;
    rvt_record_reassembler_init(&r);
    size_t n = rvt_record_chunk_count(len, mtu);
    uint8_t chunk[300];
    int result = 0;
    for (size_t i = 0; i < n; i++) {
        size_t clen = 0;
        TEST_ASSERT_EQUAL(0, rvt_record_chunk(payload, len, mtu, i,
                                              chunk, sizeof(chunk), &clen));
        result = rvt_record_reassembler_feed(&r, chunk, clen);
        if (i + 1 < n) TEST_ASSERT_EQUAL(0, result);
    }
    TEST_ASSERT_EQUAL(1, result);
    TEST_ASSERT_EQUAL(len, r.len);
    TEST_ASSERT_EQUAL_MEMORY(payload, r.payload, len);
}

void test_chunker_random_lengths_and_mtus(void)
{
    static const uint16_t mtus[] = {23, 100, 247};
    uint8_t payload[RVT_REC_MAX_PAYLOAD];
    for (int m = 0; m < 3; m++) {
        /* boundary lengths + random sweep */
        static const size_t fixed[] = {1, 17, 18, 19, 20, 21, 97, 98, 99, 244, 245, 246, 500, 836};
        for (size_t f = 0; f < sizeof(fixed) / sizeof(fixed[0]); f++) {
            fill_random(payload, fixed[f]);
            roundtrip_raw(payload, fixed[f], mtus[m]);
        }
        for (int t = 0; t < 40; t++) {
            size_t len = 1 + (rng_next() % RVT_REC_MAX_PAYLOAD);
            fill_random(payload, len);
            roundtrip_raw(payload, len, mtus[m]);
        }
    }
    printf("chunker: random roundtrips ok (MTU 23/100/247)\n");
}

void test_build_payload_and_parse(void)
{
    uint8_t cbor[300], sig[RVT_REC_SIG_LEN], out[RVT_REC_MAX_PAYLOAD];
    fill_random(cbor, sizeof(cbor));
    fill_random(sig, sizeof(sig));
    static const uint8_t ok_status[] = {RVT_REC_OK, RVT_REC_OK_NO_NFC};
    for (int s = 0; s < 2; s++) {
        for (int t = 0; t < 20; t++) {
            uint16_t clen = 1 + (uint16_t)(rng_next() % 300);
            size_t n = rvt_record_build_payload(ok_status[s], 0, false,
                                                cbor, clen, sig, out, sizeof(out));
            TEST_ASSERT_EQUAL(1 + 2 + clen + RVT_REC_SIG_LEN, n);
            rvt_record_header_t h;
            TEST_ASSERT_EQUAL(0, rvt_record_parse_header(out, n, &h));
            TEST_ASSERT_EQUAL(ok_status[s], h.status);
            TEST_ASSERT_FALSE(h.has_extra);
            TEST_ASSERT_EQUAL(clen + RVT_REC_SIG_LEN, h.body_len);
            TEST_ASSERT_EQUAL_MEMORY(cbor, h.body, clen);
            TEST_ASSERT_EQUAL_MEMORY(sig, h.body + clen, RVT_REC_SIG_LEN);
            roundtrip_record(out, n, 23);
            roundtrip_record(out, n, 100);
            roundtrip_record(out, n, 247);
        }
    }
    /* error statuses: header only, len = 0 */
    static const uint8_t err_status[] = {RVT_REC_NO_CONTEXT, RVT_REC_CLOCK_UNSET,
                                         RVT_REC_BUSY, RVT_REC_SIGN_FAILED,
                                         RVT_REC_OUTBOX_FULL};
    for (size_t e = 0; e < sizeof(err_status); e++) {
        size_t n = rvt_record_build_payload(err_status[e], 0, false,
                                            NULL, 0, NULL, out, sizeof(out));
        TEST_ASSERT_EQUAL(3, n);
        rvt_record_header_t h;
        TEST_ASSERT_EQUAL(0, rvt_record_parse_header(out, n, &h));
        TEST_ASSERT_EQUAL(err_status[e], h.status);
        TEST_ASSERT_EQUAL(0, h.body_len);
    }
    /* missing_vitals carries the bitmask extra byte */
    size_t n = rvt_record_build_payload(RVT_REC_MISSING_VITALS, 0x05, true,
                                        NULL, 0, NULL, out, sizeof(out));
    TEST_ASSERT_EQUAL(4, n);
    rvt_record_header_t h;
    TEST_ASSERT_EQUAL(0, rvt_record_parse_header(out, n, &h));
    TEST_ASSERT_EQUAL(RVT_REC_MISSING_VITALS, h.status);
    TEST_ASSERT_TRUE(h.has_extra);
    TEST_ASSERT_EQUAL(0x05, h.extra);
    TEST_ASSERT_EQUAL(0, h.body_len);
    /* malformed: ok status with no cbor/sig, truncated, bad len */
    TEST_ASSERT_EQUAL(0, rvt_record_build_payload(RVT_REC_OK, 0, false,
                                                  NULL, 0, NULL, out, sizeof(out)));
    TEST_ASSERT_NOT_EQUAL(0, rvt_record_parse_header(out, 2, &h));
    TEST_ASSERT_NOT_EQUAL(0, rvt_record_parse_header(out, n + 1, &h));
    printf("build_payload/parse: ok\n");
}

void test_reassembler_rejects_bad_seq_and_truncation(void)
{
    uint8_t payload[64], chunk[64];
    fill_random(payload, sizeof(payload));
    size_t clen = 0;
    TEST_ASSERT_EQUAL(0, rvt_record_chunk(payload, sizeof(payload), 23, 1,
                                          chunk, sizeof(chunk), &clen));
    rvt_record_reassembler_t r;
    rvt_record_reassembler_init(&r);
    TEST_ASSERT_LESS_THAN(0, rvt_record_reassembler_feed(&r, chunk, clen)); /* seq 1 first */
    TEST_ASSERT_LESS_THAN(0, rvt_record_reassembler_feed(&r, chunk, 1));    /* short chunk */
    printf("reassembler negative cases: ok\n");
}

void test_chunk_capacity_fallback(void)
{
    TEST_ASSERT_EQUAL(20, rvt_record_chunk_capacity(23));
    TEST_ASSERT_EQUAL(97, rvt_record_chunk_capacity(100));
    TEST_ASSERT_EQUAL(244, rvt_record_chunk_capacity(247));
    TEST_ASSERT_EQUAL(20, rvt_record_chunk_capacity(0)); /* fallback MTU 23 */
    TEST_ASSERT_EQUAL(1, rvt_record_chunk_count(0, 23));
    printf("capacity fallback: ok\n");
}

} /* extern "C" */
