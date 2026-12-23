#!/usr/bin/env python3
"""Builds api/src/modules/planforms/maps/cencal-ecm.json from the research forms addendum.

For each of the plan's fillable ECM forms: its printed number, language, publisher link and SHA-256 (so the product can
fetch the blank and prove it is the edition the map was made for), the gates (age band, whether an approved
authorization is needed, how it is delivered), and every control on every page with its position, printed label, and
where its value comes from: a verified record (prefilled and locked), a reviewer's attestation (ticked by a person),
staff entry, or never filled (signatures: software never signs).

The blanks themselves are the plan's documents and are not put in this repository; the product fetches each from the
publisher link and checks the hash. Nothing here is a payer-approved mapping: the plan has not confirmed that it
accepts software-filled forms, and the product says so on screen.

Run:  SCRUB_NAMES="Name One,Name Two" python3 docs/scripts/build_planform_maps.py [path/to/forms addendum]
"""
import csv
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT.parent / 'research' / 'SupportSync_Handoff_Addendum_A1'
OUT = ROOT / 'api' / 'src' / 'modules' / 'planforms' / 'maps' / 'cencal-ecm.json'

# Gates and delivery, from the addendum's rules (engine/mapping_rules.py FORM_GATES). Step = the flow step it serves.
GATES = {
    'REF-ADULT': {'needsAuth': False, 'age': [21, 200], 'step': 'b_refform', 'phase': 2, 'kind': 'referral', 'channel': 'Provider Portal for ECM and network providers; other referrers use the email, fax or phone printed on page 1'},
    'REF-CHILD': {'needsAuth': False, 'age': [0, 20], 'step': 'b_refform', 'phase': 2, 'kind': 'referral', 'channel': 'Same as the adult referral'},
    'FORM-B': {'needsAuth': False, 'step': 'b_excl', 'phase': 2, 'kind': 'screening', 'channel': 'Provider Portal with the initial ECM services authorization (encouraged, not required)'},
    'FORM-C-EN': {'needsAuth': True, 'age': [21, 200], 'step': 'f_assess', 'phase': 6, 'kind': 'assessment', 'channel': 'Provider Portal within 30 days of the initial service authorization decision'},
    'FORM-C-ENES': {'needsAuth': True, 'age': [21, 200], 'step': 'f_assess', 'phase': 6, 'kind': 'assessment', 'channel': 'As Form C'},
    'FORM-H-EN': {'needsAuth': True, 'age': [0, 20], 'step': 'f_assess', 'phase': 6, 'kind': 'assessment', 'channel': 'Provider Portal (Form H is not in the 2024 outline; timing not confirmed)'},
    'FORM-H-ENES': {'needsAuth': True, 'age': [0, 20], 'step': 'f_assess', 'phase': 6, 'kind': 'assessment', 'channel': 'As Form H'},
    'FORM-D-EN': {'needsAuth': True, 'step': 'g_draft', 'phase': 7, 'kind': 'care_plan', 'channel': 'Provider Portal on completion or within 60 days of the service authorization decision, and with reauthorization'},
    'FORM-D-ES': {'needsAuth': True, 'step': 'g_draft', 'phase': 7, 'kind': 'care_plan', 'channel': 'As Form D'},
    'FORM-DII-EN': {'needsAuth': True, 'step': 'g_draft', 'phase': 7, 'kind': 'care_plan', 'channel': 'With Form D (continuation pages)'},
    'FORM-DII-ES': {'needsAuth': True, 'step': 'g_draft', 'phase': 7, 'kind': 'care_plan', 'channel': 'As Form D continued'},
    'FORM-E': {'needsAuth': True, 'step': 'n_forme', 'phase': 14, 'kind': 'discontinuation', 'channel': 'Provider Portal before services are discontinued'},
}
# An edition in another language goes the same way as its first one: each says so in full, because it is read on its own.
for other, first in {'REF-CHILD': 'REF-ADULT', 'FORM-C-ENES': 'FORM-C-EN', 'FORM-H-ENES': 'FORM-H-EN', 'FORM-D-ES': 'FORM-D-EN', 'FORM-DII-ES': 'FORM-DII-EN'}.items():
    GATES[other]['channel'] = GATES[first]['channel']
# Names that must not reach the product (a customer's name in the research), given at run time and never written here.
NAMES = [n.strip() for n in os.environ.get('SCRUB_NAMES', '').split(',') if n.strip()]
SCRUB = re.compile('|'.join(r'\b%s\b' % re.escape(n) for n in NAMES)) if NAMES else None
STATUS = {'MAPPED': 'record', 'ATTESTED_CHECKBOX': 'attested', 'STAFF_ENTRY': 'staff', 'NEVER_FILL': 'never'}


def clean(text):
    text = re.sub(r'\s+', ' ', text or '').strip()
    return SCRUB.sub('the agency', text) if SCRUB else text


def main():
    manifest = {r['form_id']: r for r in csv.DictReader(open(SRC / 'manifest' / 'source_manifest.csv'))}
    forms = []
    for form_id, gate in GATES.items():
        m = manifest[form_id]
        layout = {(r['page'], r['control'], r['on_state']): r for r in csv.DictReader(open(SRC / 'controls' / f'{form_id}.csv'))}
        controls = []
        for r in csv.DictReader(open(SRC / 'mappings' / f'{form_id}.csv')):
            pos = layout.get((r['page'], r['control'], r['on_state'])) or next((v for k, v in layout.items() if k[1] == r['control'] and k[2] == r['on_state']), None)
            if not pos:
                raise SystemExit(f'{form_id}: no position for control {r["control"]}')
            source = r['source_field'] if STATUS[r['status']] == 'record' else None
            label = clean(pos['label_left'] or pos['label_above'] or pos['label_right'] or r['printed_label'])
            controls.append({
                'page': int(r['page']), 'name': r['control'], 'type': {'/Tx': 'text', '/Btn': 'check', '/Sig': 'signature'}[r['type']],
                **({'on': r['on_state']} if r['on_state'] else {}),
                'x': float(pos['x']), 'y': float(pos['y']), 'w': float(pos['w']), 'h': float(pos['h']),
                'label': label, **({'labelRight': clean(pos['label_right'])} if pos['label_right'] and pos['label_right'] != label else {}),
                'fill': STATUS[r['status']], **({'source': source, 'transform': r['transform']} if source else {}),
                **({'attests': 'population_of_focus' if 'pof_attested' in r['source_field'] else 'exclusion_screen'} if STATUS[r['status']] == 'attested' else {}),
            })
        forms.append({
            'id': form_id, 'title': clean(m['title_as_printed']), 'number': clean(m['printed_number']), 'language': m['language'], 'url': m['url'], 'sha256': m['sha256'],
            'pages': int(m['pages']), 'purpose': clean(m['purpose_and_submission']), **gate, 'controls': controls,
        })
    OUT.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps({'plan': 'CenCal Health', 'payerIds': ['95386'], 'program': 'ecm', 'retrieved': '2026-12-15', 'accepted': False,
                       'acceptanceNote': 'Until it does, use this copy to enter the form on the plan’s Provider Portal, or print it, have it signed where it asks, and upload it.',
                       'forms': forms}, separators=(',', ':'))
    if SCRUB and SCRUB.search(text):
        raise SystemExit('A customer name is left in the output.')
    OUT.write_text(text + '\n')
    print(f'Wrote {OUT.relative_to(ROOT)}: {len(forms)} forms, {sum(len(f["controls"]) for f in forms)} controls, {len(text) // 1024} KB')


if __name__ == '__main__':
    main()
