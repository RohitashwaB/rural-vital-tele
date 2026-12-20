#ifndef RVT_AD8232_ECG_H
#define RVT_AD8232_ECG_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "sensors/ad8232_dsp.h"

typedef struct {
    bool     leads_off;
    bool     lo_plus;
    bool     lo_minus;
    uint8_t  fsm_state;     /* rvt_ecg_fsm_state_t */
    bool     clipped;
    bool     lead_inverted;
    uint8_t  sqi;           /* 0..100 */
    int16_t  hr_bpm;
    char     quality;       /* 'A' = clean live, 'B' = noisy/settling, 'F' = leads off */
    uint32_t sample_count;
    uint32_t beat_count;
} rvt_ecg_status_t;

void rvt_ecg_init(void);
void rvt_ecg_set_fallback_hr(int16_t bpm);
void rvt_ecg_get_status(rvt_ecg_status_t *out);
bool rvt_ecg_leads_off(void);
bool rvt_ecg_pop_batch(int16_t *out, size_t count);
void rvt_ecg_copy_latest(int16_t *out, size_t count);
void rvt_ecg_cli_cmd(const char *arg, void (*print_fn)(const char *s));

#endif /* RVT_AD8232_ECG_H */
