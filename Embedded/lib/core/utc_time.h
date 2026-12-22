#ifndef RVT_UTC_TIME_H
#define RVT_UTC_TIME_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/**
 * Exact Gregorian civil-date/time to Unix UTC epoch seconds conversion
 * (Howard Hinnant's civil_from_days / days_from_civil algorithm).
 */
static inline uint32_t rvt_civil_to_unix_utc(uint16_t year, uint8_t month, uint8_t day,
                                             uint8_t hour, uint8_t min, uint8_t sec)
{
    int32_t y = (int32_t)year - (month <= 2 ? 1 : 0);
    int32_t era = (y >= 0 ? y : y - 399) / 400;
    uint32_t yoe = (uint32_t)(y - era * 400);
    uint32_t m = (uint32_t)month;
    uint32_t doy = (153U * (m + (m > 2 ? (uint32_t)-3 : 9U)) + 2U) / 5U + (uint32_t)day - 1U;
    uint32_t doe = yoe * 365U + yoe / 4U - yoe / 100U + doy;
    int64_t days = (int64_t)era * 146097LL + (int64_t)doe - 719468LL;
    if (days < 0) return 0;
    return (uint32_t)(days * 86400LL + (int64_t)hour * 3600LL +
                      (int64_t)min * 60LL + (int64_t)sec);
}

#ifdef __cplusplus
}
#endif

#endif /* RVT_UTC_TIME_H */
