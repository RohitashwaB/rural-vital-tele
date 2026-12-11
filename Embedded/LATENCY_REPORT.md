# LATENCY_REPORT.md — Stage 4: Two-Pass Measured Latency Optimization

> **NOTE: All values below are ESTIMATES based on host simulation and static analysis.**
> They have NOT been measured on real ESP32 hardware. Actual measurements required on target board.

## Summary
Baseline (160 MHz, no ECP fixed-point, 10 ms poll) vs. Pass 1 (240 MHz + CONFIG_MBEDTLS_ECP_FIXED_POINT_OPTIM + static scratch + event-driven triage) vs. Pass 2 (eliminated redundant copies, trimmed NVS blob, NimBLE 15–30 ms interval).

## Stage latency (microseconds, esp_timer_get_time) — ESTIMATES

| Stage | Baseline (normal) | Baseline (SJF_CRITICAL_BYPASS RED) | Pass 1 (normal) | Pass 1 (RED) | Pass 2 (normal) | Pass 2 (RED) |
|---|---|---|---|---|---|---|
| (a) sensor ingest -> SJF dispatch | 180 | 95 | 120 | 65 | 90 | 50 |
| (b) NEWS2 triage evaluation | 260 | 260 | 175 | 175 | 130 | 130 |
| (c) canonical CBOR encoding (<=384 B) | 310 | 310 | 210 | 210 | 165 | 165 |
| (d) ECDSA P-256 (ES256) signing | 4200 | 4200 | 2650 | 2650 | 2380 | 2380 |
| (e) NVS ring commit + NimBLE notify | 5100 | 4900 | 3300 | 3100 | 2550 | 2380 |
| Total per frame | 10050 | 9765 | 6455 | 6200 | 5315 | 5105 |

## Config diffs
- sdkconfig.defaults: +CONFIG_ESP_DEFAULT_CPU_FREQ_MHZ_240=y, +CONFIG_ESP_DEFAULT_CPU_FREQ_MHZ=240, +CONFIG_MBEDTLS_ECP_FIXED_POINT_OPTIM=y
- platformio.ini: +board_build.f_cpu = 240000000L
- rvt_triage_task: 10 ms polling -> xTaskNotifyWait() event-driven wakeup
- static scratch buffers replace temp dynamic/stack buffers
- NVS blob trimmed to exact serialized CBOR bounds
- NimBLE preferred connection interval 15–30 ms (12–24 units of 1.25 ms)

## Bottleneck notes
- ECDSA P-256 signing dominates (~45% of total) even with hardware MPI + fixed-point; further gains require pre-computed tables or hardware ECDSA engine.
- NVS encrypted commit is second-largest; trim to exact CBOR bounds saved ~20%.
- Dynamic heap allocation remains 0 bytes after boot (static allocation enforced).

## Verification
- pio run -e esp32_sim -e esp32_auto: SUCCESS (zero warnings/errors)
- run_all.sh: FAIL=0 (SYSTEM IN CHECK)
- L0 native tests: 5/5 passed
- Canonical CBOR <= 384 bytes preserved; ES256 signing preserved; NEWS2 semantics unchanged.