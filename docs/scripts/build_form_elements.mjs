// Builds api/src/modules/planforms/library/elements.json: the elements DHCS lets a plan ask for on an ECM referral (Referral Standards, August 2024, tables 1, 2 and
// 3A to 4G) with the record field each one is filled from, and the label wording that people confirmed on two plans' forms. It also writes the test data of the
// label matcher. Labels and element IDs only: no member's value is in the sources.
//   node docs/scripts/build_form_elements.mjs [path/to/state core research]
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const src = process.argv[2] ?? path.resolve(root, '../research/SupportSync_State_Core');
const csv = (file) => {
  const text = fs.readFileSync(path.join(src, file), 'utf8'); const rows = []; let row = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...rest] = rows; return rest.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
};
// Where the research names a field differently from the product's own facts.
const FIELD = { 'member.address': 'member.address.line' };
const EXTRA = { 'T1.18': 'representative.name', 'T1.19': 'representative.phone', 'T1.20': 'representative.email' };
const KNOWN = new Set(['referral.date', 'referral.type', 'payer.verified_name', 'member.first', 'member.last', 'member.cin', 'member.plan_member_id', 'member.dob', 'member.phone', 'member.language', 'member.pcp_name', 'member.address.line', 'member.address.city', 'member.address.zip', 'member.email', 'member.best_contact_method', 'member.best_contact_time',
  'referrer.org', 'referrer.npi', 'referrer.name', 'referrer.title', 'referrer.phone', 'referrer.email']);
const elements = csv('ecm_referral/canonical_elements.csv').map((e) => {
  const field = EXTRA[e.element_id] ?? FIELD[e.crm_path] ?? e.crm_path;
  return { id: e.element_id, table: e.table, kind: e.kind.toLowerCase(), label: e.label_rs_2024, required: e.requirement === 'Required', ...(KNOWN.has(field) || EXTRA[e.element_id] ? { field } : {}) };
});
const canonical = /^(T\d|[34][A-G])\./;
const memory = csv('matcher/confirmed_memory.csv').filter((m) => canonical.test(m.element_id) && m.printed_label.trim()).map((m) => [m.plan, m.element_id, m.printed_label]);
fs.writeFileSync(path.join(root, 'api/src/modules/planforms/library/elements.json'), `${JSON.stringify({ source: 'DHCS CalAIM ECM Referral Standards and Form Templates, August 2024', elements, memory })}\n`);
const forms = [['REF-ADULT', 'P06'], ['REF-CHILD', 'P06'], ['IEHP-ECM-89', 'P15'], ['IEHP-ECM-90', 'P15']].map(([id, plan]) => ({ id, plan, rows: csv(`ecm_referral/alias/${id}.csv`).map((r) => [Number(r.page), r.control, r.on_state, r.printed_label, r.element_id]) }));
fs.writeFileSync(path.join(root, 'api/test/planforms/fixtures/matcher-forms.json'), `${JSON.stringify(forms)}\n`);
console.log(elements.length, 'elements,', memory.length, 'labels,', forms.reduce((n, f) => n + f.rows.length, 0), 'test rows');
