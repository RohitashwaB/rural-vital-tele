# BACKEND_GAPS.md — Embedded vs Backend Contract Differences

Source of truth: `Backend/src/app/module/sync/sync.validation.ts`, `sync.service.ts`, `news2Engine.ts`, `ecdsaVerifier.ts`, `config/index.ts`.
Embedded side: `Embedded/main/crypto/cbor_encoder.c`, `Embedded/main/crypto/ecdsa_signer.c`, `Embedded/lib/core/news2.c`, `Embedded/main/include/system_contracts.h`.

## Schema field differences

| Field | Backend expectation | Embedded (cbor_encoder.c) | Status |
|---|---|---|---|
| `recorded_at_rtc` | ISO-8601 text (`z.coerce.date()`) | unix seconds (`"%u"`) via `cbor_put_ts()` | GAP — must emit ISO-8601 text |
| `vitals.measured_at` | ISO-8601 text | unix seconds via `cbor_put_ts()` | GAP — same as above |
| `vitals.bp_source` | `BLE_GATT_0x1810` \| `MANUAL_CUFF_ENTRY` | hardcoded `"BLE_GATT_0x1810"` | GAP — must be dynamic per source |
| `news2_inputs.supplemental_oxygen` | CBOR boolean (major 7) | CBOR unsigned int (0/1) | GAP — cborg decodes uint as number, `z.boolean()` fails |
| `news2_inputs.consciousness_acvpu` | CBOR text string (enum) | CBOR unsigned int | GAP — `z.enum()` expects text |
| `triage_tier` | CBOR text string (enum) | CBOR unsigned int | GAP — `z.enum()` expects text |
| UUIDs (`encounter_id`, etc.) | 16-byte CBOR bstr | 16-byte CBOR bstr via `cbor_put_uuid()` | OK |
| CBOR key order | Lexicographic per `rvt_cbor_key_t` | Matches (12-key map) | OK |
| `card_id` null | CBOR null (`0xF0`) | `0xF0` when all-zero UUID | OK |

## Signature

| Item | Backend expectation | Embedded | Status |
|---|---|---|---|
| Algorithm | ECDSA P-256 / SHA-256 | Stubbed (non-operational) | GAP — real mbedTLS 3.x signing required in `ecdsa_signer.c` |
| Output format | Raw 64-byte IEEE-P1363 `r\|s`, 128-char lowercase hex | Stubbed returns `false` | GAP — same |
| Wire field | `ecdsa_sig_raw_hex` | N/A (signer stubbed) | GAP — same |

## NEWS2 scoring

| Item | Backend expectation | Embedded (`lib/core/news2.c`) | Status |
|---|---|---|---|
| 7 subscores (RR, SpO2, O2, SBP, HR, ACVPU, Temp) | Backend `computeNews2()` oracle | Replicated exactly | OK |
| Total = sum (0-21), singleParamRed | `redScoreThreshold=7`, `yellowScoreThreshold=5` | Matches | OK |
| Tier: RED >=7 or any subscore==3 | YELLOW >=5, else GREEN | Matches | OK |

## Extra-field risks

- Glucose, ECG waveform SHA-256, and pulse are **not** encoded in the CBOR payload. Backend `encounterPayloadSchema` uses `.passthrough()` — extra keys are tolerated but ignored. Per `ASSUMPTIONS.md` A-21, extras live in sidecar (`/ecg/<eid>.bin`). Not a validation risk, but data is not persisted by backend.
- `body_temp_c` encoded as CBOR int (truncated x10/10). Backend `z.number()` accepts integers; precision loss of 0.1°C is acceptable.

## Required fixes

1. `cbor_put_ts()`: emit real ISO-8601 text (e.g. `"2024-12-10T14:27:16Z"`) instead of unix seconds.
2. `supplemental_oxygen`: emit CBOR boolean (major type 7, value 0xF4/0xF5).
3. `consciousness_acvpu`: emit CBOR text string (`"ALERT"` \| `"CONFUSION"` \| `"VOICE"` \| `"PAIN"` \| `"UNRESPONSIVE"`).
4. `triage_tier`: emit CBOR text string (`"GREEN"` \| `"YELLOW"` \| `"RED"`).
5. `bp_source`: set dynamically based on actual BP source.
6. `ecdsa_signer.c`: implement real mbedTLS 3.x ECDSA-P256 signing (SHA-256 digest of canonical CBOR, raw 64-byte r||s output).
