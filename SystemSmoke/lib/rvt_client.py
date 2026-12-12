import base64, hashlib, json, os, time
from datetime import datetime, timezone
import requests
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import hashes, serialization
from lib.cbor_enc import canonical_cbor

BASE_URL = os.environ.get("SMOKE_BASE_URL", "http://localhost:4001/api/v1")
ROOT_URL = BASE_URL.rsplit("/api/v1", 1)[0]
SMOKE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LEDGER_PATH = os.path.join(SMOKE_DIR, "ledger.jsonl")
LATENCY_PATH = os.path.join(SMOKE_DIR, "latency.csv")

def log_ledger(run_id, test_id, entity, eid, patient="", hcw="", doctor="", tier="", expected="", observed="", status="PASS"):
    rec = {
        "run": run_id, "test": test_id, "entity": entity, "id": str(eid),
        "patient": str(patient), "hcw": str(hcw), "doctor": str(doctor),
        "tier": tier, "t": datetime.now(timezone.utc).isoformat(),
        "expected": str(expected), "observed": str(observed), "status": status
    }
    with open(LEDGER_PATH, "a", encoding="utf-8") as f:
        f.write(json.dumps(rec, ensure_ascii=False) + "\n")

def log_latency(test_id, endpoint, ms, status_code):
    exists = os.path.exists(LATENCY_PATH)
    with open(LATENCY_PATH, "a", encoding="utf-8") as f:
        if not exists: f.write("test,endpoint,ms,status\n")
        f.write(f"{test_id},{endpoint},{ms:.2f},{status_code}\n")

def req(method, path, token=None, json_body=None, params=None, headers=None, timeout=15, test_id="SYS"):
    url = path if path.startswith("http") else (f"{ROOT_URL}{path}" if path.startswith("/.well-known") else f"{BASE_URL}{path}")
    hdrs = dict(headers or {})
    if token: hdrs["Authorization"] = f"Bearer {token}"
    t0 = time.perf_counter()
    r = requests.request(method, url, headers=hdrs, json=json_body, params=params, timeout=timeout)
    log_latency(test_id, f"{method} {path}", (time.perf_counter() - t0) * 1000.0, r.status_code)
    return r

def login(identifier, password, test_id="AUTH"):
    r = req("POST", "/auth/login", json_body={"identifier": identifier, "password": password}, test_id=test_id)
    if r.status_code not in (200, 201):
        raise RuntimeError(f"Login failed for {identifier}: {r.status_code} {r.text[:200]}")
    d = r.json().get("data", {})
    return d.get("accessToken"), d.get("refreshToken"), d.get("user", {})

def der_to_raw(der: bytes) -> bytes:
    assert der[0] == 0x30
    i = 3; rlen = der[i]; i += 1; r_bytes = der[i:i+rlen]; i += rlen + 1
    slen = der[i]; i += 1; s_bytes = der[i:i+slen]
    pad = lambda b: b.lstrip(b"\x00").rjust(32, b"\x00")[-32:]
    return pad(r_bytes) + pad(s_bytes)

def keypair_from_seed(seed_str: str):
    digest = hashlib.sha256(seed_str.encode()).digest()
    priv_int = int.from_bytes(digest, "big") % (0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551 - 1) + 1
    priv = ec.derive_private_key(priv_int, ec.SECP256R1())
    pub_pem = priv.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
    return priv, pub_pem

def score_resp(v): return 3 if v <= 8 else 1 if v <= 11 else 0 if v <= 20 else 2 if v <= 24 else 3
def score_spo2(v): return 3 if v <= 91 else 2 if v <= 93 else 1 if v <= 95 else 0
def score_sbp(v): return 3 if v <= 90 else 2 if v <= 100 else 1 if v <= 110 else 0 if v <= 219 else 3
def score_hr(v): return 3 if v <= 40 else 1 if v <= 50 else 0 if v <= 90 else 1 if v <= 110 else 2 if v <= 130 else 3
def score_temp(c): return 3 if c <= 35.0 else 1 if c <= 36.0 else 0 if c <= 38.0 else 1 if c <= 39.0 else 2

def compute_news2(rr, spo2, o2, sbp, hr, temp, acvpu):
    subs = {
        "resp": score_resp(rr), "spo2": score_spo2(spo2), "o2": 2 if o2 else 0,
        "temp": score_temp(temp), "sbp": score_sbp(sbp), "hr": score_hr(hr),
        "acvpu": 0 if acvpu == "ALERT" else 3,
    }
    total = sum(subs.values())
    tier = "RED" if (total >= 7 or any(v == 3 for v in subs.values())) else ("YELLOW" if total >= 5 else "GREEN")
    return total, tier

def build_signed_encounter(enc_id, patient_id, device_id, facility_id, chw_id, ruleset_id, priv_key,
                           vitals, news2_inputs, recorded_at=None, card_id=None, notes="SystemSmoke"):
    ts = recorded_at or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    total, tier = compute_news2(
        news2_inputs["respiratory_rate_bpm"], vitals["spo2_pct"],
        news2_inputs["supplemental_oxygen"], vitals["systolic_bp_mmhg"],
        vitals["heart_rate_bpm"], vitals["body_temp_c"],
        news2_inputs["consciousness_acvpu"]
    )
    payload = {
        "encounter_id": str(enc_id), "patient_id": str(patient_id), "card_id": card_id,
        "device_id": str(device_id), "facility_id": str(facility_id), "chw_user_id": str(chw_id),
        "ruleset_id": str(ruleset_id), "recorded_at_rtc": ts,
        "vitals": {**vitals, "bp_source": vitals.get("bp_source", "BLE_GATT_0x1810"), "signal_quality_idx": 92, "measured_at": ts},
        "news2_inputs": news2_inputs, "news2_total_score": total, "triage_tier": tier, "notes": notes,
    }
    raw = canonical_cbor(payload)
    digest = hashlib.sha256(raw).hexdigest()
    sig_raw = der_to_raw(priv_key.sign(raw, ec.ECDSA(hashes.SHA256()))).hex()
    return {
        "encounter_id": str(enc_id), "device_id": str(device_id),
        "cbor_payload_b64": base64.b64encode(raw).decode(),
        "payload_sha256_hex": digest, "ecdsa_sig_raw_hex": sig_raw,
        "recorded_at_rtc": ts, "ruleset_id": str(ruleset_id),
        "_expected": {"total": total, "tier": tier, "payload": payload},
    }
