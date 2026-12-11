#!/usr/bin/env python3
"""test_verify_dump.py -- fixture test for tools/verify_dump.py.

Known P-256 key (fixed scalar) + known canonical CBOR payload:
  * verify_dump.verify_signature accepts the signature, and the CLI exits 0
    printing VALID and the decoded CBOR;
  * flipping one CBOR byte makes verification fail (CLI exits non-zero).

Run: python3 tools/test_verify_dump.py
"""
import importlib.util
import subprocess
import sys
import tempfile
from pathlib import Path

import cbor2
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature

TOOLS = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("verify_dump", TOOLS / "verify_dump.py")
verify_dump = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verify_dump)

# Fixed known key: scalar 0x0f1e...ff (< P-256 group order).
SCALAR = int(
    "0f1e2d3c4b5a69788796a5b4c3d2e1f00112233445566778899aabbccddeeff", 16)
PRIV = ec.derive_private_key(SCALAR, ec.SECP256R1())
PUB = PRIV.public_key()
PEM = PUB.public_bytes(
    serialization.Encoding.PEM,
    serialization.PublicFormat.SubjectPublicKeyInfo).decode()

PAYLOAD = {
    "encounter_id": "3f6d2a10-1234-4abc-8def-0123456789ab",
    "patient_id": "11111111-1111-4111-8111-111111111111",
    "card_id": None,
    "device_id": "33333333-3333-4333-8333-333333333333",
    "facility_id": "0926ebe6-6949-42bc-a893-7899ec09e794",
    "chw_user_id": "92c581b5-027f-44dd-9d1c-970dde9c994b",
    "ruleset_id": "f4d990ae-53ca-4f18-9779-773dad0dd35c",
    "recorded_at_rtc": "2026-12-11T10:00:00Z",
    "vitals": {
        "spo2_pct": 98, "heart_rate_bpm": 72, "body_temp_c": 36,
        "systolic_bp_mmhg": 120, "diastolic_bp_mmhg": 80,
        "bp_source": "BLE_GATT_0x1810", "signal_quality_idx": 90,
        "measured_at": "2026-12-11T10:00:00Z",
    },
    "news2_inputs": {
        "respiratory_rate_bpm": 16, "supplemental_oxygen": False,
        "consciousness_acvpu": "ALERT",
    },
    "news2_total_score": 0,
    "triage_tier": "GREEN",
}


def canonical_cbor(payload):
    def sort_recursive(o):
        if isinstance(o, dict):
            return {k: sort_recursive(v) for k, v in sorted(o.items())}
        if isinstance(o, list):
            return [sort_recursive(v) for v in o]
        return o
    return cbor2.dumps(sort_recursive(payload))


def sign_raw(raw):
    der = PRIV.sign(raw, ec.ECDSA(hashes.SHA256()))
    r, s = decode_dss_signature(der)
    return r.to_bytes(32, "big") + s.to_bytes(32, "big")


def dump_text(raw, sig):
    return (f"encounter_id={PAYLOAD['encounter_id']}\n"
            f"cbor={raw.hex()}\n"
            f"sig={sig.hex()}\n")


def main():
    raw = canonical_cbor(PAYLOAD)
    sig = sign_raw(raw)

    # Library-level: known key + known CBOR passes.
    assert verify_dump.verify_signature(raw, sig, PUB) is True, \
        "valid signature rejected"

    # Flip one byte in the middle of the CBOR: must fail.
    mutated = bytearray(raw)
    mutated[len(mutated) // 2] ^= 0xFF
    assert verify_dump.verify_signature(bytes(mutated), sig, PUB) is False, \
        "tampered CBOR accepted"

    # CLI-level: valid dump exits 0 and prints VALID + decoded CBOR.
    with tempfile.TemporaryDirectory() as td:
        td = Path(td)
        (td / "dump.txt").write_text(dump_text(raw, sig))
        (td / "pubkey.pem").write_text(PEM)
        r = subprocess.run(
            [sys.executable, str(TOOLS / "verify_dump.py"),
             str(td / "dump.txt"), "--pem", str(td / "pubkey.pem")],
            capture_output=True, text=True, timeout=30)
        assert r.returncode == 0, f"CLI valid dump exit={r.returncode}\n{r.stdout}\n{r.stderr}"
        assert "signature: VALID" in r.stdout, r.stdout
        assert PAYLOAD["encounter_id"] in r.stdout, r.stdout
        assert '"triage_tier": "GREEN"' in r.stdout, r.stdout

        (td / "dump_bad.txt").write_text(dump_text(bytes(mutated), sig))
        r = subprocess.run(
            [sys.executable, str(TOOLS / "verify_dump.py"),
             str(td / "dump_bad.txt"), "--pem", str(td / "pubkey.pem")],
            capture_output=True, text=True, timeout=30)
        assert r.returncode != 0, "CLI accepted tampered dump"
        assert "signature: INVALID" in r.stdout, r.stdout

    print("FIXTURE OK: known key+CBOR verifies; one flipped byte fails")


if __name__ == "__main__":
    main()
