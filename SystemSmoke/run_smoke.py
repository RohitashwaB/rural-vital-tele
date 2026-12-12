#!/usr/bin/env python3
import argparse, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib.rvt_client import SMOKE_DIR, LEDGER_PATH, LATENCY_PATH, log_ledger
from lib.tests_s1_s2 import build_s1_s2
from lib.tests_s3_s5 import build_s3_s5

ROOT_REPO = os.path.dirname(SMOKE_DIR)
RUN_ID = f"run-{int(time.time())}"
FINDINGS, RESULTS = [], []

def record_finding(tid, route, req_desc, obs, exp, sev="MEDIUM"):
    FINDINGS.append({"test": tid, "route": route, "request": req_desc, "observed": obs, "expected": exp, "severity": sev})

def read_backend_env():
    env = {}
    ef = os.path.join(ROOT_REPO, "Backend", ".env")
    if os.path.exists(ef):
        for line in open(ef):
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip().strip('"').strip("'")
    return env

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tier", default="")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--chaos", action="store_true")
    ap.add_argument("--only", default="")
    ap.add_argument("--seed", type=int, default=1234)
    args = ap.parse_args()

    for p in (LEDGER_PATH, LATENCY_PATH):
        if os.path.exists(p): os.remove(p)

    tiers = {"S1", "S2", "S3", "S4", "S5"} if args.all else (set(args.tier.split(",")) if args.tier else {"S1", "S2", "S3"})
    only_set = set(args.only.split(",")) if args.only else None
    ctx = {}; b_env = read_backend_env()

    suite = build_s1_s2(ctx, RUN_ID, ROOT_REPO, b_env, record_finding) + build_s3_s5(ctx, RUN_ID, ROOT_REPO, b_env, args.seed, record_finding)
    for tid, deg, name, fn in suite:
        if only_set and tid not in only_set: continue
        if not only_set and deg not in tiers: continue
        if deg == "S5" and tid in ("T46", "T47", "T48") and not args.chaos:
            RESULTS.append((tid, deg, name, "SKIP", "Requires --chaos flag on isolated stack"))
            log_ledger(RUN_ID, tid, "test", tid, expected="chaos enabled", observed="skipped", status="SKIP")
            continue
        t0 = time.perf_counter()
        try:
            st, det = fn()
            ms = (time.perf_counter() - t0) * 1000.0
            RESULTS.append((tid, deg, name, st, f"{det} ({ms:.0f} ms)"))
            log_ledger(RUN_ID, tid, "test", tid, expected=name, observed=det, status=st)
            print(f"[{st:<4}] {tid} ({deg}) {name}: {det}")
        except Exception as e:
            det = f"{type(e).__name__}: {e}"
            RESULTS.append((tid, deg, name, "FAIL", det))
            log_ledger(RUN_ID, tid, "test", tid, expected=name, observed=det, status="FAIL")
            record_finding(tid, name, tid, det, name, "HIGH")
            print(f"[FAIL] {tid} ({deg}) {name}: {det}")

    p_cnt = sum(1 for r in RESULTS if r[3] == "PASS")
    f_cnt = sum(1 for r in RESULTS if r[3] == "FAIL")
    g_cnt = sum(1 for r in RESULTS if r[3] == "GAP")
    s_cnt = sum(1 for r in RESULTS if r[3] == "SKIP")

    rep = [f"# RVT SystemSmoke Report ({RUN_ID})\n", f"**Banner:** `SMOKE: {p_cnt} PASS, {f_cnt} FAIL, {g_cnt} GAP, {s_cnt} SKIP`\n",
           "| ID | Tier | Test | Status | Evidence |", "|---|---|---|---|---|"]
    for tid, deg, name, st, ev in RESULTS:
        rep.append(f"| {tid} | {deg} | {name} | **{st}** | {ev} |")
    open(os.path.join(SMOKE_DIR, "SMOKE_REPORT.md"), "w").write("\n".join(rep) + "\n")

    fnd = ["# SystemSmoke Findings\n"]
    if not FINDINGS:
        fnd.append("No backend failures recorded.\n")
    else:
        for f in FINDINGS:
            fnd.append(f"- **{f['test']}** ({f['severity']}) `{f['route']}`: Observed `{f['observed']}` | Expected `{f['expected']}`")
    open(os.path.join(SMOKE_DIR, "findings.md"), "w").write("\n".join(fnd) + "\n")

    print(f"\n==========================================")
    print(f"SMOKE: {p_cnt} PASS, {f_cnt} FAIL, {g_cnt} GAP, {s_cnt} SKIP")
    print(f"==========================================")
    sys.exit(1 if f_cnt > 0 else 0)

if __name__ == "__main__":
    main()
