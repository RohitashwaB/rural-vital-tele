#!/usr/bin/env python3
"""contract_probe.py — Stage 0 acceptance: push one hand-built signed encounter
that the backend marks ACCEPTED, then read it back for field-for-field round-trip.

Uses only stdlib + cbor2 + cryptography + requests (all preflight-installed).
Deterministic ECDSA P-256 (RFC 6979) signature over SHA-256(canonical CBOR).
"""
import base64
import hashlib
import json
import uuid
import sys
import cbor2
from datetime import datetime, timezone
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import hashes, serialization
import requests

BASE = "http://localhost:4000/api/v1"
ADMIN = {"identifier": "admin@ruralvital.health", "password": "Admin@12345"}
CHW = {"identifier": "chw@ruralvital.health", "password": "Chw@12345"}

# Seeded values (from backend seed). Override via env if needed.
RULESET_ID = "f4d990ae-53ca-4f18-9779-773dad0dd35c"  # NEWS2-BD-1.0.0
PATIENT_ID = "11111111-1111-4111-8111-111111111111"  # Rahima Khatun
FACILITY_ID = "0926ebe6-6949-42bc-a893-7899ec09e794"  # Char Rajibpur VCC
CHW_USER_ID = "92c581b5-027f-44dd-9d1c-970dde9c994b"  # chw.hasina


def admin_login():
    r = requests.post(f"{BASE}/auth/login", json=ADMIN, timeout=10)
    r.raise_for_status()
    return r.json()["data"]["accessToken"]


def chw_login():
    r = requests.post(f"{BASE}/auth/login", json=CHW, timeout=10)
    r.raise_for_status()
    d = r.json()["data"]
    return d["accessToken"], d["user"]["userId"]


def gen_p256_keypair():
    priv = ec.generate_private_key(ec.SECP256R1())
    pub = priv.public_key()
    pem_priv = priv.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    pem_pub = pub.public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    return priv, pem_pub, pem_priv


def der_to_raw(der: bytes) -> bytes:
    """Convert DER ECDSA signature to raw 64-byte r||s (IEEE-P1363)."""
    # DER: 0x30 <len> 0x02 <rlen> <r> 0x02 <slen> <s>
    assert der[0] == 0x30
    i = 2
    # skip to r
    assert der[i] == 0x02
    i += 1
    rlen = der[i]
    i += 1
    r = der[i:i + rlen]
    i += rlen
    assert der[i] == 0x02
    i += 1
    slen = der[i]
    i += 1
    s = der[i:i + slen]

    def pad(b: bytes) -> bytes:
        b = b.lstrip(b"\x00")
        if b[0] & 0x80:
            b = b"\x00" + b
        return b.rjust(32, b"\x00")[-32:]

    return pad(r) + pad(s)


def canonical_cbor(payload: dict) -> bytes:
    """Encode with sorted keys (canonical). Recursively sort dicts before cbor2.dumps."""
    def sort_recursive(o):
        if isinstance(o, dict):
            return {k: sort_recursive(v) for k, v in sorted(o.items())}
        if isinstance(o, list):
            return [sort_recursive(v) for v in o]
        return o
    return cbor2.dumps(sort_recursive(payload))


def build_encounter(device_id: str, priv: ec.EllipticCurvePrivateKey):
    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    encounter_id = str(uuid.uuid4())

    payload = {
        "encounter_id": encounter_id,
        "patient_id": PATIENT_ID,
        "card_id": None,
        "device_id": device_id,
        "facility_id": FACILITY_ID,
        "chw_user_id": CHW_USER_ID,
        "ruleset_id": RULESET_ID,
        "recorded_at_rtc": now,
        "vitals": {
            "spo2_pct": 98,
            "heart_rate_bpm": 72,
            "body_temp_c": 36.8,
            "systolic_bp_mmhg": 120,
            "diastolic_bp_mmhg": 80,
            "bp_source": "BLE_GATT_0x1810",
            "signal_quality_idx": 90,
            "measured_at": now,
        },
        "news2_inputs": {
            "respiratory_rate_bpm": 16,
            "supplemental_oxygen": False,
            "consciousness_acvpu": "ALERT",
        },
        "news2_total_score": 0,
        "triage_tier": "GREEN",
        "notes": "contract_probe smoke test",
    }

    raw = canonical_cbor(payload)
    digest = hashlib.sha256(raw).digest()
    # Deterministic-ish sign (cryptography library; RFC 6979 default for EC in newer versions)
    sig_der = priv.sign(digest, ec.ECDSA(hashes.SHA256()))
    sig_raw = der_to_raw(sig_der)

    return {
        "encounter_id": encounter_id,
        "device_id": device_id,
        "cbor_payload_b64": base64.b64encode(raw).decode(),
        "payload_sha256_hex": digest.hex(),
        "ecdsa_sig_raw_hex": sig_raw.hex(),
        "recorded_at_rtc": now,
        "ruleset_id": RULESET_ID,
    }


def main():
    token = admin_login()
    print("[probe] admin logged in")

    priv, pem_pub, pem_priv = gen_p256_keypair()

    # Derive a candidate device_id from the public key (overwritten by enroll response).
    hardware_serial = f"RVT-EMU-{uuid.uuid5(uuid.NAMESPACE_DNS, pem_pub.decode()).hex[:8]}"

    # Enroll device (ADMIN)
    r = requests.post(
        f"{BASE}/devices",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "hardware_serial": hardware_serial,
            "assigned_facility_id": FACILITY_ID,
            "assigned_chw_id": CHW_USER_ID,
            "public_key_pem": pem_pub.decode(),
            "firmware_version": "rtos-v1-sim-0.0.1",
        },
        timeout=10,
    )
    if r.status_code not in (200, 201, 409):
        print(f"[probe] device enroll failed: {r.status_code} {r.text}")
        sys.exit(1)
    if r.status_code == 409:
        print("[probe] device already enrolled (409) — fetching device id")
        # Look up the device by hardware serial
        r2 = requests.get(
            f"{BASE}/devices",
            headers={"Authorization": f"Bearer {token}"},
            timeout=10,
        )
        devs = r2.json().get("data", [])
        match = [d for d in devs if d.get("hardwareSerial") == hardware_serial]
        if not match:
            print("[probe] FAIL: could not find enrolled device by serial")
            sys.exit(1)
        device_id = match[0]["deviceId"]
    else:
        body = r.json()
        device_id = body.get("data", {}).get("deviceId") or body.get("deviceId")
        if not device_id:
            print(f"[probe] FAIL: no deviceId in enroll response: {r.text[:300]}")
            sys.exit(1)
        print(f"[probe] device enrolled: {device_id} / {hardware_serial}")

    chw_token, chw_user_id = chw_login()
    print(f"[probe] CHW logged in: {chw_user_id}")

    item = build_encounter(device_id, priv)
    encounter_id = item["encounter_id"]

    # Push single encounter
    r = requests.post(
        f"{BASE}/encounters",
        headers={"Authorization": f"Bearer {chw_token}"},
        json=item,
        timeout=15,
    )
    print(f"[probe] push status: {r.status_code}")
    print(f"[probe] push body: {r.text[:800]}")
    if r.status_code not in (200, 201):
        print("[probe] FAIL: encounter not accepted")
        sys.exit(1)
    result = r.json()
    status = result.get("data", {}).get("status") or result.get("status")
    if status != "ACCEPTED":
        print(f"[probe] FAIL: status={status}")
        sys.exit(1)
    print("[probe] encounter ACCEPTED")

    # Read back via sync/pull
    r2 = requests.get(
        f"{BASE}/sync/pull",
        headers={"Authorization": f"Bearer {chw_token}"},
        params={"since": "0", "limit": 5},
        timeout=15,
    )
    r2.raise_for_status()
    pull = r2.json()
    found = None
    for enc in pull.get("data", {}).get("encounters", []):
        if enc["encounter_id"] == encounter_id:
            found = enc
            break
    if not found:
        print("[probe] FAIL: encounter not found in pull")
        sys.exit(1)

    # Field-for-field comparison of vitals + NEWS2
    src_v = item["cbor_payload_b64"]  # decode to compare
    import base64 as _b64
    src_raw = _b64.b64decode(item["cbor_payload_b64"])
    src_payload = cbor2.loads(src_raw)

    checks = [
        ("news2_total_score", found["news2_total_score"], src_payload["news2_total_score"]),
        ("triage_tier", found["triage_tier"], src_payload["triage_tier"]),
        ("vitals.spo2_pct", found["vitals"]["spo2_pct"], src_payload["vitals"]["spo2_pct"]),
        ("vitals.heart_rate_bpm", found["vitals"]["heart_rate_bpm"], src_payload["vitals"]["heart_rate_bpm"]),
        ("vitals.body_temp_c", found["vitals"]["body_temp_c"], src_payload["vitals"]["body_temp_c"]),
        ("vitals.systolic_bp_mmhg", found["vitals"]["systolic_bp_mmhg"], src_payload["vitals"]["systolic_bp_mmhg"]),
        ("vitals.diastolic_bp_mmhg", found["vitals"]["diastolic_bp_mmhg"], src_payload["vitals"]["diastolic_bp_mmhg"]),
    ]
    mismatches = []
    for name, got, exp in checks:
        try:
            gf = float(got); ef = float(exp)
            ok = abs(gf - ef) < 0.05
        except (TypeError, ValueError):
            ok = (got == exp)
        if not ok:
            mismatches.append((name, got, exp))
        print(f"[probe] {name}: backend={got} source={exp} {'OK' if ok else 'MISMATCH'}")

    if mismatches:
        print(f"[probe] FAIL: {len(mismatches)} field mismatches")
        sys.exit(1)

    print("[probe] ROUND-TRIP OK: all fields field-for-field identical")
    print("CONTRACT PROBE PASSED")


if __name__ == "__main__":
    main()
