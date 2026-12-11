#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "crypto/ecdsa_signer.h"

int main(int argc, char **argv)
{
    if (argc != 3) {
        fprintf(stderr, "usage: %s <data-file> <pem-out-file>\n", argv[0]);
        return 2;
    }
    FILE *f = fopen(argv[1], "rb");
    if (!f) {
        perror("fopen data");
        return 1;
    }
    fseek(f, 0, SEEK_END);
    long len = ftell(f);
    fseek(f, 0, SEEK_SET);
    uint8_t *data = malloc(len > 0 ? (size_t)len : 1);
    if (len > 0 && fread(data, 1, (size_t)len, f) != (size_t)len) {
        fclose(f);
        return 1;
    }
    fclose(f);

    if (!rvt_ecdsa_device_key_init()) {
        fprintf(stderr, "key init failed\n");
        return 1;
    }
    uint8_t sig[64];
    if (!rvt_ecdsa_sign(data, (size_t)len, sig)) {
        fprintf(stderr, "sign failed\n");
        return 1;
    }
    char pem[512];
    if (!rvt_ecdsa_device_pubkey_pem(pem, sizeof(pem))) {
        fprintf(stderr, "pubkey export failed\n");
        return 1;
    }
    FILE *pf = fopen(argv[2], "w");
    if (!pf) {
        perror("fopen pem");
        return 1;
    }
    fputs(pem, pf);
    fclose(pf);
    for (int i = 0; i < 64; i++) printf("%02x", sig[i]);
    printf("\n");
    free(data);
    return 0;
}
