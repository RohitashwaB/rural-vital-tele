/* Host encoder for docs/PHONE_CONTRACT.md example dumps (F2).
 * Deterministic: every byte below is produced by running this program
 * against the real wire structs (system_contracts.h) and the real record
 * chunker (main/ble/record_chunker.c). Nothing is hand-typed.
 *
 * Build & run (from Embedded/):
 *   gcc -std=c11 -Wall -Wextra -DRVT_NATIVE_HOST=1 -Imain -Imain/include -Iinclude \
 *       tools/host_encoder.c main/ble/record_chunker.c -o /tmp/host_encoder
 *   /tmp/host_encoder
 */
#include <stdio.h>
#include <string.h>
#include <stdint.h>
#include "system_contracts.h"
#include "ble/record_chunker.h"

static void dump(const char *name, const void *buf, size_t len)
{
    const uint8_t *b = (const uint8_t *)buf;
    printf("%s len=%zu hex=", name, len);
    for (size_t i = 0; i < len; i++) printf("%02x", b[i]);
    printf("\n");
}

static void dump_chunks(const char *label, const uint8_t *payload, size_t len,
                        uint16_t mtu)
{
    size_t n = rvt_record_chunk_count(len, mtu);
    printf("%s mtu=%u chunks=%zu\n", label, mtu, n);
    uint8_t chunk[512];
    for (size_t i = 0; i < n; i++) {
        size_t clen = 0;
        if (rvt_record_chunk(payload, len, mtu, i, chunk, sizeof(chunk), &clen) != 0) {
            printf("  chunk %zu FAILED\n", i);
            continue;
        }
        printf("  chunk seq=%u flags=0x%02x ", chunk[0], chunk[1]);
        dump("", chunk, clen);
    }
}

int main(void)
{
    /* 0xFFE1 DeviceInfo READ (19 B) */
    RvtWireDeviceInfo_t di;
    memset(&di, 0, sizeof(di));
    memcpy(di.dev_id, "RVT-DEV-0001", 12);
    di.fw_ver[0] = 1; di.fw_ver[1] = 0; di.fw_ver[2] = 0; di.fw_ver[3] = 0;
    di.rules_v = 1; di.batt = 0xFF;
    dump("0xFFE1 DeviceInfo", &di, sizeof(di));

    /* 0xFFE2 TimeSync WRITE (8 B): unix_utc = 1765432100 */
    RvtWireTimeSync_t ts = { .unix_utc = 1765432100ULL };
    dump("0xFFE2 TimeSync", &ts, sizeof(ts));

    /* 0xFFE3 MeasureControl WRITE (1 B): 2 = lock */
    RvtWireMeasureControl_t mc = { .cmd = 2 };
    dump("0xFFE3 MeasureControl(lock)", &mc, sizeof(mc));

    /* 0xFFE4 LiveVitals NOTIFY (5 B) */
    RvtWireLiveVitals_t lv = { .spo2 = 98, .hr = 72, .temp_x10 = 368, .sqi = 85 };
    dump("0xFFE4 LiveVitals", &lv, sizeof(lv));

    /* 0xFFE5 ManualInputs WRITE (7 B) */
    RvtWireManualInputs_t mi = { .rr = 16, .acvpu = 0, .o2 = 0, .sbp = 120, .dbp = 80 };
    dump("0xFFE5 ManualInputs", &mi, sizeof(mi));

    /* 0xFFE6 TriageResult NOTIFY/READ (4 B) */
    RvtWireTriageResult_t tr = { .score = 3, .tier = 'Y', .triggers = 0x0005 };
    dump("0xFFE6 TriageResult", &tr, sizeof(tr));

    /* 0xFFE7 CardWrite WRITE: pid[16] request */
    static const uint8_t pid[16] = {0x11,0x11,0x11,0x11,0x11,0x11,0x41,0x11,
                                    0x41,0x11,0x11,0x11,0x11,0x11,0x11,0x11};
    dump("0xFFE7 CardWrite(pid)", pid, sizeof(pid));

    /* 0xFFE9 EcgStream NOTIFY (42 B, shell until F4): seq=7, samples=0,100,... */
    RvtWireEcgStream_t ecg;
    memset(&ecg, 0, sizeof(ecg));
    ecg.seq = 7;
    for (int i = 0; i < 20; i++) ecg.samples[i] = (int16_t)(i * 100 - 950);
    dump("0xFFE9 EcgStream", &ecg, sizeof(ecg));

    /* 0xFFEA Glucose WRITE (4 B) */
    RvtWireGlucose_t gl = { .mg_dl = 95, .ctx = 3, .src = 0 };
    dump("0xFFEA Glucose", &gl, sizeof(gl));

    /* 0xFFEB BpExtra WRITE (4 B) */
    RvtWireBpExtra_t bp = { .pulse = 72, .map = 93, .irr = 0, .src = 0 };
    dump("0xFFEB BpExtra", &bp, sizeof(bp));

    /* 0xFFEC EcgStatus READ/NOTIFY (4 B) */
    RvtWireEcgStatus_t es = { .leads_off = 0, .ecg_hr = 72, .rhythm = 0, .ecg_sqi = 88 };
    dump("0xFFEC EcgStatus", &es, sizeof(es));

    /* 0xFFED AuxAlerts READ/NOTIFY (2 B) */
    RvtWireAuxAlerts_t aa = { .alerts = 0x0004 };
    dump("0xFFED AuxAlerts", &aa, sizeof(aa));

    /* 0xFFEE SelfTest READ (4 B): bits 0,1,2,4,5,6 set */
    RvtWireSelfTest_t st;
    uint32_t mask = (1u<<0)|(1u<<1)|(1u<<2)|(1u<<4)|(1u<<5)|(1u<<6);
    memcpy(&st.bitmask, &mask, sizeof(mask));
    dump("0xFFEE SelfTest", &st, sizeof(st));

    /* 0xFFEF Ack WRITE (16 B): encounter_id */
    static const uint8_t enc_id[16] = {0x22,0x22,0x22,0x22,0x22,0x22,0x42,0x22,
                                       0x82,0x22,0x22,0x22,0x22,0x22,0x22,0x22};
    dump("0xFFEF Ack", enc_id, sizeof(enc_id));

    /* 0xFFF0 Context WRITE (64 B) */
    RvtWireContext_t ctx;
    memset(&ctx, 0, sizeof(ctx));
    memcpy(ctx.patient_id, pid, 16);
    for (int i = 0; i < 16; i++) ctx.chw_user_id[i] = (uint8_t)(0x92 + i);
    for (int i = 0; i < 16; i++) ctx.facility_id[i] = (uint8_t)i;
    for (int i = 0; i < 16; i++) ctx.ruleset_id[i] = (uint8_t)(0xF0 + i);
    dump("0xFFF0 Context", &ctx, sizeof(ctx));

    /* 0xFFE7 record payload + chunks. SYNTHETIC example cbor/sig bytes
     * (pattern bytes, NOT a real signed encounter): cbor = A0..B7 (24 B),
     * sig = 00..3F (64 B). Status 0x04 = ok without NFC. */
    uint8_t ex_cbor[24], ex_sig[64], payload[RVT_REC_MAX_PAYLOAD];
    for (int i = 0; i < 24; i++) ex_cbor[i] = (uint8_t)(0xA0 + i);
    for (int i = 0; i < 64; i++) ex_sig[i] = (uint8_t)i;
    size_t plen = rvt_record_build_payload(RVT_REC_OK_NO_NFC, 0, false,
                                           ex_cbor, sizeof(ex_cbor), ex_sig,
                                           payload, sizeof(payload));
    dump("0xFFE7 payload(status=0x04)", payload, plen);
    dump_chunks("0xFFE7 chunks", payload, plen, 23);
    dump_chunks("0xFFE7 chunks", payload, plen, 247);

    /* Error payloads */
    size_t elen = rvt_record_build_payload(RVT_REC_MISSING_VITALS, 0x05, true,
                                           NULL, 0, NULL, payload, sizeof(payload));
    dump("0xFFE7 payload(status=0x10,missing=0x05)", payload, elen);
    dump_chunks("0xFFE7 chunks", payload, elen, 23);
    elen = rvt_record_build_payload(RVT_REC_NO_CONTEXT, 0, false,
                                    NULL, 0, NULL, payload, sizeof(payload));
    dump("0xFFE7 payload(status=0x11)", payload, elen);
    return 0;
}
