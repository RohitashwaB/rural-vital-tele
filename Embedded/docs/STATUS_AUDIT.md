# Status Audit

| Stage/Deliverable | Status | Evidence |
|---|---|---|
| Stage P preflight | EXISTS-UNTESTED | tools/preflight.sh present; logs/preflight.log |
| Stage 0 contract | EXISTS-UNTESTED | docs/CONTRACT.md, tools/contract_probe.py |
| Stage 1 NEWS2 | EXISTS-UNTESTED | lib/core/news2.c, test not run |
| Stage 2 SJF | EXISTS-TESTED | test/test_sjf.cpp (T1/T2 pass) |
| Stage 3 CBOR | EXISTS-UNTESTED | main/crypto/cbor_encoder.c |
| Stage 4 journal | EXISTS-UNTESTED | main/storage/nvs_ring_buffer.c |
| Stage 5 signing | EXISTS-UNTESTED | main/crypto/ecdsa_signer.c |
| Stage 6 tasks | MISSING | src empty |
| Stage 7 resilience | MISSING | none |
| Stage 8 smoke | MISSING | tools/run_all.sh absent |
| Tools (section 12) | MISSING/PARTIAL | only preflight, contract_probe |
| Firmware build | MISSING | pio not installed |

Evidence: `ls` of Embedded; `find` above.
