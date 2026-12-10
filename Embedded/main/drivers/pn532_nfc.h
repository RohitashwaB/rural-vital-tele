#ifndef RVT_PN532_NFC_H
#define RVT_PN532_NFC_H

#include "system_contracts.h"
#include "esp_err.h"
#include <stdint.h>
#include <stdbool.h>

/*--------------------------------------------------------------------------
 * PN532 SPI polling driver. Writes NDEF MIME record
 * (application/vnd.ruralhealth.cbor) at NTAG215 Page 4 (max 504 bytes)
 * with read-back verification.
 *--------------------------------------------------------------------------*/

#define RVT_NTAG215_PAGE_SIZE 4
#define RVT_NTAG215_USER_PAGES_START 4
#define RVT_NDEF_MIME_MAX 504

/* NDEF MIME record header (short record, MB/ME set). */
typedef struct {
    uint8_t  tnf;           /* 0xD1 = well-known, short record */
    uint8_t  type_len;      /* 3 ("urn") or MIME len */
    uint8_t  payload_len;
    uint8_t  type[32];      /* "application/vnd.ruralhealth.cbor" */
} __attribute__((packed)) rvt_ndef_mime_header_t;

/* Initialize PN532 over SPI. */
esp_err_t rvt_pn532_init(void);

/* Write CBOR payload as NDEF MIME record to NTAG215 page 4.
 * Returns ESP_OK only after read-back verification matches. */
esp_err_t rvt_pn532_write_ndef_cbor(const uint8_t *cbor, uint16_t len);

/* Read back current NDEF content from NTAG215 page 4. */
esp_err_t rvt_pn532_read_ndef(uint8_t *out, uint16_t *out_len);

/* Deinitialize PN532 / release SPI. */
esp_err_t rvt_pn532_deinit(void);

#endif /* RVT_PN532_NFC_H */
