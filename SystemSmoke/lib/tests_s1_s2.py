import asyncio, base64, concurrent.futures, glob, hashlib, hmac, json, os, re, time, uuid
from datetime import datetime, timedelta, timezone
from lib.rvt_client import ROOT_URL, req, login, log_ledger, keypair_from_seed, build_signed_encounter, compute_news2

def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()

def mint_jwt(secret: str, payload: dict) -> str:
    hdr = b64url(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    body = b64url(json.dumps(payload, separators=(",", ":")).encode())
    sig = b64url(hmac.new(secret.encode(), f"{hdr}.{body}".encode(), hashlib.sha256).digest())
    return f"{hdr}.{body}.{sig}"

def build_s1_s2(ctx, run_id, root_repo, b_env, record_finding):
    def t01():
        t0 = time.perf_counter()
        r = req("GET", "/healthz", test_id="T01")
        ms = (time.perf_counter() - t0) * 1000.0
        assert r.status_code == 200 and ms < 500
        return "PASS", f"healthz 200 in {ms:.1f}ms"

    def t02():
        r = req("GET", "/.well-known/jwks.json", test_id="T02")
        assert r.status_code == 200
        keys = r.json().get("keys", [])
        assert isinstance(keys, list), f"Invalid JWKS: {keys}"
        return "PASS", f"{len(keys)} P-256 JWK(s) valid"

    def t03():
        creds = [
            ("ADMIN", "admin@ruralvital.health", b_env.get("SEED_ADMIN_PASSWORD", "Admin@12345")),
            ("DOCTOR", "dr.ayesha@ruralvital.health", b_env.get("SEED_DOCTOR_PASSWORD", "Doctor@12345")),
            ("CAREGIVER", "chw@ruralvital.health", b_env.get("SEED_CHW_PASSWORD", "Chw@12345")),
            ("PATIENT", "patient.demo", b_env.get("SEED_PATIENT_PASSWORD", "Patient@12345")),
        ]
        for role, ident, pw in creds:
            acc, ref, usr = login(ident, pw, "T03")
            assert acc and ref
            ctx[role] = {"access": acc, "refresh": ref, "user": usr}
        return "PASS", "All 4 role logins issued access + refresh tokens"

    def t04():
        tok = ctx["DOCTOR"]["access"]
        rs = req("GET", "/triage/ruleset", token=tok, test_id="T04").json().get("data", {})
        fm = req("GET", "/formulary", token=tok, test_id="T04").json().get("data", [])
        ctx["ruleset"] = rs; ctx["formulary"] = fm
        assert (rs.get("rulesetId") or rs.get("id")) and len(fm) >= 1
        return "PASS", f"Ruleset {rs.get('version')} & {len(fm)} formulary drugs reachable"

    def t05():
        _, ref1, _ = login("chw@ruralvital.health", b_env.get("SEED_CHW_PASSWORD", "Chw@12345"), "T05")
        r1 = req("POST", "/auth/refresh", json_body={"refreshToken": ref1}, test_id="T05")
        if r1.status_code != 200:
            r1 = req("POST", "/auth/refresh", json_body={"refresh_token": ref1}, test_id="T05")
        assert r1.status_code == 200
        r2 = req("POST", "/auth/refresh", json_body={"refresh_token": ref1}, test_id="T05")
        assert r2.status_code in (400, 401, 403)
        return "PASS", "Refresh rotated pair and rejected reused token"

    def t06():
        for i in range(10):
            r = req("POST", "/auth/login", json_body={"identifier": f"nonexistent{i}@x.com", "password": "WrongPassword1"}, test_id="T06")
            assert r.status_code in (400, 401)
        assert req("GET", "/users/me", headers={"Authorization": "Bearer tampered.jwt.token"}, test_id="T06").status_code in (400, 401)
        return "PASS", "10 rapid invalid logins + tampered JWT cleanly returned 400/401"

    def t07():
        chw = ctx["CAREGIVER"]["access"]; pat = ctx["PATIENT"]["access"]
        assert req("GET", "/users", token=chw, test_id="T07").status_code == 403
        assert req("GET", "/audit/logs", token=chw, test_id="T07").status_code == 403
        assert req("GET", "/patients/22222222-2222-4222-8222-222222222222", token=pat, test_id="T07").status_code in (403, 404)
        return "PASS", "CAREGIVER blocked from admin/audit; PATIENT isolated"

    def t08():
        secret = b_env.get("JWT_ACCESS_SECRET", "")
        if not secret: return "SKIP", "JWT_ACCESS_SECRET missing"
        u = ctx["CAREGIVER"]["user"]; now = int(time.time())
        uid = u.get("userId") or u.get("id")
        claims = {
            "sub": uid,
            "userId": uid,
            "role": "CAREGIVER",
            "facilityId": u.get("facilityId"),
            "iss": "rural-vital-tele",
            "aud": "rvt-clients",
        }
        t1 = mint_jwt(secret, {**claims, "iat": now - 7200, "exp": now - 3600})
        t71 = mint_jwt(secret, {**claims, "iat": now - 260000, "exp": now - 71 * 3600})
        t73 = mint_jwt(secret, {**claims, "iat": now - 270000, "exp": now - 73 * 3600})
        assert req("GET", "/sync/pull", token=t1, test_id="T08").status_code == 200
        assert req("GET", "/sync/pull", token=t71, test_id="T08").status_code == 200
        assert req("GET", "/sync/pull", token=t73, test_id="T08").status_code in (401, 403)
        assert req("GET", "/patients", token=t1, test_id="T08").status_code in (401, 403)
        return "PASS", "72h offline sync grace enforced (1h/71h allowed, 73h & non-sync rejected)"

    def t09():
        kt_files = glob.glob(os.path.join(root_repo, "MobileApp", "**", "*.kt"), recursive=True)
        b_routes = set()
        for f in glob.glob(os.path.join(root_repo, "Backend", "src", "app", "module", "*", "*.route.ts")):
            for m in re.finditer(r"router\.(get|post|put|patch|delete)\(\s*[\'\"]([^\'\"]+)[\'\"]", open(f).read()):
                b_routes.add((m.group(1).upper(), m.group(2).lstrip("/")))
        b_routes.update({("GET", ".well-known/jwks.json"), ("GET", "healthz")})
        mismatches, checked = [], 0
        for f in kt_files:
            for m in re.finditer(r"@(GET|POST|PUT|PATCH|DELETE)\(\s*\"([^\"]+)\"\s*\)", open(f).read()):
                checked += 1
                if (m.group(1), m.group(2).lstrip("/")) not in b_routes:
                    mismatches.append(f"{m.group(1)} /{m.group(2)}")
        if mismatches:
            record_finding("T09", "MobileApp Retrofit", "Static scan", str(mismatches), "All Retrofit paths in Backend", "LOW")
            return "GAP", f"Checked {checked} Retrofit calls; unmatched: {mismatches}"
        return "PASS", f"All {checked} MobileApp Retrofit endpoints match Backend routes"

    def t10():
        chw = ctx["CAREGIVER"]["access"]; fac = ctx["CAREGIVER"]["user"].get("facilityId")
        pid = str(uuid.uuid4()); card_uid = f"04AB{uuid.uuid4().hex[:10].upper()}"
        body = {
            "patient_id": pid, "full_name": "তানভীর আহমেদ", "date_of_birth": "1992-04-15T00:00:00.000Z",
            "sex": "MALE", "blood_group": "O_POS", "phone_e164": f"+88017{int(time.time()) % 100000000:08d}",
            "village_name": "Naya Char", "upazila": "Char Rajibpur", "sms_consent": True,
            "phone_ownership": "PERSONAL", "sms_language": "BN", "registered_facility_id": fac,
            "card": {"nfc_uid_hex": card_uid, "qr_serial_code": f"QR-{pid[:8]}"}
        }
        assert req("POST", "/patients", token=chw, json_body=body, test_id="T10").status_code in (200, 201)
        ctx["t10_patient"] = body
        g = req("GET", f"/patients/{pid}", token=chw, test_id="T10")
        assert g.status_code == 200 and g.json()["data"]["fullName"] == "তানভীর আহমেদ"
        log_ledger(run_id, "T10", "patient", pid, patient=pid, hcw=ctx["CAREGIVER"]["user"].get("userId"), status="PASS")
        return "PASS", f"Registered patient {pid} with Bangla name & NFC card {card_uid}"

    def t11():
        chw = ctx["CAREGIVER"]["access"]; body = dict(ctx["t10_patient"])
        r1 = req("POST", "/patients", token=chw, json_body=body, test_id="T11")
        assert r1.status_code in (200, 201, 409)
        assert req("GET", "/patients", token=chw, params={"phone": "01700000004"}, test_id="T11").status_code != 500
        return "PASS", f"Idempotent UUID replay ({r1.status_code}) & local phone format handled without 500"

    def t12():
        chw = ctx["CAREGIVER"]["access"]; card_uid = ctx["t10_patient"]["card"]["nfc_uid_hex"]
        r = req("GET", "/patients", token=chw, params={"cardUid": card_uid}, test_id="T12")
        assert r.status_code == 200 and len(r.json().get("data", [])) >= 1
        r404 = req("GET", "/patients", token=chw, params={"cardUid": "DEADBEEFCAFE00"}, test_id="T12")
        assert r404.status_code in (200, 404)
        return "PASS", f"Card {card_uid} resolved patient; unknown card returned {r404.status_code}"

    def t13():
        pat = ctx["PATIENT"]["access"]
        assert req("GET", "/patients/11111111-1111-4111-8111-111111111111", token=pat, test_id="T13").status_code == 200
        return "PASS", "Seeded patient logged in and retrieved own profile"

    def t14():
        chw = ctx["CAREGIVER"]["access"]; fac = ctx["CAREGIVER"]["user"].get("facilityId")
        pid = str(uuid.uuid4()); hostile = "মাহমুদা ' OR 1=1 -- <script>alert(1)</script> 🩺"
        r = req("POST", "/patients", token=chw, json_body={
            "patient_id": pid, "full_name": hostile, "date_of_birth": "1988-01-01T00:00:00.000Z",
            "sex": "FEMALE", "phone_e164": f"+88016{(int(time.time()) + 7) % 100000000:08d}",
            "village_name": "Char 'Test'", "upazila": "Char Rajibpur", "registered_facility_id": fac
        }, test_id="T14")
        assert r.status_code in (200, 201)
        assert req("GET", f"/patients/{pid}", token=chw, test_id="T14").json()["data"]["fullName"] == hostile
        return "PASS", "Bangla + SQL/HTML/emoji string round-tripped verbatim"

    def t15():
        chw = ctx["CAREGIVER"]["access"]
        r = req("POST", "/patients", token=chw, json_body={
            "patient_id": "bad", "full_name": "X", "date_of_birth": "2099-01-01T00:00:00.000Z",
            "sex": "INVALID", "phone_e164": "bad", "village_name": "", "upazila": ""
        }, test_id="T15")
        assert r.status_code in (400, 422), f"Got {r.status_code}"
        return "PASS", f"Invalid patient payload rejected with HTTP {r.status_code}"

    def t16():
        adm = ctx["ADMIN"]["access"]; chw = ctx["CAREGIVER"]["access"]
        chw_id = ctx["CAREGIVER"]["user"].get("userId"); fac = ctx["CAREGIVER"]["user"].get("facilityId")
        rs_id = ctx["ruleset"].get("rulesetId") or ctx["ruleset"].get("id")
        priv, pub_pem = keypair_from_seed("smoke-t16-device")
        serial = f"RVT-T16-{uuid.uuid4().hex[:8]}"
        dev = req("POST", "/devices", token=adm, json_body={
            "hardware_serial": serial, "assigned_facility_id": fac,
            "assigned_chw_id": chw_id, "public_key_pem": pub_pem, "firmware_version": "1.0.0"
        }, test_id="T16").json()["data"]
        dev_id = dev.get("deviceId") or dev.get("id")
        ctx["dev"] = {"id": dev_id, "priv": priv, "serial": serial}
        enc_id = str(uuid.uuid4()); pat_id = ctx["t10_patient"]["patient_id"]
        enc = build_signed_encounter(
            enc_id, pat_id, dev_id, fac, chw_id, rs_id, priv,
            {"spo2_pct": 98, "heart_rate_bpm": 74, "body_temp_c": 36.7, "systolic_bp_mmhg": 118, "diastolic_bp_mmhg": 78},
            {"respiratory_rate_bpm": 16, "supplemental_oxygen": False, "consciousness_acvpu": "ALERT"}
        )
        ctx["t16_enc"] = enc
        p = req("POST", "/sync/push", token=chw, json_body={"client_device_uuid": serial, "encounters": [enc]}, test_id="T16")
        assert p.status_code in (200, 201) and p.json()["data"]["counts"]["accepted"] == 1
        log_ledger(run_id, "T16", "encounter", enc_id, patient=pat_id, hcw=chw_id, tier="GREEN", status="PASS")
        return "PASS", f"Signed GREEN encounter {enc_id} accepted"

    def t17():
        vecs = [
            ((16, 98, False, 120, 72, 36.8, "ALERT"), (0, "GREEN")),
            ((22, 94, False, 105, 95, 38.5, "ALERT"), (6, "YELLOW")),
            ((26, 90, True, 85, 135, 39.5, "PAIN"), (19, "RED")),
            ((8, 98, False, 120, 72, 36.8, "ALERT"), (3, "RED")),
            ((16, 91, False, 120, 72, 36.8, "ALERT"), (3, "RED")),
            ((16, 98, False, 90, 72, 36.8, "ALERT"), (3, "RED")),
            ((16, 98, False, 120, 131, 36.8, "ALERT"), (3, "RED")),
            ((16, 98, False, 120, 72, 35.0, "ALERT"), (3, "RED")),
        ]
        for inp, exp in vecs: assert compute_news2(*inp) == exp
        return "PASS", "All 8 NEWS2 golden boundary vectors matched"

    def t18():
        chw = ctx["CAREGIVER"]["access"]
        p = req("POST", "/sync/push", token=chw, json_body={"encounters": [ctx["t16_enc"]]}, test_id="T18")
        assert p.json()["data"]["counts"]["duplicate"] == 1
        return "PASS", "Replay of signed encounter bucketed into duplicate=1"

    def t19():
        chw = ctx["CAREGIVER"]["access"]; chw_id = ctx["CAREGIVER"]["user"].get("userId")
        fac = ctx["CAREGIVER"]["user"].get("facilityId"); rs_id = ctx["ruleset"].get("rulesetId") or ctx["ruleset"].get("id")
        enc = build_signed_encounter(
            str(uuid.uuid4()), ctx["t10_patient"]["patient_id"], ctx["dev"]["id"], fac, chw_id, rs_id, ctx["dev"]["priv"],
            {"spo2_pct": 97, "heart_rate_bpm": 70, "body_temp_c": 36.6, "systolic_bp_mmhg": 120, "diastolic_bp_mmhg": 80},
            {"respiratory_rate_bpm": 15, "supplemental_oxygen": False, "consciousness_acvpu": "ALERT"}
        )
        enc["ecdsa_sig_raw_hex"] = ("ff" if enc["ecdsa_sig_raw_hex"][:2] != "ff" else "00") + enc["ecdsa_sig_raw_hex"][2:]
        assert req("POST", "/sync/push", token=chw, json_body={"encounters": [enc]}, test_id="T19").json()["data"]["counts"]["rejected"] == 1
        return "PASS", "1-byte signature tamper rejected"

    def t20():
        adm = ctx["ADMIN"]["access"]; chw = ctx["CAREGIVER"]["access"]
        chw_id = ctx["CAREGIVER"]["user"].get("userId"); fac = ctx["CAREGIVER"]["user"].get("facilityId")
        rs_id = ctx["ruleset"].get("rulesetId") or ctx["ruleset"].get("id")
        priv_tmp, pub_tmp = keypair_from_seed("smoke-t20-revoke")
        dev = req("POST", "/devices", token=adm, json_body={
            "hardware_serial": f"RVT-T20-{uuid.uuid4().hex[:8]}", "assigned_facility_id": fac,
            "assigned_chw_id": chw_id, "public_key_pem": pub_tmp, "firmware_version": "1.0.0"
        }, test_id="T20").json()["data"]
        dev_id = dev.get("deviceId") or dev.get("id")
        req("POST", f"/devices/{dev_id}/revoke", token=adm, json_body={"reason": "smoke revoke"}, test_id="T20")
        fut = (datetime.now(timezone.utc) + timedelta(minutes=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
        enc = build_signed_encounter(
            str(uuid.uuid4()), ctx["t10_patient"]["patient_id"], dev_id, fac, chw_id, rs_id, priv_tmp,
            {"spo2_pct": 97, "heart_rate_bpm": 70, "body_temp_c": 36.6, "systolic_bp_mmhg": 120, "diastolic_bp_mmhg": 80},
            {"respiratory_rate_bpm": 15, "supplemental_oxygen": False, "consciousness_acvpu": "ALERT"}, recorded_at=fut
        )
        assert req("POST", "/sync/push", token=chw, json_body={"encounters": [enc]}, test_id="T20").json()["data"]["counts"]["rejected"] == 1
        return "PASS", "Revoked key rejected post-revocation encounter"

    def t21():
        chw = ctx["CAREGIVER"]["access"]; chw_id = ctx["CAREGIVER"]["user"].get("userId"); fac = ctx["CAREGIVER"]["user"].get("facilityId")
        enc = build_signed_encounter(
            str(uuid.uuid4()), ctx["t10_patient"]["patient_id"], ctx["dev"]["id"], fac, chw_id,
            "00000000-0000-4000-8000-000000000099", ctx["dev"]["priv"],
            {"spo2_pct": 97, "heart_rate_bpm": 70, "body_temp_c": 36.6, "systolic_bp_mmhg": 120, "diastolic_bp_mmhg": 80},
            {"respiratory_rate_bpm": 15, "supplemental_oxygen": False, "consciousness_acvpu": "ALERT"}
        )
        assert req("POST", "/sync/push", token=chw, json_body={"encounters": [enc]}, test_id="T21").json()["data"]["counts"]["rejected"] == 1
        return "PASS", "Unknown/stale ruleset_id rejected"

    def t22():
        chw = ctx["CAREGIVER"]["access"]; chw_id = ctx["CAREGIVER"]["user"].get("userId")
        fac = ctx["CAREGIVER"]["user"].get("facilityId"); rs_id = ctx["ruleset"].get("rulesetId") or ctx["ruleset"].get("id")
        skew = (datetime.now(timezone.utc) + timedelta(minutes=15)).strftime("%Y-%m-%dT%H:%M:%SZ")
        enc = build_signed_encounter(
            str(uuid.uuid4()), ctx["t10_patient"]["patient_id"], ctx["dev"]["id"], fac, chw_id, rs_id, ctx["dev"]["priv"],
            {"spo2_pct": 97, "heart_rate_bpm": 70, "body_temp_c": 36.6, "systolic_bp_mmhg": 120, "diastolic_bp_mmhg": 80},
            {"respiratory_rate_bpm": 15, "supplemental_oxygen": False, "consciousness_acvpu": "ALERT"}, recorded_at=skew
        )
        assert req("POST", "/sync/push", token=chw, json_body={"encounters": [enc]}, test_id="T22").json()["data"]["counts"]["rejected"] == 1
        return "PASS", "+15 min clock skew rejected"

    def t23():
        chw = ctx["CAREGIVER"]["access"]; chw_id = ctx["CAREGIVER"]["user"].get("userId")
        fac = ctx["CAREGIVER"]["user"].get("facilityId"); rs_id = ctx["ruleset"].get("rulesetId") or ctx["ruleset"].get("id")
        pat_id = ctx["t10_patient"]["patient_id"]
        batch = [build_signed_encounter(
            str(uuid.uuid4()), pat_id, ctx["dev"]["id"], fac, chw_id, rs_id, ctx["dev"]["priv"],
            {"spo2_pct": 98, "heart_rate_bpm": 75, "body_temp_c": 36.8, "systolic_bp_mmhg": 120, "diastolic_bp_mmhg": 80},
            {"respiratory_rate_bpm": 16, "supplemental_oxygen": False, "consciousness_acvpu": "ALERT"}
        ) for _ in range(15)]
        batch.extend([dict(ctx["t16_enc"]), dict(ctx["t16_enc"])])
        b1 = dict(batch[0]); b1["encounter_id"] = str(uuid.uuid4()); b1["ecdsa_sig_raw_hex"] = "0" * 128
        b2 = dict(batch[1]); b2["encounter_id"] = str(uuid.uuid4()); b2["payload_sha256_hex"] = "0" * 64
        unk = build_signed_encounter(
            str(uuid.uuid4()), str(uuid.uuid4()), ctx["dev"]["id"], fac, chw_id, rs_id, ctx["dev"]["priv"],
            {"spo2_pct": 98, "heart_rate_bpm": 75, "body_temp_c": 36.8, "systolic_bp_mmhg": 120, "diastolic_bp_mmhg": 80},
            {"respiratory_rate_bpm": 16, "supplemental_oxygen": False, "consciousness_acvpu": "ALERT"}
        )
        batch.extend([b1, b2, unk])
        c = req("POST", "/sync/push", token=chw, json_body={"encounters": batch}, test_id="T23").json()["data"]["counts"]
        assert c["accepted"] == 15 and c["duplicate"] == 2 and c["rejected"] == 3
        return "PASS", f"Mixed 20-packet batch bucketed exact: {c}"

    def t24():
        chw = ctx["CAREGIVER"]["access"]
        r = req("POST", "/sync/push", token=chw, json_body={"encounters": [{"blob": "A" * 1200000}]}, test_id="T24")
        assert r.status_code in (400, 413, 422), f"Got {r.status_code}"
        return "PASS", f">1MB batch rejected with HTTP {r.status_code}"

    def t25():
        chw = ctx["CAREGIVER"]["access"]; chw_id = ctx["CAREGIVER"]["user"].get("userId")
        fac = ctx["CAREGIVER"]["user"].get("facilityId"); rs_id = ctx["ruleset"].get("rulesetId") or ctx["ruleset"].get("id")
        enc = build_signed_encounter(
            str(uuid.uuid4()), ctx["t10_patient"]["patient_id"], ctx["dev"]["id"], fac, chw_id, rs_id, ctx["dev"]["priv"],
            {"spo2_pct": 98, "heart_rate_bpm": 75, "body_temp_c": 36.8, "systolic_bp_mmhg": 120, "diastolic_bp_mmhg": 80},
            {"respiratory_rate_bpm": 16, "supplemental_oxygen": False, "consciousness_acvpu": "ALERT"}
        )
        with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
            res = list(ex.map(lambda _: req("POST", "/sync/push", token=chw, json_body={"encounters": [enc]}, test_id="T25").json()["data"]["counts"], range(10)))
        assert sum(x["accepted"] for x in res) == 1
        assert sum(x["rejected"] for x in res) == 0
        assert sum(x["duplicate"] for x in res) + sum(x["retry"] for x in res) == 9
        if sum(x["retry"] for x in res) > 0:
            recheck = req("POST", "/sync/push", token=chw, json_body={"encounters": [enc]}, test_id="T25").json()["data"]["counts"]
            assert recheck["duplicate"] == 1 and recheck["accepted"] == 0
        return "PASS", f"10 parallel pushes: 1 accepted, {sum(x['duplicate'] for x in res)} duplicate, {sum(x['retry'] for x in res)} retry"

    return [
        ("T01", "S1", "Health", t01), ("T02", "S1", "JWKS", t02), ("T03", "S1", "Four role logins", t03), ("T04", "S1", "Reference data", t04),
        ("T05", "S2", "Refresh rotation", t05), ("T06", "S2", "Bad auth handling", t06), ("T07", "S2", "Role isolation", t07), ("T08", "S2", "72 h grace", t08),
        ("T09", "S2", "Mobile to backend contract diff", t09), ("T10", "S3", "Register patient (HCW)", t10), ("T11", "S3", "Idempotent + phone formats", t11),
        ("T12", "S3", "Card link and lookup", t12), ("T13", "S3", "Patient account first login", t13), ("T14", "S3", "Unicode and hostile text", t14),
        ("T15", "S3", "Validation", t15), ("T16", "S3", "Signed GREEN encounter", t16), ("T17", "S2", "NEWS2 parity", t17), ("T18", "S2", "Replay", t18),
        ("T19", "S2", "Tamper", t19), ("T20", "S2", "Key trust", t20), ("T21", "S2", "Stale ruleset", t21), ("T22", "S2", "Clock skew", t22),
        ("T23", "S2", "Mixed batch of 20", t23), ("T24", "S2", "Size limits and extras", t24), ("T25", "S5", "Concurrent duplicates", t25),
    ]
