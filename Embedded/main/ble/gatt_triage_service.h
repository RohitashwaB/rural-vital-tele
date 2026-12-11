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

/* Returns true while a BLE client is connected. */
bool rvt_gatt_is_connected(void);

/* Register a write callback for 0xFFE2/0xFFE5/0xFFEA/0xFFEB/0xFFEE writes.
 * cb(chr_uuid, data, len) is invoked from the GATT access context. */
typedef void (*rvt_gatt_write_cb_t)(uint16_t chr_uuid, const uint8_t *data, uint16_t len);
void rvt_gatt_set_write_callback(rvt_gatt_write_cb_t cb);

#endif /* RVT_GATT_TRIAGE_SERVICE_H */
