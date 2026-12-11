#!/usr/bin/env bash
# build_host_signer.sh -- host-compile test/host_signer against the framework
# mbedTLS/tf-psa-crypto sources and sign a file with main/crypto/ecdsa_signer.c.
#
# STATUS: BLOCKED after 3 attempts (2026-12-11, F1) -- see docs/BLOCKED.md.
#   1. Upstream CMake build: fails, ESP-IDF packaging strips the
#      mbedtls_framework python package generate_config_checks.py needs.
#   2. CMake with PYTHONPATH=tf-psa-crypto/framework/scripts: fails, vendored
#      layout paths (tf-psa-crypto/tf-psa-crypto/...) assumed by the scripts
#      do not exist in the IDF tree.
#   3. Manual gcc compile of tf-psa-crypto core+builtin sources: cascades
#      into generated/IDF-only headers (dispatch/psa_crypto_driver_wrappers*
#      via generate_driver_wrappers.py, pk_wrap.h from the pk module).
# The signer itself syntax-checks cleanly against the framework PSA headers
# with the shims in test/host_signer/shims (step 1 below always runs).
# To finish on the board: generate the driver wrappers, write a minimal
# MBEDTLS_CONFIG_FILE (PSA + ECP/ECDSA-deterministic + SHA256 + BASE64 +
# ENTROPY/CTR_DRBG, no PK/X509/TLS), compile the source list in step 2.
set -u
E="$(cd "$(dirname "$0")/.." && pwd)"
FW="${PLATFORMIO_FRAMEWORK:-$HOME/.platformio/packages/framework-espidf}"
MB="$FW/components/mbedtls/mbedtls"
INC="-I$E/test/host_signer/shims -I$E/main -I$E/main/include -I$E/include -I$E/lib/core -I$MB/tf-psa-crypto/include -I$MB/tf-psa-crypto/drivers/builtin/include -I$MB/include"

echo "[host_signer] syntax-check ecdsa_signer.c against framework PSA headers"
gcc -fsyntax-only -std=gnu11 -Wall -Wextra -DRVT_NATIVE_HOST=1 $INC \
    "$E/main/crypto/ecdsa_signer.c" || echo "[host_signer] SYNTAX CHECK FAILED"

echo "[host_signer] full host build is BLOCKED (see docs/BLOCKED.md); exiting 2"
exit 2
