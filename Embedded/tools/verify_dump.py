#!/usr/bin/env python3
"""verify_dump.py -- verify a signed encounter dump from the ESP32 CLI.

Input dump text (from the device `dump` command):

    encounter_id=<uuid>
    cbor=<hex, one line>
    sig=<hex, one line>          (raw 64-byte ECDSA P-256 r||s)

The public key PEM comes from --pem FILE (the device `pubkey` command
output) or from a PEM block embedded in the dump text itself.

Verification: SHA-256 over the raw CBOR bytes, ECDSA P-256 verify with the
raw r||s converted to DER via encode_dss_signature. The decoded CBOR is
printed as JSON (16-byte UUID fields shown as UUID strings).

With --push the key is enrolled first (POST /api/v1/devices, ADMIN; the
server assigns device_id -- see docs/PROVISIONING.md), then the signed
encounter is posted unchanged to POST /api/v1/sync/push (CHW token), the
same flow as tools/contract_test.py. --enroll-only stops after enrollment
and prints the assigned device_id to provision onto the device.

Exit codes: 0 = signature valid (and push accepted, if requested),
1 = signature invalid / malformed dump, 2 = usage/config error,
3 = enroll/push failed or rejected.
"""
import argparse
import base64
import hashlib
import json
import os
import re
import sys
import uuid

import cbor2
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature

UUID_FIELDS = {
    "encounter_id", "patient_id", "card_id", "device_id",
    "facility_id", "chw_user_id", "ruleset_id",
}

PEM_RE = re.compile(
    r"-----BEGIN PUBLIC KEY-----.*?-----END PUBLIC KEY-----", re.DOTALL)


def parse_dump(text):
    fields = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or "=" not in line:
            continue
        key, _, value = line.partition("=")
        fields[key.strip().lower()] = value.strip()
    if "cbor" not in fields:
        raise ValueError("dump has no cbor= line")
    if "sig" not in fields and "signature" not in fields:
        raise ValueError("dump has no sig= line")
    sig_hex = fields.get("sig", fields.get("signature"))
    return {
        "encounter_id": fields.get("encounter_id"),
        "cbor": bytes.fromhex(re.sub(r"\s+", "", fields["cbor"])),
        "sig": bytes.fromhex(re.sub(r"\s+", "", sig_hex)),
    }


def extract_pem(text):
    m = PEM_RE.search(text)
    return m.group(0) + "\n" if m else None


def load_public_key(pem_text):
    pub = serialization.load_pem_public_key(pem_text.encode())
    if not isinstance(pub, ec.EllipticCurvePublicKey):
        raise ValueError("public key is not an EC key")
    if pub.curve.name != "secp256r1":
        raise ValueError(f"public key curve is {pub.curve.name}, want secp256r1")
    return pub


def verify_signature(cbor_bytes, sig_raw, pub):
    """pub.verify over SHA-256(cbor) with raw r||s -> DER conversion."""
    if len(sig_raw) != 64:
        raise ValueError(f"signature must be 64 bytes (r||s), got {len(sig_raw)}")
    r = int.from_bytes(sig_raw[:32], "big")
    s = int.from_bytes(sig_raw[32:], "big")
    der = encode_dss_signature(r, s)
    try:
        pub.verify(der, cbor_bytes, ec.ECDSA(hashes.SHA256()))
        return True
    except InvalidSignature:
        return False


def uuid_str(value):
    if value is None:
        return None
    if isinstance(value, (bytes, bytearray)):
        return str(uuid.UUID(bytes=bytes(value)))
    return str(value)


def jsonable(obj, key=None):
    if isinstance(obj, (bytes, bytearray)):
        if key in UUID_FIELDS and len(obj) == 16:
            return str(uuid.UUID(bytes=bytes(obj)))
        return {"bytes_hex": bytes(obj).hex()}
    if isinstance(obj, dict):
        return {str(k): jsonable(v, str(k)) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [jsonable(v, key) for v in obj]
    return obj


def login(base, identifier, password):
    import requests
    r = requests.post(f"{base}/auth/login",
                      json={"identifier": identifier, "password": password},
                      timeout=15)
    if r.status_code not in (200, 201):
        raise RuntimeError(f"login {identifier}: HTTP {r.status_code} {r.text[:200]}")
    data = r.json().get("data", {})
    token = data.get("accessToken")
    if not token:
        raise RuntimeError(f"login {identifier}: no accessToken in {r.text[:300]}")
    return token


def enroll_device(base, admin_token, hardware_serial, facility_id,
                  chw_user_id, pem_text, firmware_version):
    """POST /api/v1/devices; on 409 look the device up by hardware serial.

    Mirrors tools/contract_test.py. Returns the server-assigned device_id.
    """
    import requests
    body = {
        "hardware_serial": hardware_serial,
        "assigned_facility_id": facility_id,
        "public_key_pem": pem_text,
        "firmware_version": firmware_version,
    }
    if chw_user_id:
        body["assigned_chw_id"] = chw_user_id
    r = requests.post(f"{base}/devices",
                      headers={"Authorization": f"Bearer {admin_token}"},
                      json=body, timeout=15)
    if r.status_code == 409:
        devs = requests.get(
            f"{base}/devices",
            headers={"Authorization": f"Bearer {admin_token}"},
            timeout=15).json().get("data", [])
        match = [d for d in devs if d.get("hardwareSerial") == hardware_serial]
        if not match:
            raise RuntimeError("enroll 409 but device not found by hardware_serial")
        return match[0]["deviceId"]
    if r.status_code not in (200, 201):
        raise RuntimeError(f"device enroll: HTTP {r.status_code} {r.text[:300]}")
    body_json = r.json()
    device_id = (body_json.get("data") or {}).get("deviceId") or body_json.get("deviceId")
    if not device_id:
        raise RuntimeError(f"no deviceId in enroll response: {r.text[:300]}")
    return device_id


def push_encounter(base, chw_token, item):
    import requests
    r = requests.post(f"{base}/sync/push",
                      headers={"Authorization": f"Bearer {chw_token}"},
                      json={"encounters": [item]}, timeout=30)
    if r.status_code not in (200, 201):
        raise RuntimeError(f"sync/push: HTTP {r.status_code} {r.text[:500]}")
    result = r.json()
    counts = result.get("counts") or (result.get("data") or {}).get("counts") or {}
    return result, counts


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("dump", help="dump text file ('-' for stdin)")
    ap.add_argument("--pem", help="file with the device public key PEM "
                                  "(default: PEM block embedded in the dump)")
    ap.add_argument("--push", action="store_true",
                    help="enroll the key if needed, then POST to /sync/push")
    ap.add_argument("--enroll-only", action="store_true",
                    help="enroll the key, print the assigned device_id, exit")
    ap.add_argument("--force-push", action="store_true",
                    help="push even if the enrolled device_id differs from "
                         "the CBOR device_id (backend will likely reject)")
    ap.add_argument("--hardware-serial",
                    help="hardware_serial for enrollment (required with "
                         "--push/--enroll-only; must match the serial "
                         "provisioned on the device)")
    ap.add_argument("--facility", help="assigned_facility_id override "
                                       "(default: CBOR facility_id)")
    ap.add_argument("--chw", help="assigned_chw_id override "
                                  "(default: CBOR chw_user_id)")
    ap.add_argument("--firmware", default="F1-0.0.1",
                    help="firmware_version sent at enrollment")
    ap.add_argument("--base-url",
                    default=os.environ.get("RVT_BASE_URL",
                                           "http://localhost:4000/api/v1"))
    ap.add_argument("--admin-id",
                    default=os.environ.get("RVT_ADMIN_ID",
                                           "admin@ruralvital.health"))
    ap.add_argument("--admin-password",
                    default=os.environ.get("RVT_ADMIN_PASSWORD", "Admin@12345"))
    ap.add_argument("--chw-id",
                    default=os.environ.get("RVT_CHW_ID", "chw@ruralvital.health"))
    ap.add_argument("--chw-password",
                    default=os.environ.get("RVT_CHW_PASSWORD", "Chw@12345"))
    args = ap.parse_args(argv)
    base = args.base_url.rstrip("/")

    if args.dump == "-":
        text = sys.stdin.read()
    else:
        with open(args.dump) as fh:
            text = fh.read()

    try:
        dump = parse_dump(text)
    except (ValueError, KeyError) as exc:
        print(f"error: malformed dump: {exc}")
        return 2

    pem_text = None
    if args.pem:
        with open(args.pem) as fh:
            pem_text = fh.read()
    else:
        pem_text = extract_pem(text)
    if not pem_text:
        print("error: no PEM given (--pem) and none embedded in the dump")
        return 2

    try:
        pub = load_public_key(pem_text)
    except (ValueError, TypeError) as exc:
        print(f"error: bad public key PEM: {exc}")
        return 2

    cbor_bytes = dump["cbor"]
    try:
        valid = verify_signature(cbor_bytes, dump["sig"], pub)
    except ValueError as exc:
        print(f"error: {exc}")
        return 1

    print(f"signature: {'VALID' if valid else 'INVALID'}")
    print("sha256(cbor):", hashlib.sha256(cbor_bytes).hexdigest())

    try:
        payload = cbor2.loads(cbor_bytes)
    except Exception as exc:
        print(f"CBOR decode failed: {exc}")
        return 1
    print("CBOR:")
    print(json.dumps(jsonable(payload), indent=2, sort_keys=True))

    dump_enc_id = dump.get("encounter_id")
    cbor_enc_id = uuid_str(payload.get("encounter_id")) \
        if isinstance(payload, dict) else None
    if dump_enc_id and cbor_enc_id and dump_enc_id != cbor_enc_id:
        print(f"WARNING: dump encounter_id={dump_enc_id} != CBOR "
              f"encounter_id={cbor_enc_id}")

    if not valid:
        return 1
    if not (args.push or args.enroll_only):
        return 0

    if not args.hardware_serial:
        print("error: --hardware-serial is required with --push/--enroll-only")
        return 2
    if not isinstance(payload, dict):
        print("error: CBOR payload is not a map; cannot enroll/push")
        return 2

    facility_id = args.facility or uuid_str(payload.get("facility_id"))
    chw_id = args.chw or uuid_str(payload.get("chw_user_id"))
    if not facility_id:
        print("error: no facility_id in CBOR and no --facility given")
        return 2

    try:
        admin_token = login(base, args.admin_id, args.admin_password)
        device_id = enroll_device(base, admin_token, args.hardware_serial,
                                  facility_id, chw_id, pem_text, args.firmware)
    except Exception as exc:
        print(f"error: enrollment failed: {exc}")
        return 3
    print(f"enrolled device_id={device_id} "
          f"hardware_serial={args.hardware_serial}")

    if args.enroll_only:
        print(f"provision the device with: provision {device_id} "
              f"{args.hardware_serial}")
        return 0

    cbor_device_id = uuid_str(payload.get("device_id"))
    if device_id != cbor_device_id and not args.force_push:
        print(f"error: enrolled device_id {device_id} != CBOR device_id "
              f"{cbor_device_id}; the backend matches encounters by the "
              f"enrolled device_id (see docs/PROVISIONING.md). Provision "
              f"the device first: provision {device_id} "
              f"{args.hardware_serial}  (or pass --force-push)")
        return 3

    raw_uuid_bytes = any(
        isinstance(payload.get(k), (bytes, bytearray))
        for k in UUID_FIELDS if payload.get(k) is not None)
    if raw_uuid_bytes:
        print("note: CBOR carries UUIDs as 16-byte bstr; the posted bytes "
              "are the signed bytes unchanged")

    item = {
        "encounter_id": cbor_enc_id,
        "device_id": cbor_device_id,
        "cbor_payload_b64": base64.b64encode(cbor_bytes).decode(),
        "payload_sha256_hex": hashlib.sha256(cbor_bytes).hexdigest(),
        "ecdsa_sig_raw_hex": dump["sig"].hex(),
        "recorded_at_rtc": payload.get("recorded_at_rtc"),
        "ruleset_id": uuid_str(payload.get("ruleset_id")),
    }
    try:
        chw_token = login(base, args.chw_id, args.chw_password)
        result, counts = push_encounter(base, chw_token, item)
    except Exception as exc:
        print(f"error: push failed: {exc}")
        return 3

    print(f"push: accepted={counts.get('accepted')} "
          f"duplicate={counts.get('duplicate')} rejected={counts.get('rejected')} "
          f"retry={counts.get('retry')}")
    if counts.get("accepted", 0) >= 1:
        return 0
    print("push response:", json.dumps(result)[:800])
    return 3


if __name__ == "__main__":
    sys.exit(main())
