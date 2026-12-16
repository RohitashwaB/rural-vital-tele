#ifndef RVT_GATT_TRIAGE_SERVICE_H
#define RVT_GATT_TRIAGE_SERVICE_H

#include "system_contracts.h"
#include <stdint.h>
#include <stdbool.h>

/*--------------------------------------------------------------------------
 * NimBLE GATT Server: Service 0xFFE0, chars 0xFFE1..0xFFF0.
 * Wire layouts: see the RvtWire* structs in system_contracts.h and
 * docs/PHONE_CONTRACT.md. Single NimBLE init place (this module):
 * nimble_port_init -> cfg callbacks -> GAP svc + GATT svcs -> name ->
 * nimble_port_freertos_init(host task). Advertising starts in sync_cb.
 *--------------------------------------------------------------------------*/

/* Initialize NimBLE stack (controller+HCI+host) and start the host task.
 * Call exactly once, from app_main. Advertising begins in sync_cb. */
bool rvt_gatt_triage_service_init(void);

/* Push a LiveVitals notification (0xFFE4, wire 10 B: 5 B vitals + 5 B BP). */
bool rvt_gatt_notify_live_vitals(const LiveVitals_t *vitals);

/* Push a TriageResult notification (0xFFE6, wire 4 B). */
bool rvt_gatt_notify_triage_result(const TriageResult_t *result);

/* Push an EcgStream notification (0xFFE9, wire 42 B; shell until F4). */
bool rvt_gatt_notify_ecg_stream(const RvtWireEcgStream_t *stream);

/* Push an EcgStatus notification (0xFFEC, wire 4 B). */
bool rvt_gatt_notify_ecg_status(const RvtWireEcgStatus_t *status);

/* Push an AuxAlerts notification (0xFFED, wire 2 B). */
bool rvt_gatt_notify_aux_alerts(uint16_t alerts);

/* Update DeviceInfo characteristic (0xFFE1) and SelfTest mask (0xFFEE). */
bool rvt_gatt_update_device_info(const RvtWireDeviceInfo_t *info);
void rvt_gatt_set_self_test_mask(uint32_t mask);

/* Returns true while a BLE client is connected. */
bool rvt_gatt_is_connected(void);

/* Negotiated ATT MTU (23 until exchange completes). */
uint16_t rvt_gatt_mtu(void);

/* Queue a signed-record reply on 0xFFE7 (INDICATE, chunked per MTU).
 * Builds payload via record_chunker and sends from the record TX task.
 * One transfer in flight + one queued; returns false if both slots busy
 * or payload build fails. Safe to call from the GATT write callback. */
bool rvt_gatt_send_record(uint8_t status, uint8_t extra, bool has_extra,
                          const uint8_t *cbor, uint16_t cbor_len,
                          const uint8_t sig[RVT_SIG_LEN]);

/* True while a record transfer is active or queued. */
bool rvt_gatt_record_busy(void);

/* Register a write callback. Invoked from the GATT access context for
 * every length-valid write (0xFFE2/0xFFE3/0xFFE5/0xFFE7/0xFFEA/0xFFEB/
 * 0xFFEF/0xFFF0). cb(chr_uuid, data, len); len == wire struct size. */
typedef void (*rvt_gatt_write_cb_t)(uint16_t chr_uuid, const uint8_t *data, uint16_t len);
void rvt_gatt_set_write_callback(rvt_gatt_write_cb_t cb);

#endif /* RVT_GATT_TRIAGE_SERVICE_H */
