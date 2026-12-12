#!/usr/bin/env python3
import json, os, sys, time

def render(path):
    if not os.path.exists(path):
        print("Waiting for ledger.jsonl...")
        return
    chains = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            try: rec = json.loads(line)
            except Exception: continue
            key = rec.get("patient") or rec.get("id") or "global"
            chains.setdefault(key, []).append(rec)
    print(f"{'PATIENT/CHAIN':<38} | {'STEPS (ENTITY:STATUS)':<55} | {'TIER':<6}")
    print("-" * 105)
    for k, items in list(chains.items())[-15:]:
        steps = " -> ".join(f"{x['entity']}:{x['status']}" for x in items[-4:])
        tier = next((x["tier"] for x in reversed(items) if x.get("tier")), "-")
        print(f"{k[:38]:<38} | {steps[:55]:<55} | {tier:<6}")

if __name__ == "__main__":
    p = sys.argv[1] if len(sys.argv) > 1 else "SystemSmoke/ledger.jsonl"
    if "--once" in sys.argv:
        render(p)
    else:
        while True:
            os.system("clear")
            render(p)
            time.sleep(1.5)
