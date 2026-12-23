#!/usr/bin/env python3
"""Requirements tracker: one row per requirement ID, eight review stages each.

  python3 tracker.py build              re-read the module files, keep every stage already recorded
  python3 tracker.py apply FILE.jsonl   record stage results ({"id","stage","status","by","at","evidence"[, "verdict"]})
  python3 tracker.py check              fail if any stage is marked done without evidence, who and when

Stage statuses: not_started, in_progress, done, failed (checked and does not pass), blocked.
A stage counts as done only with evidence (file path, screenshot, test name or URL), a checker and a date.
"""
import csv, glob, json, os, re, sys, collections

HERE = os.path.dirname(os.path.abspath(__file__))
TRACKER = os.path.join(HERE, "tracker.csv")
STAGES = ["read", "reviewed", "fixed", "design_reviewed", "workflow_reviewed",
          "mobile_reviewed", "interconnected", "e2e_tested"]
STATUSES = {"not_started", "in_progress", "done", "failed", "blocked"}
VERDICTS = {"", "met", "partial", "missing", "not_applicable", "removed", "merged", "on_hold"}
BASE = ["id", "module_code", "module", "section", "requirement", "evidence_label",
        "benchmark_as_written", "leader", "leader_basis", "leader_source", "verdict"]
COLS = BASE + [f"{s}_{k}" for s in STAGES for k in ("status", "by", "at", "evidence")]

DIGEST = "docs/research/10-best-in-class-benchmarks.md (private, not in repo)"

# Leaders for sections where no row names a product. Chosen 20 Dec 2026 from the
# category's best-known product; each has a public source.
SECTION_LEADERS = {
    ("01", "Encryption, keys and secrets"): ("AWS KMS and Salesforce Shield Platform Encryption", "https://aws.amazon.com/kms/"),
    ("01", "Agreements, subprocessors and workforce"): ("Vanta vendor risk management", "https://www.vanta.com/products/vendor-risk-management"),
    ("01", "AI guardrails"): ("Portkey AI gateway guardrails, with Microsoft Presidio for PHI redaction", "https://portkey.ai/ai-gateway-solutions"),
    ("04", "Other programs and exclusion screening"): ("Unite Us screening and eligibility", "https://uniteus.com/"),
    ("07", "Starter clock library (values carried from the research)"): ("ServiceNow SLA definitions (schedules and pause conditions)", "https://www.servicenow.com/docs/bundle/zurich-it-service-management/page/product/service-level-management/concept/c_SLAConditions.html"),
    ("07", "Holds that never block care"): ("ServiceNow SLA pause conditions and athenaOne claim holds", "https://www.servicenow.com/docs/bundle/zurich-it-service-management/page/product/service-level-management/concept/c_SLAConditions.html"),
    ("09", "Plan forms: registries and sources"): ("Docusign template library and Box Governance", "https://www.box.com/governance"),
    ("09", "Routes and the send ledger"): ("Edifecs trading partner management", "https://www.edifecs.com/products/xengine-connect"),
    ("11", "Encounter data and plan reconciliation"): ("Waystar claim and remittance reconciliation", "https://www.waystar.com/"),
    ("12", "12.1 Statewide file definitions"): ("Edifecs XEngine (file specifications and validation)", "https://www.edifecs.com/products/xengine-server"),
    ("12", "12.2 File validator"): ("Edifecs XEngine (file specifications and validation)", "https://www.edifecs.com/products/xengine-server"),
    ("12", "12.3 Per-plan packaging profiles"): ("Edifecs trading partner management", "https://www.edifecs.com/products/xengine-connect"),
    ("12", "12.4 Routes: secure file transfer, portal upload and manual delivery"): ("Edifecs XEngine Connect (SFTP and partner routes)", "https://www.edifecs.com/products/xengine-connect"),
    ("12", "12.5 Inbound: importing the Member Information File"): ("Flatfile import (mapping and validation) with Edifecs validation", "https://flatfile.com/platform"),
    ("12", "12.6 Outbound: readiness, build and export of the return file"): ("Edifecs XEngine (outbound validation)", "https://www.edifecs.com/products/xengine-server"),
    ("12", "12.7 Outreach tracker and outreach summary"): ("Salesforce Health Cloud outreach tracking", "https://www.salesforce.com/healthcare-life-sciences/health-cloud/"),
    ("12", "12.8 Community Supports files"): ("Edifecs XEngine (file specifications and validation)", "https://www.edifecs.com/products/xengine-server"),
    ("12", "12.9 Delivery proof, acknowledgment and history"): ("Waystar file and batch history with acknowledgments", "https://www.waystar.com/"),
    ("12", "12.16 Exchange workspace, configuration and safeguards"): ("Edifecs Commerce Desk", "https://www.edifecs.com/commerce-desk"),
    ("13", "Asthma services"): ("Salesforce Health Cloud care programs", "https://www.salesforce.com/healthcare-life-sciences/health-cloud/"),
    ("13", "Justice-involved reentry"): ("CaseWorthy case management", "https://caseworthy.com/"),
    ("13", "Foster care"): ("Bonterra Apricot case management", "https://www.bonterratech.com/product/apricot"),
    ("14", "Domain event history and the analytics pipeline"): ("Segment event pipeline with Snowflake", "https://segment.com/"),
    ("14", "Operator product-health analytics and feedback"): ("Pendo product analytics", "https://www.pendo.io/"),
    ("16", "AI Expert: member facts under the user's own permissions"): ("Epic generative AI (permission-scoped chart answers)", "https://www.epic.com/"),
    ("16", "AI Expert: tool interface and learning across agencies"): ("Salesforce Agentforce (actions under the user's permissions)", "https://www.salesforce.com/agentforce/"),
    ("18", "Duplicate-funding flag"): ("Salesforce Nonprofit Cloud grants management", "https://www.salesforce.com/nonprofit/grantmaking/"),
    ("18", "Marketing AI isolation"): ("HubSpot Breeze AI (marketing data only)", "https://www.hubspot.com/products/artificial-intelligence"),
    ("18", "No paid advertising"): ("HubSpot Marketing Hub (organic tools only)", "https://www.hubspot.com/products/marketing"),
    ("18", "Client stories, staff in posts and take-down"): ("Docusign consent and HubSpot content approvals", "https://www.docusign.com/"),
    ("19", "Cells and readiness levels"): ("LaunchDarkly feature management", "https://launchdarkly.com/"),
    ("19", "Locked features and module discovery"): ("Salesforce AppExchange feature licensing", "https://appexchange.salesforce.com/"),
    ("19", "Edition activation (plan and state document changes)"): ("LaunchDarkly approvals and scheduled changes", "https://launchdarkly.com/"),
    ("19", "Self-hosted deployment on Coolify"): ("GitLab self-managed deployment practices", "https://docs.gitlab.com/ee/install/"),
    ("20", "Signed originals and documents"): ("Box Governance (preserved originals)", "https://www.box.com/governance"),
    ("20", "Restrictions, sensitive tags, consents and accounts"): ("Salesforce Data Loader with Shield field restrictions", "https://help.salesforce.com/s/articleView?id=sf.data_loader.htm"),
    ("20", "Billing history and legacy open claims"): ("Waystar legacy A/R workdown", "https://www.waystar.com/"),
    ("20", "Sign-off, cutover and retirement of the old system"): ("Flatfile import with approval workflow", "https://flatfile.com/platform"),
    ("20", "Disposal of temporary copies"): ("Box Governance disposition", "https://www.box.com/governance"),
    ("20", "Migration console"): ("Flatfile import console", "https://flatfile.com/platform"),
    ("21", "Deployment on Coolify"): ("GitLab self-managed deployment practices", "https://docs.gitlab.com/ee/install/"),
}


def parse_modules():
    rows = []
    for path in sorted(glob.glob(os.path.join(HERE, "[0-2][0-9]-*.md"))):
        name = os.path.basename(path)
        if name.startswith("00"):
            continue
        num = name[:2]
        module = None
        section = None
        file_rows = []
        for line in open(path, encoding="utf-8"):
            if line.startswith("# ") and module is None:
                module = re.sub(r"^\d+\s+", "", line[2:].strip())
            if line.startswith("#"):
                section = line.strip("# \n")
            m = re.match(r"^\| ?([A-Z]{3,4}-\d+) \|", line)
            if not m:
                continue
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if len(cells) != 6:
                sys.exit(f"{name} {cells[0]}: expected 6 cells, found {len(cells)}")
            file_rows.append({"id": cells[0], "module_code": cells[0].split("-")[0], "module": f"{num} {module}",
                              "section": section, "requirement": cells[1], "benchmark_as_written": cells[2],
                              "evidence_label": cells[4], "_num": num})
        # Most common named benchmark per section, for rows that name none
        named = collections.defaultdict(collections.Counter)
        for r in file_rows:
            bm = r["benchmark_as_written"]
            if not bm.startswith("None"):
                named[r["section"]][leader_name(bm)] += 1
        for r in file_rows:
            bm = r["benchmark_as_written"]
            if not bm.startswith("None"):
                r["leader"], r["leader_basis"] = leader_name(bm), "row"
                r["leader_source"] = f"{bm} in {DIGEST}" if re.search(r"[A-Z]{2,4}-\d", bm) else name
            elif (num, r["section"]) in SECTION_LEADERS:
                r["leader"], r["leader_source"] = SECTION_LEADERS[(num, r["section"])]
                r["leader_basis"] = "assigned (web research)"
            elif named[r["section"]]:
                r["leader"] = named[r["section"]].most_common(1)[0][0]
                r["leader_basis"] = "section"
                r["leader_source"] = f"{name}, section '{r['section']}'"
            else:
                sys.exit(f"No leader for {r['id']} ({name} / {r['section']})")
            del r["_num"]
            rows.append(r)
    return rows


def leader_name(bm):
    """'Google Calendar: CAL-001; Calendly: CAL-077' -> 'Google Calendar; Calendly'"""
    names = []
    for part in re.split(r";\s*(?![^()]*\))", bm):
        n = part.split(":")[0].strip()
        n = re.sub(r";\s*module \d+\)", ")", n)
        n = re.sub(r"\s*\([^)]*(module|cross-reference)[^)]*\)", "", n).strip()
        if not n or re.fullmatch(r"[A-Z]{1,4}-[\w.]+(,\s*[A-Z]{1,4}-[\w.]+)*", n) or n.lower().startswith("no digest"):
            continue
        if n not in names:
            names.append(n)
    return "; ".join(names)


def load():
    if not os.path.exists(TRACKER):
        return {}
    with open(TRACKER, newline="", encoding="utf-8") as f:
        return {r["id"]: r for r in csv.DictReader(f)}


def save(rows):
    with open(TRACKER, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLS, lineterminator="\n")
        w.writeheader()
        for r in rows:
            w.writerow({c: r.get(c, "") for c in COLS})


def build():
    old = load()
    rows = parse_modules()
    ids = [r["id"] for r in rows]
    dupes = [i for i, n in collections.Counter(ids).items() if n > 1]
    if dupes:
        sys.exit(f"Duplicate IDs: {dupes[:10]}")
    for r in rows:
        prev = old.get(r["id"], {})
        r["verdict"] = prev.get("verdict", "")
        for s in STAGES:
            r[f"{s}_status"] = prev.get(f"{s}_status") or "not_started"
            for k in ("by", "at", "evidence"):
                r[f"{s}_{k}"] = prev.get(f"{s}_{k}", "")
    gone = sorted(set(old) - set(ids))
    if gone:
        print(f"warning: {len(gone)} IDs no longer in the module files and dropped: {gone[:10]}")
    save(rows)
    print(f"tracker.csv: {len(rows)} requirements")


def apply(path):
    rows = load()
    n = 0
    for line in open(path, encoding="utf-8"):
        if not line.strip():
            continue
        e = json.loads(line)
        r = rows.get(e["id"])
        if r is None:
            sys.exit(f"unknown id {e['id']}")
        s, st = e["stage"], e["status"]
        if s not in STAGES or st not in STATUSES:
            sys.exit(f"bad stage/status in {line}")
        if st in ("done", "failed") and not (e.get("evidence") and e.get("by") and e.get("at")):
            sys.exit(f"{e['id']} {s}: {st} needs evidence, by and at")
        r[f"{s}_status"] = st
        for k in ("by", "at", "evidence"):
            r[f"{s}_{k}"] = e.get(k, "")
        if "verdict" in e:
            if e["verdict"] not in VERDICTS:
                sys.exit(f"bad verdict in {line}")
            r["verdict"] = e["verdict"]
        n += 1
    save(list(rows.values()))
    print(f"applied {n} stage results")


def check():
    bad = 0
    for r in load().values():
        for s in STAGES:
            if r[f"{s}_status"] in ("done", "failed") and not all(r[f"{s}_{k}"] for k in ("by", "at", "evidence")):
                print(f"{r['id']} {s}: marked {r[f'{s}_status']} without evidence")
                bad += 1
    print("ok" if not bad else f"{bad} problems")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "build"
    {"build": build, "check": check}.get(cmd, lambda: apply(sys.argv[2]))()
