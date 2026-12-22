#!/usr/bin/env python3
"""Builds docs/ehr-flow.md: the whole EHR as one flow, from the research workflow dataset.

Every step of the 14-phase ECM lifecycle is listed with who does it, the screen it happens on (the research screen
and the product route), the data it takes in and passes on, the next steps, and the module that owns it. The step IDs
are the same IDs the product's workflow template uses (api/src/modules/workflow/templates/cencal-ecm.json), so a
step here is a step a running case goes through.

Run:  python3 docs/scripts/build_ehr_flow.py [path/to/workflow_steps.json]
The dataset lives in the private research checkout (research/SupportSync_Workflow_Visual/workflow_steps.json). The
customer's name is replaced with "the agency" so the public repository carries no customer names.
"""
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT.parent / 'research' / 'SupportSync_Workflow_Visual' / 'workflow_steps.json'
OUT = ROOT / 'docs' / 'ehr-flow.md'


def scrub(text):
    if not isinstance(text, str):
        return text
    text = re.sub(r'\bSOS,? dba Chesed Community Care Services\b', 'the agency', text)
    text = text.replace('Chesed Community Care Services', 'the agency')
    text = re.sub(r"\bSOS's\b", "the agency's", text)
    text = re.sub(r'\bSOS staff\b', 'Agency staff', text)
    text = re.sub(r'\bSOS\b', 'the agency', text)
    text = re.sub(r'(^|[.:;!?]\s+)the agency', lambda m: m.group(1) + 'The agency', text)
    return text


# Modules of the one product. Every step and every screen belongs to exactly one.
MODULES = {
    'exchange': ('Health plan files', 'Member files in, return files and outreach trackers out (api/src/modules/exchange, /exchange)'),
    'intake': ('Referrals and intake', 'Referral inbox, entry, identity, Population of Focus, eligibility, assignment (/o/referral, /eligibility)'),
    'case': ('Members and cases', 'Member record, episode (case), caseload, outreach, authorizations, closing (/o/member, /o/episode, /o/authorization)'),
    'clinical': ('Clinical', 'Consent, assessment and screening, care plan, notes, review and co-sign, transitions (/notes, /forms, /care-plans, /supervision)'),
    'scheduling': ('Calendar', 'Visits and contacts on the calendar, day sheet, reminders (/calendar)'),
    'documents': ('Documents and signing', 'Files, signature requests, ASCMI and consent forms (/documents)'),
    'work': ('Work and tasks', 'My Work, Tasks, clocks, supervisor dashboard, workflow engine (/, /tasks, /setup/workflows)'),
    'billing': ('Billing', 'Charges, claims, 837P, acknowledgments, remittances, denials, overpayments, month-end (/billing)'),
    'compliance': ('Compliance', 'Grievances, incidents, privacy incidents, records requests, policies (/compliance)'),
    'foster': ('Foster care', 'Resource family homes, placement requests, placements, statements; on for licensed agencies only (/foster-care)'),
    'meds': ('Medications and orders', 'Medication orders, medication pass, stored medications and counts, lab and other orders with results; medication administration is on for the programs an agency chooses (/medications, /orders)'),
    'health-exchange': ('Health record exchange', 'Records from hospitals and clinics (C-CDA, CCR, FHIR, HL7) matched to the member and reviewed beside the chart, summaries sent out after the sharing check, connected apps over FHIR, one-time codes from the member app (/clinical/outside-records, /admin/health-records)'),
    'time': ('Time and expenses', 'Clock in and out, time cards and approval, staff time by funding source, mileage and expenses, time off balances, payroll files; on for the agencies and staff an administrator chooses (/workforce/time, /workforce/expenses)'),
    'referrals_out': ('Closed-loop referrals', 'Referrals to other services and their loop status (/referrals-out)'),
    'messaging': ('Inbox', 'Secure messages, texts, email, member contact (/inbox)'),
    'setup': ('Setup', 'Program settings, payer setups, roles, rules (/setup, /admin)'),
    'external': ('Outside the product', 'Done by the health plan, DHCS or the member outside SupportSync; the product records what comes back'),
}

# Research screen -> (module, product route, state today). State comes from docs/requirements/screen-precedents.md.
SCREENS = {
    'CM-S01': ('work', '/ (My Work home)', 'Built to research (CM-S01)'),
    'CM-S02': ('case', '/o/member (list)', 'Generic list; needs the CM-S02 columns'),
    'CM-S03': ('intake', '/o/referral (list)', 'Generic list; rebuild to CM-S03'),
    'CM-S04': ('intake', '/o/referral/:id', 'Generic record page; rebuild to CM-S04'),
    'CM-S05': ('intake', 'Workflow step evidence on the episode', 'Answers recorded as yes/no evidence; no dedicated checklist screen'),
    'CM-S06': ('case', '/o/member/:id and /o/episode/:id', 'Generic record pages; rebuild to CM-S06'),
    'CM-S07': ('intake', '/eligibility', 'Single-member form plus batches; needs the coverage worklist'),
    'CM-S08': ('case', 'Outreach attempts on the episode', 'Record list and form; no quick capture'),
    'CM-S09': ('case', '/o/authorization', 'Generic list and record'),
    'CM-S10': ('clinical', 'Consent wizard on the member', 'Built (e-signature or uploaded paper scan)'),
    'CM-S11': ('clinical', '/forms', 'Form runner; instrument list needs a table'),
    'CM-S12': ('clinical', '/forms', 'Form runner'),
    'CM-S13': ('clinical', '/care-plans/:id', 'Built'),
    'CM-S14': ('clinical', '/notes, /notes/:id', 'Built; counter tiles to replace with tab counts'),
    'CM-S15': ('work', '/tasks', 'Built (Asana-style My Tasks, queues, workload)'),
    'CM-S16': ('referrals_out', '/referrals-out', 'Built; counter tiles to remove'),
    'CM-S17': ('clinical', '/clinical/hospital-follow-ups', 'Built; counter tiles to replace'),
    'CM-S18': ('case', 'Episode closing', 'Generic stage change; no closing workflow screen'),
    'CM-S19': ('work', '/ (supervisor home)', 'Built to research (CM-S19)'),
    'CM-S20': ('clinical', '/supervision', 'Built; needs document beside its evidence checklist'),
    'CM-S21': ('case', 'Episode activity timeline', 'Activity feed on the record page'),
    'CM-S25': ('setup', '/setup (programs)', 'Generic setup'),
    'BL-S01': ('billing', '/billing/charges', 'Built (BL-S01 queue)'),
    'BL-S02': ('billing', '/billing/claims/:id', 'Built'),
    'BL-S03': ('billing', '/billing/charges (my fixes)', 'Built as holds with owners'),
    'BL-S04': ('billing', '/billing/claims/print', 'Built (portal worksheet and CMS-1500)'),
    'BL-S05': ('billing', '/billing/batches', 'Built'),
    'BL-S06': ('billing', '/billing/remittances', 'Built'),
    'BL-S07': ('billing', '/billing/follow-up', 'Built'),
    'BL-S08': ('billing', '/o/overpayment_case', 'Generic list and record'),
    'BL-S09': ('billing', '/billing/reports and Executive home', 'Partly built'),
    'BL-S11': ('billing', '/billing/setup', 'Built (rules, fee schedule, change control)'),
    'BL-S12': ('billing', '/billing/setup (connections)', 'Built'),
    'BL-S13': ('billing', '/billing (month-end close)', 'Partly built'),
    'BL-S15': ('billing', '/billing/claims/:id (history)', 'Built'),
}

# Where a step has no screen, its phase decides the owner; lanes outside the agency are external.
PHASE_OWNER = {'p1': 'exchange', 'p2': 'intake', 'p3': 'case', 'p4': 'clinical', 'p5': 'case', 'p6': 'clinical', 'p7': 'clinical',
               'p8': 'clinical', 'p9': 'referrals_out', 'p10': 'billing', 'p11': 'exchange', 'p12': 'case', 'p13': 'clinical', 'p14': 'case'}


# Modules that own no step but every listed step depends on: the step is not done until they work there too.
SUPPORTS = {
    'scheduling': ['c_attempt', 'd_first', 'f_assess', 'h_contact'],
    'messaging': ['c_attempt', 'c_log', 'h_contact'],
    'documents': ['d_sign', 'e_packet', 'f_assess', 'g_draft', 'n_hand'],
    'work': ['b_hold', 'c_clock', 'h_tasks', 'h_clock'],
}


# The builder's reading of where each phase stands, to be proved or corrected by each phase's full-flow test.
PHASE_STATE = {
    'p1': 'Member file import, validation, matching, additions vs full list: built and tested. A referral by another route gets an owner, a backup and its clocks on arrival, and keeps its original document (Documents workspace and record files), which carries to the member.',
    'p2': "The referral inbox (CM-S03) and referral page (CM-S04) are built: claim, assign, ask for information, duplicates, accept with the intake checks. Before a new member is made, people on file who may be the same person are shown and a person decides. Referral data carries to the member and coverage. The plan's own referral forms and exclusion checklist are completed on the plan's PDF from verified facts, finalized, and recorded as sent.",
    'p3': "One contact log: every attempt (quick capture, the Activity box on a member, or a text or email that really went out) is one outreach attempt that the count, clocks, workflow and billing read. Quick capture shows how to reach the member safely and what was tried. After the plan's minimum outreach, unable to reach is proposed with the attempts as evidence; the supervisor's approval starts closing with the DHCS reason, and a return becomes a task.",
    'p4': "Consent with e-signature or uploaded paper, the AB 133 answers and enrollment from the first signed service are built and tested. The state's ASCMI forms (DHCS 0303, 0309) are completed on the state's own PDF; finalizing with the signed copy records the consent with each answer as the member marked it. The member app exists: a member can sign a document sent to them from their own phone.",
    'p5': "The authorization card on the member's case says what the request needs (read from the records) and when it is due after the member agrees; records how and when the request went; keeps the plan's decision clock in business days (72 hours when urgent); records a request for more information and the reply; records approval from the plan's notice or a denial with a task; and tells the care manager when the plan is late. An electronic request (278) goes through the trading partner connection where one is set up.",
    'p6': "Where the plan has its own assessment form (CenCal's Form C for adults, H for children and youth), that form is the member's one assessment, set per payer: completed on the plan's PDF, reviewed by a second person, signed, finalized, sent and confirmed. The care plan waits for it, and the product's own comprehensive assessment is not offered as a second copy. Screening tools and an agency's extra questions run as their own forms.",
    'p7': "Care plan built. One button carries its goals onto the plan's Form D by area (goal, interventions, date, status), never over what staff typed, and reports what does not fit for the continuation form; finalizing Form D marks the care plan complete on the case.",
    'p8': "Notes, co-sign, charges from signed notes, tasks, clocks and My Work work. Video visits run in the product (join link, device check, waiting room, the call, start-of-visit checks, outcome, log). The calendar keeps a member's details inside the agency, shows the chart's facts on the appointment, takes replies to reminders and has the member app's check-in and appointment request. Not built yet: about 110 calendar items from the review, and in video dial-in, groups above six, captions, blur, whiteboard and breakout rooms.",
    'p9': "Works end to end: a referral starts from the member, a care plan goal or a note; the sharing check runs and the disclosure is logged, and where permission is missing the referral goes without that part and a task asks the member; one referral per service with the state's five statuses as dated entries; the plan's duties are shown as expected dates; a status is suggested from recorded work and recorded only by a person; aging and stale flags; closing with a reason is final. CenCal's own Community Supports form is for the release after the pilot.",
    'p10': 'Works end to end and is tested: charge from a signed note, checks and holds with owners, claim, release by a person, 837P or the portal, paper and invoice outputs, acknowledgments, remittance posted per line, deposit matched. Denials are worked to an outcome: ways forward with last days from the contract, dated disputes and appeals, a close the ledger supports with a named root cause, write-offs approved by a second person, overpayments returned with an approved notice and proof, a packet that prints and rebilling many claims at once. Left for the depth pass: the route register with onboarding evidence per transaction, code-set tables by edition, Community Supports coding rules, member billing and Medicare.',
    'p11': "Works end to end and is tested: a task when a period's file is owed, readiness gaps per member with links, both files built and checked, export refused on errors, approval by a second person, the plan's packaging, delivery recorded once, the plan's confirmation, and corrected versions. The file is compared with billing member by member and the differences are listed with links. While a plan has not confirmed its layout the file is a practice file, and the agency records that the checked values were entered by hand into the plan's own template.",
    'p12': "Works end to end and is tested: reminders at the agency's own lead times before the end date; a renewal checklist that marks each item ready, missing, out of date or to confirm with the plan; the question whether the member still needs ECM, answered by a person beside goal progress; the supervisor's approval of the packet before it can go; the request, the plan's decision clock, requests for more information and the decision; the approval as its own record; a lapse shown with care continuing and charges held as no or pending authorization. What else CenCal wants with a renewal stays 'to confirm' until its answer is recorded on the payer.",
    'p13': "Works end to end and is tested: any kind of transition is recorded with its source (hospital stay, release from custody, housing change, change of plan, loss of coverage, a move, custody, a new ECM provider, death); follow-up tasks come from the agency's own template for an owner, with a backup who watches; the owner must acknowledge within the agency's own time or it goes to the backup and supervisors, who can take it over with its tasks; a care plan review is prompted; where the change may end ECM here the state's rule is shown as information and a person decides, with no authorization created and no payer switched; a recorded death stops every message to the member. No feed from a plan or facility is connected; hospital events arrive from the plan's member file or are entered by a person.",
    'p14': "Works end to end and is tested, on one closing page: the graduation review (also raised as a task at the agency's interval and when every goal is met) and its decision; the three reasons side by side, each in its own list, with a suggestion a person confirms; the discussion with the member or why there was none; the warm handoff, with every open task and referral given an outcome; a second person's approval; the plan's discontinuation request (Form E) with its ten-day notice clock and a reason when that is not possible; the plan's response, recorded by a named person; and the close, which sets the end date and the state's reason the monthly file reads, closes the referral loop, cancels the member's to-dos and leaves the case closed. An approved 'unable to reach' starts the closing with that decision on record. No retention period is set; nothing is deleted.",
}


def owner(step):
    if step['lane'] in ('dhcs', 'cencal', 'member'):
        return 'external'
    for screen in (step.get('tech') or {}).get('screens') or []:
        code = screen.split(' ')[0]
        if code in SCREENS:
            return SCREENS[code][0]
    return PHASE_OWNER[step['phase']]


def main():
    data = json.loads(SOURCE.read_text())
    steps = data['steps']
    by_id = {s['id']: s for s in steps}
    phase_of = {s['id']: s['phase'] for s in steps}
    phases = {p['id']: p for p in data['phases']}
    lanes = {l['id']: scrub(l['name']) for l in data['lanes']}
    nexts, prevs = defaultdict(list), defaultdict(list)
    for edge in data['edges']:
        if edge.get('kind') == 'governs':
            continue
        nexts[edge['from']].append((edge['to'], edge.get('label')))
        prevs[edge['to']].append(edge['from'])

    out = []
    w = out.append
    w('# SupportSync EHR flow')
    w('')
    w('This is the whole product as one flow. A member enters from a health plan file or a referral, is reached, consents, '
      'is authorized, assessed and planned for, receives services that become notes, charges and claims, is paid for, '
      'reported back to the plan each month, reauthorized, supported through transitions and finally closed. Every '
      'module is a part of this flow, not a separate app. **A feature is done only when it works at its step here, '
      'takes in what the step before it passes on, and hands on what the next step needs.**')
    w('')
    w(f"Source: the research workflow dataset ({scrub(data['meta'].get('title', ''))}, version {data['meta'].get('dataset_version', '')}, "
      f"{data['meta'].get('date', '')}), {len(steps)} steps in {len(phases)} phases. Generated by `docs/scripts/build_ehr_flow.py`; "
      'edit the generator, not this file. Step IDs are the IDs of the running workflow template '
      '(`api/src/modules/workflow/templates/cencal-ecm.json`), so each step here is a step a case passes through in the product.')
    w('')
    w('Markers: **SIGN** a person signs (software never signs); **TO VERIFY** not confirmed with the plan, so the product '
      'must not present it as a rule; sources LAW, PLAN (health plan document), SS (SupportSync design choice).')
    w('')
    w('## How to build into this flow')
    w('')
    w('1. Pick a phase, not a requirement row. Build every step of it that the product owns, at the level of the industry leader for that module.')
    w('2. At each step, the record named in "Takes in" must already exist from the step before; create it there if it does not. What "Passes on" lists must be written where the next step reads it, not only shown on screen.')
    w('3. Hand-offs between modules go through records and events (for example `note signed` creates a charge; `MIF applied` creates or updates the member, coverage, authorization and referral), never through a person retyping.')
    w('4. Test each phase end to end in one test that crosses the modules it touches, with fictional data, then click through it in the browser as each role named on its steps.')
    w('5. After a phase works, record in `docs/requirements/tracker.csv` which requirements it meets. The tracker records; it does not decide what to build.')
    w('')
    w('## Modules')
    w('')
    w('| Module | What it covers | Steps owned | Also needed at |')
    w('| --- | --- | --- | --- |')
    counts = defaultdict(int)
    for s in steps:
        counts[owner(s)] += 1
    for key, (name, what) in MODULES.items():
        w(f"| {name} | {what} | {counts.get(key, 0)} | {', '.join('`' + i + '`' for i in SUPPORTS.get(key, [])) or ''} |")
    w('')
    w('## Screens on the flow')
    w('')
    w('Research screen IDs come from the research appendix A. "State today" is the honest current state, from the screen precedent audit.')
    w('')
    w('| Research screen | Module | Product route | State today | Steps |')
    w('| --- | --- | --- | --- | --- |')
    screen_steps = defaultdict(list)
    for s in steps:
        for screen in (s.get('tech') or {}).get('screens') or []:
            screen_steps[screen.split(' ')[0]].append(s['id'])
    names = {}
    for s in steps:
        for screen in (s.get('tech') or {}).get('screens') or []:
            code, _, name = screen.partition(' ')
            if name:
                names[code] = name
    for code in sorted(SCREENS, key=lambda c: (c[:2], int(c.split('S')[1]))):
        mod, route, state = SCREENS[code]
        ids = ', '.join(f'`{i}`' for i in screen_steps.get(code, [])) or 'none'
        w(f'| {code} {names.get(code, "")} | {MODULES[mod][0]} | `{route}` | {state} | {ids} |')
    w('')
    w('## Phases at a glance')
    w('')
    w('"Where it stands" is the builder\'s current reading; each phase\'s full-flow test proves or corrects it.')
    w('')
    w('| Phase | Steps | Owners | Continues to | Where it stands |')
    w('| --- | --- | --- | --- | --- |')
    for p in data['phases']:
        mine = [s for s in steps if s['phase'] == p['id']]
        owners = sorted({MODULES[owner(s)][0] for s in mine})
        onward = [b for a, b in data['phase_links'] if a == p['id']]
        w(f"| {p['n']}. [{scrub(p['title'])}](#phase-{p['n']}) | {len(mine)} | {', '.join(owners)} | {', '.join(str(phases[x]['n']) for x in onward) or 'end'} | {PHASE_STATE.get(p['id'], '')} |")
    w('')

    for p in data['phases']:
        w(f"## Phase {p['n']}")
        w('')
        w(f"**{scrub(p['title'])}.** {scrub(p['summary'])}")
        w('')
        for s in [x for x in steps if x['phase'] == p['id']]:
            tech = s.get('tech') or {}
            role = scrub(s.get('role')) or lanes.get(s['lane'], s['lane'])
            flags = [f for f, on in (('SIGN', s.get('human_signature')), ('TO VERIFY', s.get('to_verify'))) if on]
            labels = '/'.join(s.get('labels') or [])
            w(f"### `{s['id']}` {scrub(s['title'])}")
            w('')
            w(f"- **Who:** {role}{' (' + scrub(s['who']) + ')' if s.get('who') and s.get('role') else ''}{'  **' + ', '.join(flags) + '**' if flags else ''}{'  Source: ' + labels if labels else ''}")
            mod = owner(s)
            screens = tech.get('screens') or []
            if screens:
                shown = []
                for screen in screens:
                    code = screen.split(' ')[0]
                    shown.append(f"{screen} → `{SCREENS[code][1]}`" if code in SCREENS else screen)
                w(f"- **Screen:** {'; '.join(shown)}")
            helpers = [MODULES[k][0] for k, ids in SUPPORTS.items() if s['id'] in ids and k != mod]
            w(f"- **Module:** {MODULES[mod][0]}{' (also ' + ', '.join(helpers) + ')' if helpers else ''}")
            if s.get('what'):
                w(f"- **What happens:** {scrub(s['what'])}")
            if s.get('inputs'):
                w(f"- **Takes in:** {'; '.join(scrub(x) for x in s['inputs'])}")
            if s.get('outputs'):
                w(f"- **Passes on:** {'; '.join(scrub(x) for x in s['outputs'])}")
            if tech.get('entities'):
                w(f"- **Records:** {', '.join(tech['entities'])}")
            if tech.get('events'):
                w(f"- **Events:** {', '.join('`' + e + '`' for e in tech['events'])}")
            if s.get('timing'):
                w(f"- **Clock:** {'; '.join(scrub(t if isinstance(t, str) else t.get('text', '')) for t in s['timing'])}")
            if s.get('platform'):
                w(f"- **Product does:** {' '.join(scrub(x) for x in s['platform'])}")
            if s.get('human'):
                w(f"- **People do:** {' '.join(scrub(x) for x in s['human'])}")
            rules = [r for r in (s.get('required') or []) if isinstance(r, dict)]
            if rules:
                w(f"- **Rules:** {' '.join(scrub(r['text']) + ' (' + r.get('label', '') + ')' for r in rules)}")
            onward = nexts.get(s['id'], [])
            if onward:
                parts = []
                for target, label in onward:
                    t = by_id.get(target)
                    where = '' if phase_of.get(target) == s['phase'] else f" (phase {phases[phase_of[target]]['n']})"
                    parts.append(f"{'[' + scrub(label) + '] ' if label else ''}`{target}` {scrub(t['title']) if t else ''}{where}")
                w(f"- **Next:** {'; '.join(parts)}")
            else:
                w('- **Next:** end of this path')
            if s.get('to_verify_items'):
                w(f"- **Open with the plan:** {' '.join(scrub(x if isinstance(x, str) else x.get('text', '')) for x in s['to_verify_items'])}")
            w('')

    text = '\n'.join(out) + '\n'
    if re.search(r'\bSOS\b|Chesed', text):
        raise SystemExit('A customer name is left in the output.')
    OUT.write_text(text)
    print(f'Wrote {OUT.relative_to(ROOT)}: {len(steps)} steps, {len(text.splitlines())} lines')


if __name__ == '__main__':
    main()
