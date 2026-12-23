#!/usr/bin/env python3
"""One-screen summary of tracker.csv: how many requirements have passed each stage, per module.

  python3 summary.py          done counts per stage (the funnel)
  python3 summary.py --all    done / failed / in progress per stage, plus review verdicts
"""
import csv, os, sys, collections

HERE = os.path.dirname(os.path.abspath(__file__))
STAGES = [("read", "Read"), ("reviewed", "Review"), ("fixed", "Fixed"), ("design_reviewed", "Design"),
          ("workflow_reviewed", "Wkflow"), ("mobile_reviewed", "Mobile"), ("interconnected", "Connect"),
          ("e2e_tested", "E2E")]

rows = list(csv.DictReader(open(os.path.join(HERE, "tracker.csv"), newline="", encoding="utf-8")))
removed = sum(r["verdict"] == "removed" for r in rows)
merged = sum(r["verdict"] == "merged" for r in rows)
# Removed: taken out of scope by the owner. Merged: a repeat, counted in the row it names. The ids of both stay in the file.
rows = [r for r in rows if r["verdict"] not in ("removed", "merged")]
mods = collections.OrderedDict()
for r in rows:
    mods.setdefault(r["module_code"], []).append(r)

full = "--all" in sys.argv
w = 12 if full else 8
print(f"{'Module':<6} {'Total':>5} " + " ".join(f"{h:>{w}}" for _, h in STAGES) + ("" if not full else "   met/part/miss"))


def cell(rs, s):
    c = collections.Counter(r[f"{s}_status"] for r in rs)
    return f"{c['done']}/{c['failed']}/{c['in_progress']}" if full else str(c["done"])


def verdicts(rs):
    v = collections.Counter(r["verdict"] for r in rs)
    return f"   {v['met']}/{v['partial']}/{v['missing']}"


for code, rs in mods.items():
    print(f"{code:<6} {len(rs):>5} " + " ".join(f"{cell(rs, s):>{w}}" for s, _ in STAGES) + (verdicts(rs) if full else ""))
print(f"{'ALL':<6} {len(rows):>5} " + " ".join(f"{cell(rows, s):>{w}}" for s, _ in STAGES) + (verdicts(rows) if full else ""))
print(f"Removed from scope: {removed}. Repeats merged into another row: {merged}")
if full:
    print("cells: done/failed/in progress. A stage is done only with evidence, checker and date.")
