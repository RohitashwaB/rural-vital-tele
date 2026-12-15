#ifndef RVT_OMRON_BP_CLIENT_H
#define RVT_OMRON_BP_CLIENT_H

#include <stdbool.h>
#include <stdint.h>

typedef struct {
    bool     valid;
    int16_t  systolic_mmhg;
    int16_t  diastolic_mmhg;
    int16_t  map_mmhg;
    int16_t  pulse_bpm;
    uint32_t rx_count;
    int64_t  updated_us;
} rvt_omron_bp_reading_t;

typedef struct {
    bool     bp_valid;
    int16_t  systolic_mmhg;
    int16_t  diastolic_mmhg;
    int16_t  map_mmhg;
    int16_t  bp_pulse_bpm;

    bool     spo2_valid;
    int16_t  spo2_pct_x10;
    int16_t  plx_pulse_bpm;

    bool     glucose_valid;
    int16_t  glucose_mg_dl;
} rvt_ble_hub_vitals_t;

void rvt_omron_bp_on_ble_sync(uint8_t own_addr_type);
void rvt_omron_bp_on_ble_reset(void);
void rvt_omron_bp_start_scan(void);
void rvt_omron_bp_unpair_all(void);
bool rvt_omron_bp_get_latest(rvt_omron_bp_reading_t *out);
void rvt_omron_bp_cli_status(void (*print_fn)(const char *s));

void rvt_ble_hub_get_vitals(rvt_ble_hub_vitals_t *out);
void rvt_ble_hub_tick(void);
void rvt_ble_hub_set_busy(bool busy);

#endif /* RVT_OMRON_BP_CLIENT_H */
