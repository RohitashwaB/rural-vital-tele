#ifndef RVT_AD8232_ECG_H
#define RVT_AD8232_ECG_H

#include <stdbool.h>
#include <stdint.h>

typedef struct {
    bool     leads_off;
    bool     lo_plus;
    bool     lo_minus;
    int16_t  hr_bpm;
    char     quality;       /* 'A' = clean QRS, 'B' = noisy, 'F' = leads off / sim */
    uint32_t sample_count;
    uint32_t beat_count;
} rvt_ecg_status_t;

void rvt_ecg_init(void);
void rvt_ecg_set_fallback_hr(int16_t bpm);
void rvt_ecg_get_status(rvt_ecg_status_t *out);
void rvt_ecg_copy_latest(int16_t *out, size_t count);
void rvt_ecg_cli_cmd(const char *arg, void (*print_fn)(const char *s));

#endif /* RVT_AD8232_ECG_H */
