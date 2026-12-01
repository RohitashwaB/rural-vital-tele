#ifndef RVT_GATT_TRIAGE_SERVICE_H
#define RVT_GATT_TRIAGE_SERVICE_H

#include "system_contracts.h"
#include <stdint.h>
#include <stdbool.h>

/*--------------------------------------------------------------------------
 * NimBLE GATT Server: Service 0xFFE0, chars 0xFFE1..0xFFE8.
 * LiveVitals (0xFFE4) notify @ 500 ms.
 *--------------------------------------------------------------------------*/

/* Initialize NimBLE stack and register the 0xFFE0 service. */
bool rvt_gatt_triage_service_init(void);

/* Push a LiveVitals notification (0xFFE4) to subscribed clients. */
bool rvt_gatt_notify_live_vitals(const LiveVitals_t *vitals);

/* Push a TriageResult indication/notify (0xFFE6). */
bool rvt_gatt_notify_triage_result(const TriageResult_t *result);

/* Update DeviceInfo characteristic (0xFFE1) from NVS. */
bool rvt_gatt_update_device_info(const DeviceInfo_t *info);

/* BLE task entry point (pinned to Core 0, P2). */
void rvt_ble_task(void *pv);

#endif /* RVT_GATT_TRIAGE_SERVICE_H */
