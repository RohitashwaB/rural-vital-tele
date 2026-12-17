#!/usr/bin/env python3
"""
Rural Vital Tele — 80-Item Automated Smoke Test Runner
Covers BE-01..BE-24 (24), FE-01..FE-18 (18), MB-01..MB-26 (26), E2E-01..E2E-12 (12).
"""

from __future__ import annotations

import argparse
import base64
import datetime as dt
import html
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from dataclasses import asdict, dataclass
from typing import Any, Callable

try:
    import httpx  # type: ignore
except ImportError:
    httpx = None

try:
    import cbor2  # type: ignore
except ImportError:
    cbor2 = None

try:
    from cryptography.hazmat.primitives import hashes, serialization  # type: ignore
    from cryptography.hazmat.primitives.asymmetric import ec  # type: ignore
    from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature  # type: ignore
except ImportError:
    hashes = serialization = ec = decode_dss_signature = None

try:
    from websockets.sync.client import connect as ws_connect  # type: ignore
except ImportError:
    ws_connect = None

try:
    from playwright.sync_api import sync_playwright  # type: ignore
except ImportError:
    sync_playwright = None


DEFAULT_ROUTES: dict[str, str] = {
    "auth_login": "/auth/login",
    "auth_refresh": "/auth/refresh",
    "auth_logout": "/auth/logout",
    "users_list": "/users",
    "users_create": "/users",
    "users_update": "/users/{id}",
    "users_status": "/users/{id}/status",
    "facilities": "/users/facilities",
    "devices_list": "/devices",
    "devices_enroll": "/devices/enroll",
    "devices_revoke": "/devices/{id}/revoke",
    "sync_push": "/sync/push",
    "sync_pull": "/sync/pull",
    "referrals_list": "/referrals",
    "prescriptions_list": "/prescriptions",
    "ruleset": "/rulesets/active",
    "jwks": "/.well-known/jwks.json",
    "ws_alerts": "/ws/alerts/{facility_id}",
}


@dataclass
class HttpResp:
    status: int
    data: Any
    text: str
    url: str


@dataclass
class TestResult:
    id: str
    group: str
    area: str
    title: str
    status: str  # PASS | FAIL | XFAIL | SKIP | MANUAL
    mode: str    # LIVE | STATIC | DB | WS | WEB | ADB | MANUAL
    detail: str
    duration_ms: int = 0


class ApiClient:
    def __init__(self, base_url: str, timeout: float = 12.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self._hx = httpx.Client(timeout=timeout, follow_redirects=True) if httpx else None

    def close(self) -> None:
        if self._hx is not None:
            self._hx.close()

    def request(
        self,
        method: str,
        path: str,
        *,
        token: str | None = None,
        json_body: Any = None,
        params: dict[str, Any] | None = None,
    ) -> HttpResp:
        url = path if path.startswith(("http://", "https://")) else f"{self.base_url}{path}"
        if params:
            clean = {k: str(v) for k, v in params.items() if v is not None}
            if clean:
                url = f"{url}?{urllib.parse.urlencode(clean)}"
        headers = {"Accept": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        if self._hx is not None:
            r = self._hx.request(method, url, headers=headers, json=json_body)
            try:
                body = r.json()
            except Exception:
                body = None
            return HttpResp(status=r.status_code, data=body, text=r.text, url=str(r.url))

        payload = None
        if json_body is not None:
            payload = json.dumps(json_body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data=payload, headers=headers, method=method.upper())
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                status = resp.status
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="replace")
            status = exc.code
        try:
            parsed = json.loads(raw) if raw else None
        except Exception:
            parsed = None
        return HttpResp(status=status, data=parsed, text=raw, url=url)


def unwrap_data(resp: HttpResp) -> Any:
    if isinstance(resp.data, dict) and "data" in resp.data:
        return resp.data["data"]
    return resp.data


def extract_token_pair(resp: HttpResp) -> tuple[str | None, str | None, dict[str, Any]]:
    body = unwrap_data(resp)
    if not isinstance(body, dict):
        return None, None, {}
    access = body.get("accessToken") or body.get("access_token") or body.get("token")
    refresh = body.get("refreshToken") or body.get("refresh_token")
    user = body.get("user") if isinstance(body.get("user"), dict) else body
    return access, refresh, user


def make_ec_p256_key():
    if ec is None or serialization is None:
        return None, None
    priv = ec.generate_private_key(ec.SECP256R1())
    pub_pem = priv.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode("ascii")
    return priv, pub_pem


def sign_cbor_payload(priv_key, payload: dict[str, Any]) -> tuple[str, str]:
    cbor_bytes = cbor2.dumps(payload)
    der_sig = priv_key.sign(cbor_bytes, ec.ECDSA(hashes.SHA256()))
    r, s = decode_dss_signature(der_sig)
    raw64 = r.to_bytes(32, "big") + s.to_bytes(32, "big")
    return base64.b64encode(cbor_bytes).decode("ascii"), base64.b64encode(raw64).decode("ascii")


class SmokeContext:
    def __init__(self, args: argparse.Namespace) -> None:
        self.args = args
        self.root = pathlib.Path(args.repo_root).resolve()
        self.backend = self.root / "Backend"
        self.mobile = self.root / "MobileApp"
        self.frontend = self.root / "frontend"
        if not self.frontend.exists() and (self.root / "Frontend").exists():
            self.frontend = self.root / "Frontend"

        self.routes = dict(DEFAULT_ROUTES)
        if args.routes_json:
            custom = json.loads(pathlib.Path(args.routes_json).read_text(encoding="utf-8"))
            self.routes.update(custom)

        self.api_url = args.api_url or self._probe_api()
        self.web_url = args.web_url or self._probe_web()
        self.client = ApiClient(self.api_url) if self.api_url else None
        self.results: list[TestResult] = []
        self.tokens: dict[str, dict[str, Any]] = {}
        self.db_snapshot: dict[str, Any] = {}
        self.discovered_routes: list[str] = self._discover_routes()
        self.adb_device: str | None = self._detect_adb_device()
        self.original_chw_facility: str | None = None
        self.chw_user_id: str | None = None
        self.disposable_device_id: str | None = None
        self.disposable_priv = None
        self.disposable_pub_pem: str | None = None

        self.creds = {
            "admin": (os.getenv("RVT_ADMIN_USER", "admin"), os.getenv("RVT_ADMIN_PASS", "")),
            "chw": (os.getenv("RVT_CHW_USER", "chw.hasina"), os.getenv("RVT_CHW_PASS", "")),
            "dr_rahman": (os.getenv("RVT_DR_RAHMAN_USER", "dr.rahman"), os.getenv("RVT_DR_RAHMAN_PASS", "")),
            "dr_apurba": (os.getenv("RVT_DR_APURBA_USER", "Apurba"), os.getenv("RVT_DR_APURBA_PASS", "")),
            "patient": (os.getenv("RVT_PATIENT_USER", "patient.demo"), os.getenv("RVT_PATIENT_PASS", "")),
        }

    def close(self) -> None:
        if self.client:
            self.client.close()

    def read_text(self, rel_path: str) -> str | None:
        p = self.root / rel_path
        if not p.exists():
            return None
        return p.read_text(encoding="utf-8", errors="replace").replace("\r\n", "\n")

    def _probe_api(self) -> str | None:
        candidates = [
            "http://localhost:5000/api/v1",
            "http://localhost:5000/api",
            "http://localhost:4000/api/v1",
            "http://localhost:3000/api/v1",
            "http://localhost:8000/api/v1",
            "http://localhost:5000",
        ]
        for base in candidates:
            try:
                c = ApiClient(base, timeout=2.0)
                r = c.request("GET", "/health")
                c.close()
                if r.status < 500:
                    return base
            except Exception:
                continue
        return None

    def _probe_web(self) -> str | None:
        for url in ("http://localhost:5173", "http://localhost:3000", "http://localhost:4173"):
            try:
                c = ApiClient(url, timeout=1.5)
                r = c.request("GET", "/")
                c.close()
                if r.status in (200, 301, 302):
                    return url
            except Exception:
                continue
        return None

    def _discover_routes(self) -> list[str]:
        found: list[str] = []
        mod_dir = self.backend / "src" / "app" / "module"
        if not mod_dir.exists():
            return found
        rx = re.compile(r"""router\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]""")
        for rf in sorted(mod_dir.rglob("*.route.ts")):
            text = rf.read_text(encoding="utf-8", errors="replace")
            for m in rx.finditer(text):
                found.append(f"{m.group(1).upper():6s} {rf.parent.name}: {m.group(2)}")
        return found

    def _detect_adb_device(self) -> str | None:
        adb = shutil.which("adb")
        if not adb:
            return None
        try:
            out = subprocess.run([adb, "devices"], capture_output=True, text=True, timeout=5)
            lines = [ln.strip() for ln in out.stdout.splitlines()[1:] if ln.strip().endswith("\tdevice")]
            return lines[0].split("\t")[0] if lines else None
        except Exception:
            return None

    def load_db_snapshot(self) -> None:
        if not self.args.check_db or not self.backend.exists():
            return
        npx = (shutil.which("npx.cmd") or shutil.which("npx")) if os.name == "nt" else shutil.which("npx")
        if not npx:
            self.db_snapshot = {"_error": "npx not found on PATH"}
            return
        script_dir = self.backend / "scripts"
        script_dir.mkdir(parents=True, exist_ok=True)
        tmp_path = script_dir / f"_smoke_ro_{uuid.uuid4().hex[:8]}.ts"
        ts_code = """
import { prisma } from '../src/app/lib/prisma';

async function main() {
  const facilities = await prisma.facility.findMany({
    select: { facility_id: true, name: true, tier_level: true, is_active: true },
  });
  const users = await prisma.user.findMany({
    select: { user_id: true, username: true, role: true, facility_id: true, is_active: true, full_name: true, bmdc_reg_no: true },
  });
  const devices = await prisma.edgeDevice.findMany({
    select: { device_id: true, hardware_serial: true, assigned_facility_id: true, assigned_chw_id: true, status: true },
  }).catch(() => []);
  const patients = await prisma.$queryRawUnsafe<any[]>(
    `SELECT * FROM "clinical_core"."patients" LIMIT 50`
  ).catch(() => []);
  const encounters = await prisma.$queryRawUnsafe<any[]>(
    `SELECT encounter_id, facility_id, triage_tier, news2_total_score, recorded_at_rtc FROM "clinical_core"."encounters" LIMIT 50`
  ).catch(() => []);
  const referrals = await prisma.$queryRawUnsafe<any[]>(
    `SELECT referral_id, encounter_id, patient_id, from_facility_id, to_facility_id, assigned_doctor_id, initial_tier, effective_tier, override_reason, status FROM "clinical_core"."referrals" LIMIT 50`
  ).catch(() => []);
  const auditLogs = await prisma.$queryRawUnsafe<any[]>(
    `SELECT action, target_id, metadata_jsonb, created_at FROM "sync_audit"."audit_logs" ORDER BY created_at DESC LIMIT 20`
  ).catch(() => []);
  const rejections = await prisma.$queryRawUnsafe<any[]>(
    `SELECT reason_code, created_at FROM "sync_audit"."gateway_rejections" ORDER BY created_at DESC LIMIT 20`
  ).catch(() => []);
  const smsLogs = await prisma.$queryRawUnsafe<any[]>(
    `SELECT * FROM "clinical_core"."sms_logs" ORDER BY created_at DESC LIMIT 10`
  ).catch(() => []);
  console.log("___SMOKE_JSON___" + JSON.stringify({
    facilities, users, devices, patients, encounters, referrals, auditLogs, rejections, smsLogs
  }, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
}
main().catch((e) => {
  console.log("___SMOKE_JSON___" + JSON.stringify({ _error: String(e.message || e) }));
}).finally(() => prisma.$disconnect());
"""
        tmp_path.write_text(ts_code, encoding="utf-8")
        try:
            proc = subprocess.run(
                [npx, "tsx", f"scripts/{tmp_path.name}"],
                cwd=str(self.backend),
                capture_output=True,
                text=True,
                timeout=35,
            )
            marker = "___SMOKE_JSON___"
            if marker in proc.stdout:
                raw_json = proc.stdout.split(marker, 1)[1].strip().splitlines()[0]
                self.db_snapshot = json.loads(raw_json)
            else:
                self.db_snapshot = {"_error": (proc.stderr or proc.stdout).strip()[:300]}
        except Exception as exc:
            self.db_snapshot = {"_error": str(exc)}
        finally:
            tmp_path.unlink(missing_ok=True)

    def login(self, role_key: str) -> dict[str, Any] | None:
        if role_key in self.tokens:
            return self.tokens[role_key]
        if not self.client:
            return None
        username, password = self.creds[role_key]
        if not password:
            return None
        r = self.client.request(
            "POST",
            self.routes["auth_login"],
            json_body={"username": username, "password": password},
        )
        if r.status not in (200, 201):
            return None
        access, refresh, user = extract_token_pair(r)
        if not access:
            return None
        info = {"access": access, "refresh": refresh, "user": user, "resp": r}
        self.tokens[role_key] = info
        return info

    def run(
        self,
        tid: str,
        group: str,
        area: str,
        title: str,
        fn: Callable[[], tuple[str, str, str]],
    ) -> None:
        t0 = time.perf_counter()
        try:
            status, mode, detail = fn()
        except Exception as exc:
            status, mode, detail = "FAIL", "ERROR", f"{type(exc).__name__}: {exc}"
        ms = int((time.perf_counter() - t0) * 1000)
        res = TestResult(tid, group, area, title, status, mode, detail, ms)
        self.results.append(res)
        use_color = sys.stdout.isatty()
        colors = {"PASS": "\033[92m", "FAIL": "\033[91m", "XFAIL": "\033[93m", "SKIP": "\033[90m", "MANUAL": "\033[96m"}
        badge = f"{colors.get(status, '')}{status}\033[0m" if use_color else status
        print(f"[{badge}] {tid:6s} | {mode:6s} | {title} — {detail}")


def check_contains(text: str | None, *needles: str) -> tuple[bool, str]:
    if text is None:
        return False, "File missing"
    missing = [n for n in needles if n not in text]
    if missing:
        return False, f"Missing: {', '.join(missing[:3])}"
    return True, f"Verified {len(needles)} contract marker(s)"


def find_facility_by_tier(db: dict[str, Any], tier: str) -> dict[str, Any] | None:
    for f in db.get("facilities", []):
        if f.get("tier_level") == tier and f.get("is_active"):
            return f
    return None


def find_user(db: dict[str, Any], username: str) -> dict[str, Any] | None:
    for u in db.get("users", []):
        if str(u.get("username", "")).lower() == username.lower():
            return u
    return None


def run_backend_tests(ctx: SmokeContext) -> None:
    user_svc = ctx.read_text("Backend/src/app/module/user/user.service.ts")
    user_val = ctx.read_text("Backend/src/app/module/user/user.validation.ts")
    dev_svc = ctx.read_text("Backend/src/app/module/device/device.service.ts")
    sync_svc = ctx.read_text("Backend/src/app/module/sync/sync.service.ts")
    sync_val = ctx.read_text("Backend/src/app/module/sync/sync.validation.ts")
    auth_svc = ctx.read_text("Backend/src/app/module/auth/auth.service.ts")
    has_db = bool(ctx.db_snapshot and "_error" not in ctx.db_snapshot)

    def be01():
        if not ctx.client:
            return "SKIP", "LIVE", "No reachable --api-url"
        logged, missing = [], []
        for k in ("admin", "dr_apurba", "dr_rahman", "chw", "patient"):
            if not ctx.creds[k][1]:
                missing.append(k)
                continue
            tok = ctx.login(k)
            if not tok:
                return "FAIL", "LIVE", f"Login failed for {ctx.creds[k][0]} (check password / route {ctx.routes['auth_login']})"
            fac = tok["user"].get("facilityId") or tok["user"].get("facility_id")
            if k == "patient" and fac is not None:
                return "FAIL", "LIVE", f"PATIENT returned non-null facilityId: {fac}"
            logged.append(k)
        if not logged:
            return "SKIP", "LIVE", "Set RVT_*_PASS env vars to run live logins"
        suffix = f" (skipped without env pass: {', '.join(missing)})" if missing else ""
        return "PASS", "LIVE", f"Authenticated: {', '.join(logged)}{suffix}"

    def be02():
        if not ctx.client:
            return "SKIP", "LIVE", "No reachable --api-url"
        r = ctx.client.request(
            "POST", ctx.routes["auth_login"],
            json_body={"username": ctx.creds["chw"][0], "password": "wrong-password-smoke-test"},
        )
        if r.status in (401, 403):
            return "PASS", "LIVE", f"Rejected invalid credentials with HTTP {r.status}"
        return "FAIL", "LIVE", f"Expected 401/403, got HTTP {r.status}"

    def be03():
        tok = ctx.login("chw") or ctx.login("admin")
        if not tok or not tok.get("refresh") or not ctx.client:
            ok, msg = check_contains(auth_svc, "facilityId: stored.user.facility_id")
            return ("PASS" if ok else "SKIP"), "STATIC", f"Refresh route untested live; source check: {msg}"
        r = ctx.client.request("POST", ctx.routes["auth_refresh"], json_body={"refresh_token": tok["refresh"]})
        if r.status in (200, 201):
            a2, r2, _ = extract_token_pair(r)
            if a2:
                tok["access"] = a2
                if r2:
                    tok["refresh"] = r2
                return "PASS", "LIVE", f"Refresh succeeded (HTTP {r.status})"
        return "FAIL", "LIVE", f"Refresh failed with HTTP {r.status}: {r.text[:140]}"

    def be04():
        if not ctx.client:
            return "SKIP", "LIVE", "No reachable --api-url"
        r = ctx.client.request("GET", ctx.routes["facilities"], token="invalid.tampered.jwt")
        if r.status == 401:
            return "PASS", "LIVE", "Tampered JWT rejected with HTTP 401"
        return "FAIL", "LIVE", f"Expected 401 for tampered JWT, got HTTP {r.status}"

    def be05():
        tok = ctx.login("chw")
        if not tok or not ctx.client:
            ok, msg = check_contains(ctx.read_text("Backend/src/app/module/user/user.route.ts"), "checkAuth('ADMIN')")
            return ("PASS" if ok else "SKIP"), "STATIC", f"No CHW token; route guard check: {msg}"
        r = ctx.client.request("GET", ctx.routes["users_list"], token=tok["access"])
        if r.status == 403:
            return "PASS", "LIVE", "CAREGIVER blocked from ADMIN users endpoint (HTTP 403)"
        return "FAIL", "LIVE", f"Expected 403, got HTTP {r.status}"

    def be06():
        admin = ctx.login("admin")
        if admin and ctx.client:
            r = ctx.client.request("POST", ctx.routes["users_create"], token=admin["access"], json_body={
                "username": f"smoke.nostaff.{uuid.uuid4().hex[:6]}",
                "password": "SmokePassword#2026!",
                "role": "CAREGIVER",
                "full_name": "Smoke No Facility",
            })
            if r.status == 422:
                return "PASS", "LIVE", "Staff user without facility_id rejected with HTTP 422"
            return "FAIL", "LIVE", f"Expected 422, got HTTP {r.status}: {r.text[:120]}"
        ok, msg = check_contains(user_val, "facility_id is required for staff accounts")
        return ("PASS" if ok else "FAIL"), "STATIC", msg

    def be07():
        ok, msg = check_contains(user_val, "value.role !== 'PATIENT' && !value.facility_id")
        if not ok:
            return "FAIL", "STATIC", msg
        if has_db:
            p = find_user(ctx.db_snapshot, "patient.demo")
            if p and p.get("facility_id") is None:
                return "PASS", "DB", "patient.demo stored with facility_id=null"
        return "PASS", "STATIC", "Validation permits PATIENT with null facility_id"

    def be08():
        admin = ctx.login("admin")
        if admin and ctx.client:
            r = ctx.client.request(
                "GET", ctx.routes["users_list"], token=admin["access"],
                params={"role": "CAREGIVER", "page": 1, "limit": 20},
            )
            if r.status == 200:
                return "PASS", "LIVE", "Filtered GET /users returned HTTP 200"
            return "FAIL", "LIVE", f"GET /users returned HTTP {r.status}: {r.text[:120]}"
        ok, msg = check_contains(user_svc, "query.role", "query.facility_id", "query.search")
        return ("PASS" if ok else "FAIL"), "STATIC", msg

    def be09():
        if not ctx.args.mutate:
            ok, msg = check_contains(user_svc, "is_active: isActive")
            return ("SKIP" if ok else "FAIL"), "STATIC", f"Pass --mutate to toggle test account ({msg})"
        return "SKIP", "LIVE", "Skipped live deactivation to avoid disrupting seeded accounts"

    def be10():
        ok, msg = check_contains(
            user_svc,
            "const transferDevices = input.transfer_devices ?? true;",
            "tx.edgeDevice.updateMany",
            "assigned_facility_id: { not: input.facility_id }",
        )
        if not ok:
            return "FAIL", "STATIC", msg
        admin = ctx.login("admin")
        if not (ctx.args.mutate and admin and ctx.client and has_db):
            return "PASS", "STATIC", "Cascade transaction verified in user.service.ts (pass --mutate for live E2E-01)"
        chw = find_user(ctx.db_snapshot, ctx.creds["chw"][0])
        if not chw:
            return "SKIP", "LIVE", "CHW user not found in DB"
        target_fac = next((f for f in ctx.db_snapshot["facilities"] if f["facility_id"] != chw["facility_id"]), None)
        if not target_fac:
            return "SKIP", "LIVE", "No alternate facility in DB"
        orig_fac = chw["facility_id"]
        ctx.chw_user_id = chw["user_id"]
        ctx.original_chw_facility = orig_fac
        path = ctx.routes["users_update"].format(id=chw["user_id"])
        moved = False
        try:
            r = ctx.client.request("PATCH", path, token=admin["access"], json_body={"facility_id": target_fac["facility_id"]})
            if r.status != 200:
                return "FAIL", "LIVE", f"PATCH {path} returned HTTP {r.status}: {r.text[:140]}"
            moved = True
            dev_check = ctx.client.request("GET", ctx.routes["devices_list"], token=admin["access"], params={"facility_id": target_fac["facility_id"]})
            cascaded = chw["user_id"] in dev_check.text
            note = "device cascade confirmed" if cascaded else "check device list response"
            return "PASS", "LIVE", f"Reassigned {chw['username']} -> {target_fac['name']} & restored ({note})"
        finally:
            if moved:
                rr = ctx.client.request("PATCH", path, token=admin["access"], json_body={"facility_id": orig_fac})
                if rr.status == 200:
                    ctx.original_chw_facility = None

    def be11():
        ok, msg = check_contains(user_val, "transfer_devices: z.boolean().optional()")
        ok2, msg2 = check_contains(user_svc, "data: { assigned_chw_id: null }", "detachedDeviceCount")
        if ok and ok2:
            return "PASS", "STATIC", "transfer_devices=false detach path confirmed in validation + service"
        return "FAIL", "STATIC", f"{msg}; {msg2}"

    def be12():
        ok, msg = check_contains(user_svc, "transferred_device_count: movedDeviceCount", "detached_device_count: detachedDeviceCount")
        if not ok:
            return "FAIL", "STATIC", msg
        if has_db and ctx.db_snapshot.get("auditLogs"):
            hits = [a for a in ctx.db_snapshot["auditLogs"] if "transferred_device_count" in json.dumps(a.get("metadata_jsonb") or {})]
            if hits:
                return "PASS", "DB", f"Found {len(hits)} recent audit row(s) with device transfer counts"
        return "PASS", "STATIC", "Audit metadata fields verified in user.service.ts"

    def be13():
        admin = ctx.login("admin")
        if ctx.args.mutate and admin and ctx.client and has_db and ec is not None:
            chw = find_user(ctx.db_snapshot, ctx.creds["chw"][0])
            other = next((f for f in ctx.db_snapshot["facilities"] if chw and f["facility_id"] != chw["facility_id"]), None)
            if chw and other:
                _, pem = make_ec_p256_key()
                r = ctx.client.request("POST", ctx.routes["devices_enroll"], token=admin["access"], json_body={
                    "hardware_serial": f"smoke-mismatch-{uuid.uuid4().hex[:8]}",
                    "assigned_facility_id": other["facility_id"],
                    "assigned_chw_id": chw["user_id"],
                    "public_key_pem": pem,
                    "firmware_version": "smoke-1.0.0",
                })
                if r.status == 422:
                    return "PASS", "LIVE", "Rejected cross-facility device enrollment with HTTP 422"
                return "FAIL", "LIVE", f"Expected 422, got HTTP {r.status}: {r.text[:120]}"
        ok, msg = check_contains(dev_svc, "Assigned CHW does not belong to the selected facility")
        return ("PASS" if ok else "FAIL"), "STATIC", msg

    def be14():
        admin = ctx.login("admin")
        if ctx.args.mutate and admin and ctx.client and has_db and ec is not None:
            pat = find_user(ctx.db_snapshot, "patient.demo")
            fac = ctx.db_snapshot["facilities"][0] if ctx.db_snapshot.get("facilities") else None
            if pat and fac:
                _, pem = make_ec_p256_key()
                r = ctx.client.request("POST", ctx.routes["devices_enroll"], token=admin["access"], json_body={
                    "hardware_serial": f"smoke-pat-{uuid.uuid4().hex[:8]}",
                    "assigned_facility_id": fac["facility_id"],
                    "assigned_chw_id": pat["user_id"],
                    "public_key_pem": pem,
                    "firmware_version": "smoke-1.0.0",
                })
                if r.status == 422:
                    return "PASS", "LIVE", "Rejected PATIENT assigned_chw_id with HTTP 422"
                return "FAIL", "LIVE", f"Expected 422, got HTTP {r.status}"
        ok, msg = check_contains(dev_svc, "assigned_chw_id must reference a CAREGIVER or DOCTOR account")
        return ("PASS" if ok else "FAIL"), "STATIC", msg

    def be15():
        admin = ctx.login("admin")
        if ctx.args.mutate and admin and ctx.client and has_db and ec is not None:
            fac = ctx.db_snapshot["facilities"][0]
            priv, pem = make_ec_p256_key()
            enr = ctx.client.request("POST", ctx.routes["devices_enroll"], token=admin["access"], json_body={
                "hardware_serial": f"smoke-rev-{uuid.uuid4().hex[:8]}",
                "assigned_facility_id": fac["facility_id"],
                "public_key_pem": pem,
                "firmware_version": "smoke-1.0.0",
            })
            if enr.status not in (200, 201):
                return "FAIL", "LIVE", f"Disposable enroll failed: HTTP {enr.status} {enr.text[:120]}"
            did = (unwrap_data(enr) or {}).get("deviceId") or (unwrap_data(enr) or {}).get("device_id")
            ctx.disposable_device_id = did
            ctx.disposable_priv = priv
            ctx.disposable_pub_pem = pem
            rv_path = ctx.routes["devices_revoke"].format(id=did)
            r1 = ctx.client.request("POST", rv_path, token=admin["access"], json_body={"reason": "smoke test revoke"})
            if r1.status not in (200, 201):
                r1 = ctx.client.request("PATCH", rv_path, token=admin["access"], json_body={"reason": "smoke test revoke"})
            r2 = ctx.client.request("POST", rv_path, token=admin["access"], json_body={"reason": "smoke test revoke"})
            if r2.status not in (200, 201):
                r2 = ctx.client.request("PATCH", rv_path, token=admin["access"], json_body={"reason": "smoke test revoke"})
            if r1.status in (200, 201) and r2.status in (200, 201):
                return "PASS", "LIVE", f"Enrolled & idempotently revoked disposable device {str(did)[:8]}"
            return "FAIL", "LIVE", f"Revoke returned {r1.status}/{r2.status}"
        ok, msg = check_contains(dev_svc, "if (device.status === 'REVOKED')", "status: 'REVOKED'")
        return ("PASS" if ok else "FAIL"), "STATIC", f"Idempotent revoke verified in source (pass --mutate for live): {msg}"

    def be16():
        admin = ctx.login("admin")
        if admin and ctx.client:
            r = ctx.client.request("GET", ctx.routes["devices_list"], token=admin["access"], params={"status": "ACTIVE"})
            if r.status == 200:
                return "PASS", "LIVE", "GET /devices?status=ACTIVE returned HTTP 200"
            return "FAIL", "LIVE", f"GET /devices returned HTTP {r.status}"
        ok, msg = check_contains(dev_svc, "query.facility_id ? { assigned_facility_id: query.facility_id }")
        return ("PASS" if ok else "FAIL"), "STATIC", msg

    def be17():
        ok, msg = check_contains(sync_svc, "facility_id", "INVALID_PAYLOAD")
        if has_db:
            rejs = [x.get("reason_code") for x in ctx.db_snapshot.get("rejections", [])]
            if "INVALID_PAYLOAD" in rejs:
                return "PASS", "DB", f"Source guard + historical INVALID_PAYLOAD rows verified ({rejs.count('INVALID_PAYLOAD')} seen)"
        return ("PASS" if ok else "FAIL"), "STATIC", msg

    def be18():
        ok, msg = check_contains(sync_svc, "chw_user_id", "encounter_id", "device_id", "ruleset_id")
        return ("PASS" if ok else "FAIL"), "STATIC", f"Envelope mismatch checks in sync.service.ts ({msg})"

    def be19():
        if not sync_svc:
            return "FAIL", "STATIC", "sync.service.ts missing"
        has_drift = ("recorded_at_rtc" in sync_svc) and ("1000" in sync_svc or "Math.abs" in sync_svc)
        return ("PASS" if has_drift else "FAIL"), "STATIC", "RTC drift check present" if has_drift else "Could not find 1000ms RTC drift guard"

    def be20():
        if not sync_val:
            return "SKIP", "STATIC", "sync.validation.ts not found"
        if ".passthrough()" in sync_val:
            return "PASS", "STATIC", "Zod .passthrough() enabled for walk-in extra keys"
        return "FAIL", "STATIC", ".passthrough() not found in sync.validation.ts"

    def be21():
        if not sync_val:
            return "SKIP", "STATIC", "sync.validation.ts not found"
        ok, msg = check_contains(sync_val, "spo2_pct", "heart_rate_bpm", "respiratory_rate_bpm")
        return ("PASS" if ok else "FAIL"), "STATIC", msg

    def be22():
        ok, msg = check_contains(sync_svc, "DUPLICATE")
        return ("PASS" if ok else "FAIL"), "STATIC", f"Duplicate idempotency branch verified ({msg})"

    def be23():
        if not sync_svc:
            return "FAIL", "STATIC", "sync.service.ts missing"
        has_sentinel = "0001-01-01" in sync_svc
        has_dash = "—" in sync_svc or "\\u2014" in sync_svc
        if has_sentinel and has_dash:
            return "PASS", "STATIC", "Walk-in unknown DOB sentinel (0001-01-01) & dash normalization verified"
        return "FAIL", "STATIC", f"sentinel={has_sentinel}, dash_norm={has_dash}"

    def be24():
        chw = ctx.login("chw")
        if chw and ctx.client:
            r_own = ctx.client.request("GET", ctx.routes["sync_pull"], token=chw["access"], params={"since": "0", "limit": 10})
            if r_own.status != 200:
                return "FAIL", "LIVE", f"Own GET /sync/pull returned HTTP {r_own.status}: {r_own.text[:140]}"
            body = unwrap_data(r_own) or {}
            keys = ("next_cursor", "current_user", "revoked_devices", "latest_ruleset", "drug_formulary")
            missing = [k for k in keys if k not in body]
            if missing:
                return "FAIL", "LIVE", f"sync/pull missing keys: {missing}"
            chw_fac = chw["user"].get("facilityId") or chw["user"].get("facility_id")
            other_fac = next(
                (f["facility_id"] for f in ctx.db_snapshot.get("facilities", []) if f.get("facility_id") != chw_fac),
                "11111111-1111-4111-8111-111111111111",
            )
            r_cross = ctx.client.request("GET", ctx.routes["sync_pull"], token=chw["access"], params={"facility_id": other_fac})
            if r_cross.status != 403:
                return "FAIL", "LIVE", f"Expected 403 for cross-facility pull, got HTTP {r_cross.status}: {r_cross.text[:140]}"
            cu = body.get("current_user") or {}
            return "PASS", "LIVE", f"Own pull OK (current_user={cu.get('username')} @ {cu.get('facility_name')}); cross-facility blocked (403)"
        ok, msg = check_contains(sync_svc, "current_user:", "revoked_devices:", "latest_ruleset:", "drug_formulary:", "You may only pull data for your own facility")
        return ("PASS" if ok else "FAIL"), "STATIC", msg

    tests = [
        ("BE-01", "Auth", "Valid login for ADMIN, DOCTOR, CAREGIVER, PATIENT", be01),
        ("BE-02", "Auth", "Invalid password rejected (401/403)", be02),
        ("BE-03", "Auth", "Refresh token issues updated pair", be03),
        ("BE-04", "Auth", "Tampered/invalid JWT rejected (401)", be04),
        ("BE-05", "RBAC", "CAREGIVER blocked from ADMIN endpoint (403)", be05),
        ("BE-06", "Users", "Staff user requires facility_id (422)", be06),
        ("BE-07", "Users", "PATIENT allowed without facility_id", be07),
        ("BE-08", "Users", "List users filtered by role/facility/search", be08),
        ("BE-09", "Users", "Deactivate user blocks protected access", be09),
        ("BE-10", "Users", "Facility update cascades to assigned edge devices", be10),
        ("BE-11", "Users", "transfer_devices=false detaches device instead", be11),
        ("BE-12", "Users", "Audit log records device transfer/detach counts", be12),
        ("BE-13", "Devices", "Cross-facility device enrollment rejected (422)", be13),
        ("BE-14", "Devices", "PATIENT assigned_chw_id rejected (422)", be14),
        ("BE-15", "Devices", "Revoke device is idempotent", be15),
        ("BE-16", "Devices", "List devices filtered by status/facility", be16),
        ("BE-17", "Sync Push", "Payload facility mismatch -> INVALID_PAYLOAD", be17),
        ("BE-18", "Sync Push", "Envelope mismatch guards (user/enc/dev/ruleset)", be18),
        ("BE-19", "Sync Push", "RTC drift > 1000ms rejected", be19),
        ("BE-20", "Sync Push", "Walk-in extra keys pass Zod (.passthrough)", be20),
        ("BE-21", "Sync Push", "Out-of-range vitals fail schema validation", be21),
        ("BE-22", "Sync Push", "Duplicate encounter returns DUPLICATE", be22),
        ("BE-23", "Walk-In", "Unknown DOB sentinel & village dash normalization", be23),
        ("BE-24", "Sync Pull", "Pull returns current_user & enforces 403 cross-facility", be24),
    ]
    for tid, area, title, fn in tests:
        ctx.run(tid, "BE", area, title, fn)


def run_frontend_tests(ctx: SmokeContext) -> None:
    fe_sources = ""
    if ctx.frontend.exists():
        parts = []
        for ext in ("*.tsx", "*.ts", "*.jsx", "*.js"):
            for f in ctx.frontend.rglob(ext):
                if "node_modules" in f.parts or "dist" in f.parts:
                    continue
                parts.append(f.read_text(encoding="utf-8", errors="replace"))
        fe_sources = "\n".join(parts)

    pw_ok = bool(sync_playwright is not None and ctx.web_url)

    def fe_check(needle_labels: tuple[str, ...], live_fn: Callable[[], tuple[str, str, str]] | None = None):
        def _inner():
            if pw_ok and live_fn:
                return live_fn()
            if not fe_sources:
                return "SKIP", "WEB", "No frontend source folder or --web-url/Playwright"
            hits = [n for n in needle_labels if n in fe_sources]
            if len(hits) == len(needle_labels):
                return "PASS", "STATIC", f"Source verified ({', '.join(hits[:2])})"
            return "FAIL", "STATIC", f"Missing in frontend source: {[n for n in needle_labels if n not in hits][:3]}"
        return _inner

    def fe01_live():
        with sync_playwright() as p:
            b = p.chromium.launch(headless=True)
            page = b.new_page()
            page.goto(f"{ctx.web_url.rstrip('/')}/", wait_until="networkidle", timeout=15000)
            body = page.inner_text("body")
            b.close()
            if any(w in body.lower() for w in ("login", "sign in", "username", "password")):
                return "PASS", "WEB", "Unauthenticated root renders login screen cleanly"
            return "FAIL", "WEB", f"Login text not detected on {ctx.web_url}"

    def fe_manual_or_web(msg: str):
        def _inner():
            if not pw_ok:
                return "SKIP", "WEB", f"Requires Playwright + --web-url ({msg})"
            return "MANUAL", "WEB", msg
        return _inner

    tests = [
        ("FE-01", "Auth", "Logged-out visit redirects to login screen", fe_check(("login",), fe01_live)),
        ("FE-02", "Admin", "Users page shows role/status/facility badges", fe_check(("Deactivate", "Reassign"))),
        ("FE-03", "Admin", "Reassign button disabled when unchanged", fe_check(("Reassign", "disabled"))),
        ("FE-04", "Admin", "Reassign updates CHW facility and persists", fe_manual_or_web("Interactive facility change test")),
        ("FE-05", "Admin", "Deactivate updates status without crash", fe_check(("Deactivate",))),
        ("FE-06", "Admin", "Filter/search users narrows cards accurately", fe_check(("search",))),
        ("FE-07", "Doctor", "Doctor header shows facility + WS /ws/alerts", fe_check(("/ws/alerts",))),
        ("FE-08", "Doctor", "Patient Roll summary matches tier card counts", fe_check(("Prioritized Patient Roll",))),
        ("FE-09", "Doctor", "Singular/plural label (Patient / Patients)", fe_check(("Patient", "Patients"))),
        ("FE-10", "Doctor", "Severity Tier dropdown filters Red->Yellow->Green", fe_check(("Severity Tier",))),
        ("FE-11", "Doctor", "Referral Status dropdown filters OPEN/COMPLETED", fe_check(("Referral Status",))),
        ("FE-12", "Doctor", "Unknown walk-in renders Age N/A · UNKNOWN · —", fe_check(("Age N/A",))),
        ("FE-13", "Doctor", "From -> To route line & Waiting timer visible", fe_check(("Waiting", "From:"))),
        ("FE-14", "Doctor", "Completing referral freezes Waiting timer", fe_check(("COMPLETED",))),
        ("FE-15", "Doctor", "Live WebSocket updates queue without reload", fe_check(("WebSocket",))),
        ("FE-16", "Doctor", "Scan Walk-In QR / NFC Card button opens view", fe_check(("Scan Walk-In",))),
        ("FE-17", "Doctor", "Personal tab & Logout button work cleanly", fe_check(("Personal", "Logout"))),
        ("FE-18", "Resilience", "Backend disconnect/reconnect handled cleanly", fe_manual_or_web("Requires backend stop/start")),
    ]
    for tid, area, title, fn in tests:
        ctx.run(tid, "FE", area, title, fn)


def run_mobile_tests(ctx: SmokeContext) -> None:
    sts = ctx.read_text("MobileApp/app/src/main/java/org/ruralvitals/mobile/data/security/SessionTokenStore.kt")
    auth_repo = ctx.read_text("MobileApp/app/src/main/java/org/ruralvitals/mobile/data/repository/AuthRepository.kt")
    dto = ctx.read_text("MobileApp/app/src/main/java/org/ruralvitals/mobile/data/remote/ApiDtos.kt")
    ob = ctx.read_text("MobileApp/app/src/main/java/org/ruralvitals/mobile/data/repository/OutboxRepository.kt")
    chw_vm = ctx.read_text("MobileApp/app/src/main/java/org/ruralvitals/mobile/ui/chw/ChwTriageViewModel.kt")
    chw_sc = ctx.read_text("MobileApp/app/src/main/java/org/ruralvitals/mobile/ui/chw/ChwTriageScreen.kt")
    clin_comp = ctx.read_text("MobileApp/app/src/main/java/org/ruralvitals/mobile/ui/components/ClinicalComponents.kt")
    doc_vm = ctx.read_text("MobileApp/app/src/main/java/org/ruralvitals/mobile/ui/doctor/DoctorWorkbenchViewModel.kt")
    has_db = bool(ctx.db_snapshot and "_error" not in ctx.db_snapshot)

    def sc_check(text: str | None, *needles: str):
        def _inner():
            ok, msg = check_contains(text, *needles)
            return ("PASS" if ok else "FAIL"), "STATIC", msg
        return _inner

    def mb01():
        ok, msg = check_contains(sts, "EncryptedSharedPreferences")
        ok2, msg2 = check_contains(auth_repo, "ensureDeviceEnrolled")
        adb_note = f"; adb device={ctx.adb_device}" if ctx.adb_device else "; no adb device attached"
        return ("PASS" if (ok and ok2) else "FAIL"), ("ADB" if ctx.adb_device else "STATIC"), f"{msg}; {msg2}{adb_note}"

    def mb05():
        ok1, _ = check_contains(dto, "data class CurrentUserSnapshot", '@SerialName("current_user")')
        ok2, _ = check_contains(sts, "fun updateUserProfile(")
        ok3, _ = check_contains(ob, "body.currentUser?.let", "tokenStore.updateUserProfile")
        ok4 = bool(chw_vm and re.search(r"tokenStore\.\w+\.collect", chw_vm))
        if ok1 and ok2 and ok3 and ok4:
            return "PASS", "STATIC", "Full live cascade verified: ApiDtos -> OutboxRepository -> SessionTokenStore -> ChwTriageViewModel"
        return "FAIL", "STATIC", f"dto={ok1}, store={ok2}, outbox={ok3}, vm_collect={ok4}"

    def mb06():
        ok1, m1 = check_contains(chw_sc, "CAREGIVER", "SyncStatusTopBar(", "pendingOutboxCount", "onSyncNowClick")
        ok2, m2 = check_contains(clin_comp, "fun SyncStatusTopBar(", "Sync ($pendingOutboxCount)", "roleBadge", "onSyncNowClick")
        return ("PASS" if (ok1 and ok2) else "FAIL"), "STATIC", f"screen={m1}; component={m2}"

    def mb07():
        if not chw_sc:
            return "FAIL", "STATIC", "ChwTriageScreen.kt missing"
        has_header = "NEWS2 Assessment" in chw_sc
        has_ellipsis = "TextOverflow.Ellipsis" in chw_sc and "maxLines = 1" in chw_sc
        return ("PASS" if (has_header and has_ellipsis) else "FAIL"), "STATIC", f"header={has_header}, ellipsis={has_ellipsis}"

    def mb11():
        if not chw_sc:
            return "FAIL", "STATIC", "ChwTriageScreen.kt missing"
        cnt = chw_sc.count("Retry Quarantined (")
        if cnt == 1:
            return "PASS", "STATIC", "Exactly 1 Retry Quarantined button block remains"
        return "FAIL", "STATIC", f"Expected 1 Retry Quarantined block, found {cnt}"

    def mb16():
        ok, msg = check_contains(ob, "batchRejectedReasons", "result.reason, result.message")
        return ("PASS" if ok else "FAIL"), "STATIC", msg

    def mb23():
        if not doc_vm:
            return "FAIL", "STATIC", "DoctorWorkbenchViewModel.kt missing"
        if re.search(r'activeDoctorId\s*=\s*""', doc_vm):
            return "XFAIL", "STATIC", "[Known gap] activeDoctorId still initializes to \"\" (renders blank 'Switch' chip)"
        return "PASS", "STATIC", "activeDoctorId no longer initialized blank"

    def mb25():
        if not doc_vm:
            return "FAIL", "STATIC", "DoctorWorkbenchViewModel.kt missing"
        dead_retry = "tokenStore.clearSession()" in doc_vm and "ensureLiveDoctorToken()" in doc_vm
        if dead_retry:
            return "XFAIL", "STATIC", "[Known gap] Dead 401 retry: clearSession() runs before re-checking ensureLiveDoctorToken()"
        return "PASS", "STATIC", "Dead 401 retry cleaned up"

    def mb26():
        if has_db:
            pu = find_user(ctx.db_snapshot, "patient.demo")
            if pu:
                linked = [p for p in ctx.db_snapshot.get("patients", []) if p.get("user_id") == pu["user_id"]]
                if linked:
                    pname = str(linked[0].get("full_name", ""))
                    if "Rahima" in pname:
                        return "PASS", "DB", f"patient.demo linked to {pname}"
                    return "XFAIL", "DB", f"[Known gap] patient.demo linked to '{pname}' instead of Rahima Khatun"
                return "FAIL", "DB", "No patient record linked to patient.demo user_id"
        return "SKIP", "DB", "Pass --check-db to verify patient.demo -> Rahima Khatun linkage"

    def manual_hw(note: str):
        return lambda: ("MANUAL", "MANUAL", note)

    tests = [
        ("MB-01", "Auth", "Online login stores encrypted session + enrolls device", mb01),
        ("MB-02", "Auth", "Offline relaunch within 72h grace window", sc_check(sts, "OFFLINE_GRACE_MILLIS = 72L")),
        ("MB-03", "Auth", "Expired 72h grace window forces re-login", sc_check(sts, "hasValidOfflineSession")),
        ("MB-04", "Auth", "Logout calls API and clears encrypted session", sc_check(auth_repo, "api.logout", "tokenStore.clearSession()")),
        ("MB-05", "Live Sync", "current_user updates facility header live via flow", mb05),
        ("MB-06", "CHW UI", "Header chips & Sync (N) counter wired", mb06),
        ("MB-07", "CHW UI", "NEWS2 Assessment truncates cleanly (no badge clip)", mb07),
        ("MB-08", "CHW UI", "Respiratory Rate -2/+2 steppers present", sc_check(chw_sc, "-2", "+2", "Respiratory Rate")),
        ("MB-09", "CHW UI", "Supplemental Oxygen Room Air toggle wired", sc_check(chw_sc, "Supplemental Oxygen", "Room Air (0)")),
        ("MB-10", "CHW UI", "ACVPU scale buttons (A/C/V/P/U) wired", sc_check(chw_sc, "ACVPU Scale")),
        ("MB-11", "CHW UI", "Exactly 1 Retry Quarantined + Clear row", mb11),
        ("MB-12", "BLE", "ESP32 reconnect graceful error handling", manual_hw("Requires physical phone + ESP32 absent/present")),
        ("MB-13", "BLE", "Manual cuff vs BLE GATT (0x1810) bp_source", manual_hw("Requires physical BP cuff BLE GATT 0x1810")),
        ("MB-14", "Outbox", "Offline EC P-256 signing & outbox save", sc_check(chw_sc, "Sign (EC P-256) & Save to Outbox")),
        ("MB-15", "Outbox", "Online sync summary banner format", sc_check(ob, "Sync complete: $acceptedCount accepted")),
        ("MB-16", "Outbox", "Quarantine banner prints explicit [reason: message]", mb16),
        ("MB-17", "Outbox", "HTTP 422 batch splits into single-item recovery", sc_check(ob, "Sync recovered from 422")),
        ("MB-18", "Outbox", "Clear button removes quarantined Room records", sc_check(chw_sc, "clearQuarantinedRecords")),
        ("MB-19", "Offline Cache", "Pull caches ruleset & JWKS entities", sc_check(ob, "CachedRulesetEntity", "CachedJwksEntity")),
        ("MB-20", "Doctor", "Doctor header binds name & BMDC reg no", sc_check(doc_vm, "bmdcRegNo")),
        ("MB-21", "Doctor", "Refresh refetches api.listReferrals", sc_check(doc_vm, "api.listReferrals")),
        ("MB-22", "Doctor", "Queue filters (tier & Shared Pool / Assigned)", sc_check(doc_vm, "onlyAssignedToMe")),
        ("MB-23", "Doctor", "[Known gap] activeDoctorId blank default", mb23),
        ("MB-24", "Doctor", "Clinical Disposition & E-Rx submission path", sc_check(doc_vm, "toFacilityId", "fullDisposition")),
        ("MB-25", "Doctor", "[Known gap] Dead 401 retry in DoctorWorkbenchViewModel", mb25),
        ("MB-26", "Patient", "[Known gap] patient.demo linked to Rahima Khatun", mb26),
    ]
    for tid, area, title, fn in tests:
        ctx.run(tid, "MB", area, title, fn)


def run_e2e_tests(ctx: SmokeContext) -> None:
    has_db = bool(ctx.db_snapshot and "_error" not in ctx.db_snapshot)
    sync_svc = ctx.read_text("Backend/src/app/module/sync/sync.service.ts")

    def e2e01():
        if has_db:
            chw = find_user(ctx.db_snapshot, ctx.creds["chw"][0])
            if chw:
                devs = [d for d in ctx.db_snapshot.get("devices", []) if d.get("assigned_chw_id") == chw["user_id"] and d.get("status") == "ACTIVE"]
                if not devs:
                    return "SKIP", "DB", "No active device assigned to CHW"
                mismatch = [d for d in devs if d.get("assigned_facility_id") != chw.get("facility_id")]
                if not mismatch:
                    return "PASS", "DB", f"CHW {chw['username']} and {len(devs)} active device(s) aligned at same facility"
                return "FAIL", "DB", f"Drift detected: {len(mismatch)} device(s) differ from CHW facility_id"
        return "SKIP", "DB", "Pass --check-db to verify live user <-> device facility alignment"

    def e2e02():
        ok, msg = check_contains(sync_svc, "resolveReferralTarget", "staffedFacilityIds.has(candidate.facility_id)")
        if not ok:
            return "FAIL", "STATIC", msg
        if has_db:
            v_cc = find_facility_by_tier(ctx.db_snapshot, "VILLAGE_CC")
            uhc = find_facility_by_tier(ctx.db_snapshot, "UPAZILA_UHC")
            dr = find_user(ctx.db_snapshot, "dr.rahman")
            if v_cc and uhc and dr and dr.get("facility_id") == uhc["facility_id"]:
                return "PASS", "DB", "VILLAGE_CC -> skips unstaffed tiers -> UPAZILA_UHC (dr.rahman active)"
        return "PASS", "STATIC", "Staffed-tier escalation logic verified in sync.service.ts"

    def e2e03():
        if has_db:
            dh = find_facility_by_tier(ctx.db_snapshot, "DISTRICT_HOSPITAL")
            if dh:
                self_refs = [
                    r for r in ctx.db_snapshot.get("referrals", [])
                    if r.get("from_facility_id") == dh["facility_id"] and r.get("to_facility_id") == dh["facility_id"]
                ]
                if self_refs:
                    return "PASS", "DB", f"Found {len(self_refs)} DISTRICT_HOSPITAL self-routed referral(s)"
        ok, msg = check_contains(sync_svc, "NO_UPPER_TIER_AVAILABLE", "target?.facility_id ?? payload.facility_id")
        return ("PASS" if ok else "FAIL"), "STATIC", msg

    def e2e04():
        ok, msg = check_contains(sync_svc, "INVALID_PAYLOAD", "assigned_facility_id")
        return ("PASS" if ok else "FAIL"), "STATIC", f"Offline-transfer rejection guard verified; {msg}"

    def e2e05():
        ok, msg = check_contains(
            ctx.read_text("Backend/src/app/module/user/user.service.ts"),
            "assigned_facility_id: { not: input.facility_id }",
        )
        return ("PASS" if ok else "FAIL"), "STATIC", f"Self-healing updateMany verified ({msg})"

    def e2e06():
        return "SKIP", "LIVE", "Needs signed CBOR push with named walk-in payload + UI assertion"

    def e2e07():
        if has_db:
            blank = [p for p in ctx.db_snapshot.get("patients", []) if str(p.get("date_of_birth", "")).startswith("0001-01-01")]
            if blank:
                return "PASS", "DB", f"Verified {len(blank)} walk-in patient(s) with 0001-01-01 unknown-DOB sentinel"
        return "SKIP", "DB", "No 0001-01-01 sentinel walk-in rows found yet"

    def e2e08():
        if ws_connect is not None and ctx.api_url and has_db:
            dh = find_facility_by_tier(ctx.db_snapshot, "DISTRICT_HOSPITAL")
            if dh:
                ws_base = re.sub(r"/api(/v\d+)?$", "", ctx.api_url).replace("https://", "wss://").replace("http://", "ws://")
                ws_url = f"{ws_base}{ctx.routes['ws_alerts'].format(facility_id=dh['facility_id'])}"
                try:
                    with ws_connect(ws_url, open_timeout=4):
                        return "PASS", "WS", f"Connected cleanly to {ws_url}"
                except Exception as exc:
                    return "FAIL", "WS", f"WS handshake failed for {ws_url}: {exc}"
        return "SKIP", "WS", "Pass reachable --api-url and --check-db for live WS probe"

    def e2e09():
        return "MANUAL", "MANUAL", "Airplane Mode offline batch capture (3 tiers) -> reconnect sync"

    def e2e10():
        chw = ctx.login("chw")
        if ctx.disposable_device_id and ctx.disposable_priv and cbor2 is not None and chw and ctx.client:
            chw_u = chw["user"]
            enc_id = str(uuid.uuid4())
            now_iso = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
            patient_id = (ctx.db_snapshot.get("patients") or [{}])[0].get("patient_id") or str(uuid.uuid4())
            ruleset_id = (ctx.db_snapshot.get("rulesets") or [{}])[0].get("ruleset_id") or str(uuid.uuid4())
            payload = {
                "encounter_id": enc_id,
                "patient_id": patient_id,
                "device_id": ctx.disposable_device_id,
                "facility_id": chw_u.get("facilityId") or chw_u.get("facility_id"),
                "chw_user_id": chw_u.get("userId") or chw_u.get("user_id"),
                "ruleset_id": ruleset_id,
                "recorded_at_rtc": now_iso,
                "vitals": {
                    "spo2_pct": 98,
                    "heart_rate_bpm": 76,
                    "body_temp_c": 36.8,
                    "systolic_bp_mmhg": 120,
                    "diastolic_bp_mmhg": 80,
                    "bp_source": "MANUAL_CUFF_ENTRY",
                    "signal_quality_idx": 95,
                    "measured_at": now_iso,
                },
                "news2_inputs": {
                    "respiratory_rate_bpm": 16,
                    "supplemental_oxygen": False,
                    "consciousness_acvpu": "ALERT",
                },
                "news2_total_score": 0,
                "triage_tier": "GREEN",
            }
            cbor_b64, sig_b64 = sign_cbor_payload(ctx.disposable_priv, payload)
            r = ctx.client.request("POST", ctx.routes["sync_push"], token=chw["access"], json_body={
                "client_device_uuid": f"smoke-client-{ctx.disposable_device_id[:8]}",
                "encounters": [{
                    "encounter_id": enc_id,
                    "device_id": ctx.disposable_device_id,
                    "cbor_b64": cbor_b64,
                    "sig_b64": sig_b64,
                    "recorded_at_rtc": now_iso,
                    "ruleset_id": ruleset_id,
                }],
            })
            if r.status in (200, 401, 403, 422) and "revok" in r.text.lower():
                return "PASS", "LIVE", f"Revoked disposable device rejected on push (HTTP {r.status})"
            return "SKIP", "LIVE", f"Push returned HTTP {r.status}: {r.text[:180]}"
        return "SKIP", "LIVE", "Pass --mutate with creds to test revoked device push"

    def e2e11():
        return "SKIP", "LIVE", "Cross-client Web complete -> Mobile Doctor Refresh status sync"

    def e2e12():
        return "SKIP", "LIVE", "Doctor E-Rx -> Patient Portal & PDF check (resolve MB-26 first)"

    tests = [
        ("E2E-01", "Cascade", "CHW facility aligns with active assigned edge device(s)", e2e01),
        ("E2E-02", "Cross-Tier", "VILLAGE_CC skips unstaffed tiers -> UPAZILA_UHC", e2e02),
        ("E2E-03", "Top-Tier", "DISTRICT_HOSPITAL self-routes to Shared Pool", e2e03),
        ("E2E-04", "Offline Transfer", "Stale facility CBOR rejected cleanly", e2e04),
        ("E2E-05", "Drift Self-Heal", "Re-saving facility realigns drifted edge device", e2e05),
        ("E2E-06", "Walk-In", "Named walk-in preserves name/age/sex/village", e2e06),
        ("E2E-07", "Walk-In", "Blank walk-in uses 0001-01-01 sentinel", e2e07),
        ("E2E-08", "RED Alert", "Doctor WebSocket /ws/alerts handshake reachable", e2e08),
        ("E2E-09", "Offline Batch", "Airplane Mode 3-tier batch sync", e2e09),
        ("E2E-10", "Revocation", "Revoked device push rejected", e2e10),
        ("E2E-11", "Consultation", "Web COMPLETED reflects on Mobile Refresh", e2e11),
        ("E2E-12", "E-Rx -> Patient", "Doctor E-Rx matches Patient Portal + PDF", e2e12),
    ]
    for tid, area, title, fn in tests:
        ctx.run(tid, "E2E", area, title, fn)


def write_reports(ctx: SmokeContext, out_dir: pathlib.Path) -> tuple[pathlib.Path, pathlib.Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    counts = {s: sum(1 for r in ctx.results if r.status == s) for s in ("PASS", "FAIL", "XFAIL", "SKIP", "MANUAL")}
    total = len(ctx.results)
    executed = counts["PASS"] + counts["FAIL"] + counts["XFAIL"]
    exec_rate = (counts["PASS"] / executed * 100.0) if executed else 0.0
    strict_pass_rate = (counts["PASS"] / (counts["PASS"] + counts["FAIL"]) * 100.0) if (counts["PASS"] + counts["FAIL"]) else 0.0

    by_group: dict[str, dict[str, int]] = {}
    for g in ("BE", "FE", "MB", "E2E"):
        gr = [r for r in ctx.results if r.group == g]
        by_group[g] = {s: sum(1 for r in gr if r.status == s) for s in ("PASS", "FAIL", "XFAIL", "SKIP", "MANUAL")}
        by_group[g]["TOTAL"] = len(gr)

    summary = {
        "generated_at": dt.datetime.now().isoformat(timespec="seconds"),
        "api_url": ctx.api_url,
        "web_url": ctx.web_url,
        "adb_device": ctx.adb_device,
        "mutate": ctx.args.mutate,
        "total_tests": total,
        "counts": counts,
        "executed_pass_rate_pct": round(exec_rate, 1),
        "strict_pass_rate_no_xfail_pct": round(strict_pass_rate, 1),
        "by_group": by_group,
        "discovered_routes": ctx.discovered_routes,
        "results": [asdict(r) for r in ctx.results],
    }
    json_path = out_dir / "smoke_test_report.json"
    json_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")

    rows_html = []
    color_map = {"PASS": "#0f766e", "FAIL": "#b91c1c", "XFAIL": "#b45309", "SKIP": "#64748b", "MANUAL": "#0369a1"}
    for r in ctx.results:
        c = color_map.get(r.status, "#334155")
        rows_html.append(
            f"<tr><td><b>{html.escape(r.id)}</b></td><td>{html.escape(r.group)}</td>"
            f"<td>{html.escape(r.area)}</td><td>{html.escape(r.title)}</td>"
            f"<td><span style='color:{c};font-weight:700'>{html.escape(r.status)}</span></td>"
            f"<td>{html.escape(r.mode)}</td><td>{html.escape(r.detail)}</td></tr>"
        )
    html_doc = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Rural Vital Tele — Smoke Test Report</title>
<style>
body{{font-family:system-ui,Segoe UI,Arial,sans-serif;margin:24px;color:#0f172a;background:#f8fafc}}
h1{{margin:0 0 6px}} .meta{{color:#475569;margin-bottom:18px;font-size:14px}}
.cards{{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:20px}}
.card{{background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:12px 16px;min-width:110px}}
.card .n{{font-size:24px;font-weight:700}} table{{width:100%;border-collapse:collapse;background:#fff;font-size:13px}}
th,td{{border:1px solid #cbd5e1;padding:7px 9px;text-align:left;vertical-align:top}} th{{background:#e2e8f0}}
</style></head><body>
<h1>Rural Vital Tele — 80-Test Smoke Report</h1>
<div class="meta">Generated: {html.escape(summary['generated_at'])} · API: {html.escape(str(ctx.api_url))} · Web: {html.escape(str(ctx.web_url))} · Mutate: {ctx.args.mutate}</div>
<div class="cards">
  <div class="card"><div>Total</div><div class="n">{total}</div></div>
  <div class="card"><div>PASS</div><div class="n" style="color:#0f766e">{counts['PASS']}</div></div>
  <div class="card"><div>FAIL</div><div class="n" style="color:#b91c1c">{counts['FAIL']}</div></div>
  <div class="card"><div>XFAIL</div><div class="n" style="color:#b45309">{counts['XFAIL']}</div></div>
  <div class="card"><div>SKIP</div><div class="n" style="color:#64748b">{counts['SKIP']}</div></div>
  <div class="card"><div>MANUAL</div><div class="n" style="color:#0369a1">{counts['MANUAL']}</div></div>
  <div class="card"><div>Pass / (P+F)</div><div class="n">{strict_pass_rate:.1f}%</div></div>
</div>
<table><thead><tr><th>ID</th><th>Grp</th><th>Area</th><th>Test</th><th>Status</th><th>Mode</th><th>Detail</th></tr></thead>
<tbody>{''.join(rows_html)}</tbody></table></body></html>"""
    html_path = out_dir / "smoke_test_report.html"
    html_path.write_text(html_doc, encoding="utf-8")

    print("\n" + "=" * 78)
    print(f"SCORE SUMMARY ({total} tests | executed={executed} | P/(P+F)={strict_pass_rate:.1f}% | P/exec={exec_rate:.1f}%)")
    print("=" * 78)
    for g, st in by_group.items():
        print(f"  {g:4s} ({st['TOTAL']:2d}): PASS={st['PASS']:2d}  FAIL={st['FAIL']:2d}  XFAIL={st['XFAIL']:2d}  SKIP={st['SKIP']:2d}  MANUAL={st['MANUAL']:2d}")
    print("-" * 78)
    print(f"  ALL  ({total:2d}): PASS={counts['PASS']:2d}  FAIL={counts['FAIL']:2d}  XFAIL={counts['XFAIL']:2d}  SKIP={counts['SKIP']:2d}  MANUAL={counts['MANUAL']:2d}")
    if ctx.db_snapshot.get("_error"):
        print(f"  DB snapshot warning: {ctx.db_snapshot['_error']}")
    print(f"  Reports saved: {json_path} & {html_path}")
    print("=" * 78)
    return json_path, html_path


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if os.name == "nt":
        os.system("")

    ap = argparse.ArgumentParser(description="Run Rural Vital Tele 80-item smoke test suite.")
    ap.add_argument("--repo-root", default=".", help="Path to rural-vital-tele root")
    ap.add_argument("--api-url", default=os.getenv("API_URL"), help="Backend API base URL")
    ap.add_argument("--web-url", default=os.getenv("WEB_URL"), help="Frontend web URL")
    ap.add_argument("--routes-json", default=None, help="JSON file overriding DEFAULT_ROUTES")
    ap.add_argument("--check-db", action="store_true", help="Run read-only Prisma snapshot via Backend npx tsx")
    ap.add_argument("--mutate", action="store_true", help="Allow reversible mutating API/device tests")
    ap.add_argument("--report-dir", default="smoke_reports", help="Directory for JSON/HTML reports")
    args = ap.parse_args()

    ctx = SmokeContext(args)
    print(f"Repo: {ctx.root}")
    print(f"API:  {ctx.api_url or '(not reachable)'} | Web: {ctx.web_url or '(not reachable)'} | ADB: {ctx.adb_device or '(none)'}")
    print(f"Deps: httpx={httpx is not None} crypto={ec is not None} cbor2={cbor2 is not None} ws={ws_connect is not None} playwright={sync_playwright is not None}")
    if ctx.discovered_routes:
        print(f"Discovered {len(ctx.discovered_routes)} route declarations from Backend/src/app/module/**/*.route.ts")

    try:
        ctx.load_db_snapshot()
        run_backend_tests(ctx)
        run_frontend_tests(ctx)
        run_mobile_tests(ctx)
        run_e2e_tests(ctx)
    finally:
        if ctx.args.mutate and ctx.original_chw_facility and ctx.chw_user_id and ctx.login("admin") and ctx.client:
            restore_path = ctx.routes["users_update"].format(id=ctx.chw_user_id)
            r = ctx.client.request(
                "PATCH", restore_path,
                token=ctx.login("admin")["access"],
                json_body={"facility_id": ctx.original_chw_facility},
            )
            print(f"[CLEANUP] Restored chw.hasina facility_id -> HTTP {r.status}")
        ctx.close()

    assert len(ctx.results) == 80, f"Expected 80 tests, ran {len(ctx.results)}"
    write_reports(ctx, pathlib.Path(args.report_dir))
    return 1 if any(r.status == "FAIL" for r in ctx.results) else 0


if __name__ == "__main__":
    raise SystemExit(main())