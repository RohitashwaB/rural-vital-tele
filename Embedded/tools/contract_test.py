#!/usr/bin/env python3
"""contract_test.py — Stage 3 L1 contract smoke test against the live backend.

Flow (no hardware required):
  1. Login CHW (chw@ruralvital.health / Chw@12345) + ADMIN (for device enroll).
  2. Generate an ES256 P-256 keypair; enroll the edge device (POST /api/v1/devices).
  3. Verify the device key appears in /.well-known/jwks.json (kid/crv/x/y).
  4. Push canonical CBOR + raw r||s ES256 signatures for Green, Yellow, Red and
     Manual-Override encounters to POST /api/v1/sync/push; require 200/201 and
     counts.accepted == 4.
  5. Read back via GET /api/v1/sync/pull and compare vitals/NEWS2 field-for-field.
  6. Negative tests: duplicate replay, tampered signature, unenrolled key ->
     all rejected.

Requires: requests, cbor2, cryptography (installed by tools/preflight.sh).
Exits non-zero on any contract violation.
"""
import base64
import hashlib
import json
import sys
import uuid
from datetime import datetime, timezone

import cbor2
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import hashes, serialization
import requests

BASE = "http://localhost:4000/api/v1"
CHW = {"identifier": "chw@ruralvital.health", "password": "Chw@12345"}
ADMIN = {"identifier": "admin@ruralvital.health", "password": "Admin@12345"}

# Seeded backend fixtures (Backend/src/app/utils/seed.ts).
RULESET_ID = "f4d990ae-53ca-4f18-9779-773dad0dd35c"  # NEWS2-BD-1.0.0 (active)
PATIENT_ID = "11111111-1111-4111-8111-111111111111"  # Rahima Khatun
FACILITY_ID = "0926ebe6-6949-42bc-a893-7899ec09e794"  # Char Rajibpur VCC

TS = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def fail(msg):
    print(f"[contract_test] FAIL: {msg}")
    sys.exit(1)


def login(creds):
    r = requests.post(f"{BASE}/auth/login", json=creds, timeout=15)
    if r.status_code not in (200, 201):
        fail(f"login {creds['identifier']}: HTTP {r.status_code} {r.text[:200]}")
    data = r.json().get("data", {})
    token = data.get("accessToken")
    user = data.get("user", {})
    if not token:
        fail(f"login {creds['identifier']}: no accessToken in {r.text[:300]}")
    return token, user


def der_to_raw(der: bytes) -> bytes:
    assert der[0] == 0x30
    i = 2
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
        if b and b[0] & 0x80:
            b = b"\x00" + b
        return b.rjust(32, b"\x00")[-32:]

    return pad(r) + pad(s)


def canonical_cbor(payload):
    def sort_recursive(o):
        if isinstance(o, dict):
            return {k: sort_recursive(v) for k, v in sorted(o.items())}
        if isinstance(o, list):
            return [sort_recursive(v) for v in o]
        return o
    return cbor2.dumps(sort_recursive(payload))


# Backend news2Engine.ts oracle (Python mirror).
def score_resp(v):
    return 3 if v <= 8 else 1 if v <= 11 else 0 if v <= 20 else 2 if v <= 24 else 3

def score_spo2(v):
    return 3 if v <= 91 else 2 if v <= 93 else 1 if v <= 95 else 0

def score_sbp(v):
    return 3 if v <= 90 else 2 if v <= 100 else 1 if v <= 110 else 0 if v <= 219 else 3

def score_hr(v):
    return 3 if v <= 40 else 1 if v <= 50 else 0 if v <= 90 else 1 if v <= 110 else 2 if v <= 130 else 3

def score_temp(c):
    return 3 if c <= 35.0 else 1 if c <= 36.0 else 0 if c <= 38.0 else 1 if c <= 39.0 else 2

def compute_news2(rr, spo2, o2, sbp, hr, temp, acvpu):
    subs = {
        "resp": score_resp(rr), "spo2": score_spo2(spo2), "o2": 2 if o2 else 0,
        "temp": score_temp(temp), "sbp": score_sbp(sbp), "hr": score_hr(hr),
        "acvpu": 0 if acvpu == "ALERT" else 3,
    }
    total = sum(subs.values())
    tier = "RED" if (total >= 7 or any(v == 3 for v in subs.values())) else ("YELLOW" if total >= 5 else "GREEN")
    return total, tier


def build_encounter(device_id, chw_user_id, priv, vitals, news2_inputs, tier_label):
    total, tier = compute_news2(
        news2_inputs["respiratory_rate_bpm"], vitals["spo2_pct"],
        news2_inputs["supplemental_oxygen"], vitals["systolic_bp_mmhg"],
        vitals["heart_rate_bpm"], vitals["body_temp_c"],
        news2_inputs["consciousness_acvpu"])
    payload = {
        "encounter_id": str(uuid.uuid4()),
        "patient_id": PATIENT_ID,
        "card_id": None,
        "device_id": device_id,
        "facility_id": FACILITY_ID,
        "chw_user_id": chw_user_id,
        "ruleset_id": RULESET_ID,
        "recorded_at_rtc": TS,
        "vitals": {
            **vitals,
            "bp_source": tier_label["bp_source"],
            "signal_quality_idx": 90 if tier_label["fault"] else 85,
            "measured_at": TS,
        },
        "news2_inputs": news2_inputs,
        "news2_total_score": total,
        "triage_tier": tier,
        "notes": f"contract_test {tier_label['name']}",
    }
    raw = canonical_cbor(payload)
    digest = hashlib.sha256(raw).digest()
    sig_der = priv.sign(raw, ec.ECDSA(hashes.SHA256()))
    sig_raw = der_to_raw(sig_der)
    return {
        "encounter_id": payload["encounter_id"],
        "device_id": device_id,
        "cbor_payload_b64": base64.b64encode(raw).decode(),
        "payload_sha256_hex": digest.hex(),
        "ecdsa_sig_raw_hex": sig_raw.hex(),
        "recorded_at_rtc": TS,
        "ruleset_id": RULESET_ID,
        "expected": {"vitals": payload["vitals"], "tier": tier, "score": total,
                     "news2_inputs": news2_inputs},
    }


def main():
    if requests.get(f"{BASE.rsplit('/api/v1', 1)[0]}/api/v1/healthz", timeout=5).status_code != 200:
        print("[contract_test] SKIPPED: backend healthz not OK")
        sys.exit(0)

    admin_token, _ = login(ADMIN)
    chw_token, chw_user = login(CHW)
    chw_user_id = chw_user.get("userId") or chw_user.get("id")
    if not chw_user_id:
        fail("CHW login returned no userId")
    print(f"[contract_test] CHW logged in: userId={chw_user_id}")

    priv = ec.generate_private_key(ec.SECP256R1())
    pub_pem = priv.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo)

    serial = f"RVT-CT-{uuid.uuid4().hex[:12]}"
    r = requests.post(
        f"{BASE}/devices",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"hardware_serial": serial, "assigned_facility_id": FACILITY_ID,
              "assigned_chw_id": chw_user_id, "public_key_pem": pub_pem.decode(),
              "firmware_version": "rtos-stage-3-0.0.1"}, timeout=15)
    if r.status_code not in (200, 201, 409):
        fail(f"device enroll: HTTP {r.status_code} {r.text[:300]}")
    if r.status_code == 409:
        devs = requests.get(f"{BASE}/devices",
                            headers={"Authorization": f"Bearer {admin_token}"}, timeout=15).json().get("data", [])
        match = [d for d in devs if d.get("hardwareSerial") == serial]
        if not match:
            fail("enrolled device not found in device list")
        device_id = match[0]["deviceId"]
    else:
        body = r.json()
        device_id = (body.get("data") or {}).get("deviceId") or body.get("deviceId")
        if not device_id:
            fail(f"no deviceId in enroll response: {r.text[:300]}")
    print(f"[contract_test] device enrolled: {device_id} ({serial})")

    # JWKS must list the enrolled ES256 key.
    r = requests.get(f"{BASE.rsplit('/api/v1', 1)[0]}/.well-known/jwks.json", timeout=15)
    r.raise_for_status()
    jwks = r.json()
    jwk = next((k for k in jwks.get("keys", []) if k.get("kid") == device_id), None)
    if not jwk or jwk.get("crv") != "P-256" or jwk.get("alg") != "ES256":
        fail(f"device key missing/mismatched in JWKS: {jwks}")
    pub_numbers = priv.public_key().public_numbers()
    x = base64.urlsafe_b64encode(pub_numbers.x.to_bytes(32, "big")).rstrip(b"=").decode()
    y = base64.urlsafe_b64encode(pub_numbers.y.to_bytes(32, "big")).rstrip(b"=").decode()
    if jwk.get("x") != x or jwk.get("y") != y:
        fail("JWKS x/y does not match enrolled public key")
    print(f"[contract_test] JWKS verifies device key (kid={device_id})")

    green_vitals = {"spo2_pct": 98, "heart_rate_bpm": 72, "body_temp_c": 36.8,
                    "systolic_bp_mmhg": 120, "diastolic_bp_mmhg": 80}
    red_vitals = {"spo2_pct": 90, "heart_rate_bpm": 135, "body_temp_c": 39.5,
                  "systolic_bp_mmhg": 85, "diastolic_bp_mmhg": 55}
    yellow_vitals = {"spo2_pct": 94, "heart_rate_bpm": 95, "body_temp_c": 38.5,
                     "systolic_bp_mmhg": 105, "diastolic_bp_mmhg": 68}

    items = []
    items.append(build_encounter(device_id, chw_user_id, priv, green_vitals,
        {"respiratory_rate_bpm": 16, "supplemental_oxygen": False,
         "consciousness_acvpu": "ALERT", "systolic_bp_mmhg": 120,
         "heart_rate_bpm": 72, "body_temp_c": 36.8}, {"name": "green", "bp_source": "BLE_GATT_0x1810", "fault": False}))
    items.append(build_encounter(device_id, chw_user_id, priv, yellow_vitals,
        {"respiratory_rate_bpm": 22, "supplemental_oxygen": False,
         "consciousness_acvpu": "ALERT", "systolic_bp_mmhg": 105,
         "heart_rate_bpm": 95, "body_temp_c": 38.5}, {"name": "yellow", "bp_source": "BLE_GATT_0x1810", "fault": False}))
    items.append(build_encounter(device_id, chw_user_id, priv, red_vitals,
        {"respiratory_rate_bpm": 26, "supplemental_oxygen": True,
         "consciousness_acvpu": "PAIN", "systolic_bp_mmhg": 85,
         "heart_rate_bpm": 135, "body_temp_c": 39.5}, {"name": "red", "bp_source": "BLE_GATT_0x1810", "fault": False}))
    manual_vitals = {"spo2_pct": 92, "heart_rate_bpm": 85, "body_temp_c": 37.5,
                     "systolic_bp_mmhg": 105, "diastolic_bp_mmhg": 70}
    items.append(build_encounter(device_id, chw_user_id, priv, manual_vitals,
        {"respiratory_rate_bpm": 24, "supplemental_oxygen": False,
         "consciousness_acvpu": "ALERT", "systolic_bp_mmhg": 105,
         "heart_rate_bpm": 85, "body_temp_c": 37.5},
        {"name": "manual", "bp_source": "MANUAL_CUFF_ENTRY", "fault": False}))

    r = requests.post(
        f"{BASE}/sync/push",
        headers={"Authorization": f"Bearer {chw_token}"},
        json={"encounters": items}, timeout=30)
    if r.status_code not in (200, 201):
        fail(f"sync/push: HTTP {r.status_code} {r.text[:500]}")
    result = r.json()
    counts = result.get("counts") or result.get("data", {}).get("counts") or {}
    print(f"[contract_test] push: accepted={counts.get('accepted')} duplicate={counts.get('duplicate')} "
          f"rejected={counts.get('rejected')} retry={counts.get('retry')}")
    if counts.get("accepted", 0) != len(items):
        fail(f"expected {len(items)} accepted, got {counts.get('accepted')}")
    if counts.get("rejected", 0) or counts.get("retry", 0):
        fail(f"unexpected rejected/retry: {counts}")

    # Read-back field match.
    pulls = []
    since_seq = 0
    while True:
        r = requests.get(f"{BASE}/sync/pull", params={"since": str(since_seq), "limit": 100},
                         headers={"Authorization": f"Bearer {chw_token}"}, timeout=20)
        r.raise_for_status()
        batch = (r.json().get("data") or {}).get("encounters", [])
        pulls.extend(batch)
        if len(batch) < 100:
            break
        seqs = [int(e["sync_seq"]) for e in batch if "sync_seq" in e]
        if not seqs or max(seqs) <= since_seq:
            break
        since_seq = max(seqs)
    by_id = {e["encounter_id"]: e for e in pulls}
    for it in items:
        e = by_id.get(it["encounter_id"])
        if not e:
            fail(f"encounter {it['encounter_id']} not found in sync/pull")
        exp = it["expected"]
        v = e.get("vitals", {})
        checks = [
            ("spo2_pct", v.get("spo2_pct"), exp["vitals"]["spo2_pct"]),
            ("heart_rate_bpm", v.get("heart_rate_bpm"), exp["vitals"]["heart_rate_bpm"]),
            ("body_temp_c", v.get("body_temp_c"), exp["vitals"]["body_temp_c"]),
            ("systolic_bp_mmhg", v.get("systolic_bp_mmhg"), exp["vitals"]["systolic_bp_mmhg"]),
            ("diastolic_bp_mmhg", v.get("diastolic_bp_mmhg"), exp["vitals"]["diastolic_bp_mmhg"]),
            ("bp_source", v.get("bp_source"), exp["vitals"]["bp_source"]),
            ("triage_tier", e.get("triage_tier"), exp["tier"]),
            ("news2_total_score", e.get("news2_total_score"), exp["score"]),
        ]
        for name, got, ex in checks:
            def norm(x):
                if isinstance(x, str):
                    try:
                        return int(x)
                    except ValueError:
                        try:
                            return float(x)
                        except ValueError:
                            return x
                return x
            if norm(got) != norm(ex):
                fail(f"{it['encounter_id']} {name}: backend={got!r} expected={ex!r}")
        print(f"[contract_test] read-back OK: {it['encounter_id']} tier={exp['tier']} score={exp['score']}")

    # Negative: duplicate replay of an accepted encounter.
    dup = [dict(items[0])]
    r = requests.post(f"{BASE}/sync/push",
                      headers={"Authorization": f"Bearer {chw_token}"},
                      json={"encounters": dup}, timeout=20)
    if r.status_code not in (200, 201):
        fail(f"duplicate push: HTTP {r.status_code} {r.text[:300]}")
    counts = ((r.json().get("counts")) or (r.json().get("data", {}) or {}).get("counts") or {})
    if counts.get("duplicate", 0) < 1:
        fail(f"duplicate replay not detected: {counts}")
    print(f"[contract_test] duplicate replay rejected (duplicate={counts.get('duplicate')})")

    # Negative: tampered signature on a fresh encounter.
    tampered = build_encounter(device_id, chw_user_id, priv, green_vitals,
        {"respiratory_rate_bpm": 16, "supplemental_oxygen": False,
         "consciousness_acvpu": "ALERT", "systolic_bp_mmhg": 120,
         "heart_rate_bpm": 72, "body_temp_c": 36.8},
        {"name": "tampered", "bp_source": "BLE_GATT_0x1810", "fault": False})
    tampered["ecdsa_sig_raw_hex"] = "0" * 128
    r = requests.post(f"{BASE}/sync/push",
                      headers={"Authorization": f"Bearer {chw_token}"},
                      json={"encounters": [tampered]}, timeout=20)
    if r.status_code not in (200, 201):
        fail(f"tampered push: HTTP {r.status_code} {r.text[:300]}")
    counts = ((r.json().get("counts")) or (r.json().get("data", {}) or {}).get("counts") or {})
    if counts.get("rejected", 0) < 1:
        fail(f"tampered signature not rejected: {counts}")
    print(f"[contract_test] tampered signature rejected (rejected={counts.get('rejected')})")

    # Negative: unenrolled key.
    priv2 = ec.generate_private_key(ec.SECP256R1())
    unenrolled = build_encounter("00000000-0000-0000-0000-000000000000", chw_user_id, priv2,
        green_vitals, {"respiratory_rate_bpm": 16, "supplemental_oxygen": False,
                       "consciousness_acvpu": "ALERT", "systolic_bp_mmhg": 120,
                       "heart_rate_bpm": 72, "body_temp_c": 36.8},
        {"name": "unenrolled", "bp_source": "BLE_GATT_0x1810", "fault": False})
    r = requests.post(f"{BASE}/sync/push",
                      headers={"Authorization": f"Bearer {chw_token}"},
                      json={"encounters": [unenrolled]}, timeout=20)
    if r.status_code not in (200, 201):
        fail(f"unenrolled push: HTTP {r.status_code} {r.text[:300]}")
    counts = ((r.json().get("counts")) or (r.json().get("data", {}) or {}).get("counts") or {})
    if counts.get("rejected", 0) < 1:
        fail(f"unenrolled key not rejected: {counts}")
    print(f"[contract_test] unenrolled key rejected (rejected={counts.get('rejected')})")

    print("CONTRACT TEST PASSED")


if __name__ == "__main__":
    main()
