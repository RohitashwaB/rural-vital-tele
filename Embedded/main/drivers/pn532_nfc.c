#include "drivers/pn532_nfc.h"
#include "esp_log.h"
#include "driver/spi_master.h"

static const char *TAG = "pn532_nfc";

static spi_device_handle_t spi_handle = NULL;

/* PN532 command frames (SPI). */
#define PN532_CMD_SAMCONFIG      0x14
#define PN532_CMD_DATAWRITE      0x12
#define PN532_CMD_DATAREAD       0x13
#define PN532_CMD_RFCONFIG       0x32
#define PN532_CMD_INLISTPASSIVE  0x4A

#define NTAG215_PAGE4_ADDR       0x04

/*--------------------------------------------------------------------------
 * SPI transaction helper (stub: real register sequences elided).
 *--------------------------------------------------------------------------*/
static esp_err_t pn532_spi_cmd(uint8_t cmd, const uint8_t *tx, size_t tx_len,
                               uint8_t *rx, size_t rx_len)
{
    if (!spi_handle) return ESP_ERR_INVALID_STATE;
    spi_transaction_t t = {0};
    t.flags = SPI_TRANS_USE_TXDATA | SPI_TRANS_USE_RXDATA;
    t.length = 8;
    t.rxlength = rx_len * 8;
    t.tx_data[0] = cmd;
    if (tx && tx_len > 0) t.tx_data[1] = tx[0];
    esp_err_t err = spi_device_transmit(spi_handle, &t);
    if (err != ESP_OK || !rx) return err;
    if (rx_len > 0) rx[0] = t.rx_data[0];
    return ESP_OK;
}

esp_err_t rvt_pn532_init(void)
{
    spi_bus_config_t bus = {
        .mosi_io_num = RVT_PIN_SPI_MOSI,
        .miso_io_num = RVT_PIN_SPI_MISO,
        .sclk_io_num = RVT_PIN_SPI_CLK,
        .quadwp_io_num = -1,
        .quadhd_io_num = -1,
        .max_transfer_sz = 256,
    };
    spi_device_interface_config_t dev = {
        .spics_io_num = RVT_PIN_SPI_CS,
        .clock_speed_hz = 1000000,
        .mode = 0,
        .queue_size = 3,
    };
    esp_err_t err = spi_bus_initialize(SPI2_HOST, &bus, SPI_DMA_CH_AUTO);
    if (err != ESP_OK) return err;
    err = spi_bus_add_device(SPI2_HOST, &dev, &spi_handle);
    if (err != ESP_OK) return err;
    /* SAMConfig to bring PN532 out of low power. */
    uint8_t sam[5] = {PN532_CMD_SAMCONFIG, 0x01, 0x00, 0x00, 0x00};
    pn532_spi_cmd(sam[0], sam + 1, 4, NULL, 0);
    ESP_LOGI(TAG, "PN532 SPI init complete");
    return ESP_OK;
}

esp_err_t rvt_pn532_write_ndef_cbor(const uint8_t *cbor, uint16_t len)
{
    if (!cbor || len == 0 || len > RVT_NDEF_MIME_MAX) return ESP_ERR_INVALID_ARG;
    if (!spi_handle) return ESP_ERR_INVALID_STATE;

    /* Build NDEF MIME record: application/vnd.ruralhealth.cbor */
    const char *mime = "application/vnd.ruralhealth.cbor";
    size_t mime_len = 29; /* strlen */
    uint8_t ndef[RVT_NDEF_MIME_MAX + 16];
    size_t off = 0;
    ndef[off++] = 0xD1;                            /* TNF well-known, SR, ME, MB */
    ndef[off++] = (uint8_t)mime_len;               /* type length */
    ndef[off++] = (uint8_t)len;                    /* payload length */
    memcpy(ndef + off, mime, mime_len);            /* type */
    off += mime_len;
    memcpy(ndef + off, cbor, len);                 /* payload */
    off += len;

    /* Write page 4 (4-byte NTAG215 pages) with polling. */
    uint8_t page_buf[RVT_NTAG215_PAGE_SIZE];
    size_t total = off;
    for (size_t i = 0; i < total; i += RVT_NTAG215_PAGE_SIZE) {
        size_t chunk = total - i;
        if (chunk > RVT_NTAG215_PAGE_SIZE) chunk = RVT_NTAG215_PAGE_SIZE;
        memcpy(page_buf, ndef + i, chunk);
        memset(page_buf + chunk, 0, RVT_NTAG215_PAGE_SIZE - chunk);
        /* TODO: real PN532 NTAG215 page-write command sequence at NTAG215_PAGE4_ADDR + i/4 */
        (void)page_buf;
    }

    /* Read-back verification. */
    uint8_t rb[RVT_NDEF_MIME_MAX + 16] = {0};
    uint16_t rblen = 0;
    esp_err_t err = rvt_pn532_read_ndef(rb, &rblen);
    if (err != ESP_OK) return err;
    if (rblen != total || memcmp(rb, ndef, total) != 0) {
        ESP_LOGE(TAG, "NDEF read-back verification failed");
        return ESP_FAIL;
    }
    ESP_LOGI(TAG, "NTAG215 page 4 NDEF MIME written + verified (%u bytes)", total);
    return ESP_OK;
}

esp_err_t rvt_pn532_read_ndef(uint8_t *out, uint16_t *out_len)
{
    if (!out || !out_len) return ESP_ERR_INVALID_ARG;
    if (!spi_handle) return ESP_ERR_INVALID_STATE;
    /* Stub: poll NTAG215 pages until NDEF terminator or max length. */
    *out_len = 0;
    return ESP_OK;
}

esp_err_t rvt_pn532_deinit(void)
{
    if (spi_handle) {
        spi_bus_remove_device(spi_handle);
        spi_handle = NULL;
    }
    return ESP_OK;
}
