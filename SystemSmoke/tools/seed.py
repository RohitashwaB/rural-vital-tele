#!/usr/bin/env python3
import argparse, json, os, sys, uuid
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from lib.rvt_client import login, req, keypair_from_seed

NS = uuid.UUID("9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d")
BANGLA_NAMES = [
    "রহিমা খাতুন", "আবদুল করিম", "ফাতেমা বেগম", "মোহাম্মদ আলী", "শাহানা আক্তার",
    "নাজমুল হাসান", "সালমা আক্তার", "জাহাঙ্গীর আলম", "তাসলিমা বেগম", "কামরুল ইসলাম"
]
SPECIALTIES = ["General Medicine", "Emergency Triage", "Internal Medicine", "Pediatrics", "Maternal Health"]
BLOOD_GROUPS = ["A_POS", "B_POS", "O_POS", "AB_POS", "A_NEG", "O_NEG"]

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=1234)
    ap.add_argument("--count", type=int, default=100)
    args = ap.parse_args()

    admin_tok, _, _ = login("admin@ruralvital.health", os.environ.get("SEED_ADMIN_PASSWORD", "Admin@12345"), "SEED")
    facs = req("GET", "/facilities", token=admin_tok, test_id="SEED").json().get("data", [])
    vccs = [f for f in facs if "Community" in f.get("name", "")] or facs[:2]
    uhcs = [f for f in facs if "Upazila" in f.get("name", "")] or facs[:2]
    if len(vccs) < 2: vccs = (vccs * 2)[:2]
    if len(uhcs) < 2: uhcs = (uhcs * 2)[:2]

    def provision_one(i):
        tag = f"{args.seed}-{i:03d}"
        hcw_uname = f"smk.hcw.{i:03d}"
        doc_uname = f"smk.doc.{i:03d}"
        hcw_fac = vccs[i % 2].get("facilityId") or vccs[i % 2].get("id")
        doc_fac = uhcs[i % 2].get("facilityId") or uhcs[i % 2].get("id")

        r_h = req("POST", "/users", token=admin_tok, json_body={
            "username": hcw_uname, "email": f"{hcw_uname}@ruralvital.health",
            "phone_e164": f"+88018{args.seed % 100:02d}{i:05d}",
            "password": "Smoke@12345", "role": "CAREGIVER",
            "facility_id": hcw_fac, "full_name": f"SMK CHW {i:03d}"
        }, test_id="SEED")
        hcw_id = (r_h.json().get("data") or {}).get("userId") or (r_h.json().get("data") or {}).get("id")

        r_d = req("POST", "/users", token=admin_tok, json_body={
            "username": doc_uname, "email": f"{doc_uname}@ruralvital.health",
            "phone_e164": f"+88019{args.seed % 100:02d}{i:05d}",
            "password": "Smoke@12345", "role": "DOCTOR",
            "facility_id": doc_fac, "bmdc_reg_no": f"BMDC-SMK-{args.seed}-{i:03d}",
            "full_name": f"Dr. SMK {i:03d} ({SPECIALTIES[i % len(SPECIALTIES)]})"
        }, test_id="SEED")
        doc_id = (r_d.json().get("data") or {}).get("userId") or (r_d.json().get("data") or {}).get("id")

        if not hcw_id or not doc_id:
            for uname_target, is_hcw in ((hcw_uname, True), (doc_uname, False)):
                if (is_hcw and hcw_id) or (not is_hcw and doc_id): continue
                ul = req("GET", f"/users?search={uname_target}&limit=10", token=admin_tok, test_id="SEED").json().get("data", [])
                for u in ul:
                    if u.get("username") == uname_target:
                        uid = u.get("userId") or u.get("id")
                        if is_hcw: hcw_id = uid
                        else: doc_id = uid

        _, pub_pem = keypair_from_seed(f"dev-{tag}")
        serial = f"RVT-SMK-{args.seed}-{i:03d}"
        r_dev = req("POST", "/devices", token=admin_tok, json_body={
            "hardware_serial": serial, "assigned_facility_id": hcw_fac,
            "assigned_chw_id": hcw_id, "public_key_pem": pub_pem,
            "firmware_version": "SIM-SMK-1.0.0"
        }, test_id="SEED")
        dev_id = (r_dev.json().get("data") or {}).get("deviceId") or (r_dev.json().get("data") or {}).get("id")
        if not dev_id:
            dl = req("GET", f"/devices?limit=100&page={(i // 100) + 1}", token=admin_tok, test_id="SEED").json().get("data", [])
            for d in dl:
                if d.get("hardwareSerial") == serial: dev_id = d.get("deviceId") or d.get("id")

        pat_id = str(uuid.uuid5(NS, f"pat-{tag}"))
        card_hex = f"04{args.seed:04X}{i:06X}"[:14]
        yr = 1940 + (i % 80)
        req("POST", "/patients", token=admin_tok, json_body={
            "patient_id": pat_id,
            "full_name": f"{BANGLA_NAMES[i % len(BANGLA_NAMES)]} ({i:03d})",
            "date_of_birth": f"{yr}-05-{(i % 28) + 1:02d}T00:00:00.000Z",
            "sex": "FEMALE" if i % 2 == 0 else "MALE",
            "blood_group": BLOOD_GROUPS[i % len(BLOOD_GROUPS)],
            "phone_e164": f"+88017{args.seed % 100:02d}{i:05d}",
            "village_name": f"Char Village {(i % 10) + 1}",
            "upazila": "Char Rajibpur" if i % 2 == 0 else "Rowmari",
            "sms_consent": True, "phone_ownership": "PERSONAL", "sms_language": "BN",
            "registered_facility_id": hcw_fac,
            "card": {"nfc_uid_hex": card_hex, "qr_serial_code": f"QR-SMK-{args.seed}-{i:03d}"}
        }, test_id="SEED")

        return {
            "idx": i, "hcw_uname": hcw_uname, "hcw_id": hcw_id, "hcw_fac": hcw_fac,
            "doc_uname": doc_uname, "doc_id": doc_id, "doc_fac": doc_fac,
            "device_id": dev_id, "serial": serial, "seed_str": f"dev-{tag}",
            "patient_id": pat_id, "card_hex": card_hex
        }

    with ThreadPoolExecutor(max_workers=10) as ex:
        rows = list(ex.map(provision_one, range(args.count)))

    out_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "seed_manifest.json")
    with open(out_path, "w") as f:
        json.dump({"seed": args.seed, "vccs": vccs, "uhcs": uhcs, "cohort": rows}, f, indent=2)

    valid_hcw = sum(1 for r in rows if r["hcw_id"])
    valid_doc = sum(1 for r in rows if r["doc_id"])
    valid_dev = sum(1 for r in rows if r["device_id"])
    print(f"[seed.py] seed={args.seed} | HCWs={valid_hcw}/{args.count} | Doctors={valid_doc}/{args.count} | Patients={len(rows)}/{args.count} | Devices={valid_dev}/{args.count}")

if __name__ == "__main__":
    main()
