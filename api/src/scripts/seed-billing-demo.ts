// Fills the demonstration agency with a complete, fictional billing history so the whole path can be tried:
// a fictional plan with confirmed (fictional) terms and rates, members with coverage and approved authorizations,
// staff licenses, signed notes that became charges, claims at every stage, a sent batch with its 999 and 277CA,
// a payment (835) with a paid line, an underpaid line and a denial, and a bank deposit.
// Everything is fictional and marked ZZTEST. CenCal's own demo contract is left unconfirmed on purpose.
// Safe to run again: it stops if the fictional plan already exists.
// Usage: tsx --env-file-if-exists=.env src/scripts/seed-billing-demo.ts   (node dist/scripts/seed-billing-demo.js in production)
import '../db/as-script.js';
import '../objects/index.js';
import '../objects/clinical.js';
import '../modules/workforce/objects-people.js';
import '../modules/billing/index.js';
import { pool, query } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import type { Ctx } from '../lib/context.js';
import { syncObjectTables } from '../platform/ddl.js';
import { createRecord, updateRecord } from '../platform/engine.js';
import * as claims from '../modules/billing/claims.js';
import { importEdi } from '../modules/billing/inbound.js';
import { recordDeposit } from '../modules/billing/posting.js';
import { addRoute, approveRoute, ONBOARDING, saveRoute, setOnboardingStep } from '../modules/billing/route-register.js';
import { saveBillingSettings } from '../modules/billing/store.js';
import { systemCtx } from '../modules/workflow/store.js';

const SYSTEM = Symbol.for('supportsync.system_write');
await runMigrations();
await syncObjectTables();

const slug = process.env.SEED_AGENCY_SLUG ?? 'demo-agency';
const [agency] = await query<{ id: string }>(`select id from agency where slug = $1`, [slug]);
if (!agency) { console.log(`No agency ${slug}; run the demo seed first.`); await pool.end(); process.exit(0); }
const base = await systemCtx(agency.id);
const already = await query(`select 1 from o_payer where agency_id = $1 and deleted_at is null and payer_id = 'ZZTEST1'`, [agency.id]);
if (already.length) { console.log('The fictional billing demo is already there; nothing to do.'); await pool.end(); process.exit(0); }

// Staff: the people who sign notes, prepare and approve claims.
const person = async (role: string) => (await query<{ user_id: string; name: string; email: string }>(
  `select m.user_id, u.name, u.email from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and r.key = $2 and m.status = 'active' order by m.created_at limit 1`, [agency.id, role]))[0];
const clinician = await person('clinician');
const careManager = await person('care_manager');
const biller = await person('billing_specialist');
const admin = await person('agency_admin');
if (!clinician || !careManager || !biller || !admin) { console.log('The demo agency is missing staff; run the demo seed first.'); await pool.end(); process.exit(0); }
const as = (p: { user_id: string; name: string; email: string }): Ctx => ({ ...base, user: { id: p.user_id, name: p.name, email: p.email } });
const prep = as(admin);
const approver = as(biller);
// Records are made as the demo administrator, so every history entry names a real (fictional) person.
const make = (object: string, data: Record<string, unknown>) => createRecord(prep, object, { ...data, [SYSTEM]: true }, { system: true });

for (const [who, type, name] of [[clinician, 'professional_license', 'LMFT license'], [careManager, 'certification', 'Community health worker certificate']] as const) {
  const has = await query(`select 1 from o_staff_credential where agency_id = $1 and user_id = $2 and deleted_at is null and type = $3`, [agency.id, who.user_id, type]);
  if (!has.length) await make('staff_credential', { subject: 'staff', user_id: who.user_id, type, name, ...(type === 'professional_license' ? { license_type: 'lmft', license_standing: 'licensed' } : {}), identifier: `ZZTEST-${type === 'certification' ? 'CHW' : 'LMFT'}-1`, issue_date: '2020-01-01', expiry_date: '2030-12-31', verification_status: 'verified', verified_on: '2026-01-05', verification_source: 'Fictional record for the demo' });
}

const [ecm] = await query<{ id: string }>(`select id from o_program where agency_id = $1 and deleted_at is null and type = 'ecm' order by created_at limit 1`, [agency.id]);
const [provider] = await query<{ id: string }>(`select id from o_billing_provider where agency_id = $1 and deleted_at is null order by is_default desc nulls last, created_at limit 1`, [agency.id]);
// The demo billing provider needs a full (fictional) identity for electronic claims: tax ID and street address.
const [bp] = await query<{ id: string; tax_id: string | null; street: string | null; phone: string | null }>(`select id, tax_id, street, phone from o_billing_provider where id = $1`, [provider!.id]);
if (!bp!.tax_id || !bp!.street) await updateRecord(prep, 'billing_provider', bp!.id, { tax_id: bp!.tax_id || '990000001', street: bp!.street || '100 Demo Street', phone: bp!.phone || '8055550100', [SYSTEM]: true }, { system: true });
const plan = await make('payer', { name: 'ZZTEST Community Health Plan (fictional)', short_name: 'ZZTEST Plan', type: 'medi_cal_mcp', status: 'active', payer_id: 'ZZTEST1', edi_receiver_id: 'ZZTESTPLAN', claim_route: 'edi_837p', correction_method: 'electronic_replacement', notes: 'A fictional plan for trying the billing path. Its terms are invented and marked confirmed only so charges can flow.' });
await make('payer_coding_rule', { payer_id: plan.id, kind: 'no_npi', report_as: 'billing_only', effective_from: '2026-01-01', status: 'agency_policy', source: 'Demo billing policy (fictional)' });
const contract = await make('payer_contract', {
  name: 'ZZTEST plan ECM (fictional terms, confirmed for the demo)', payer_id: plan.id, program_id: ecm!.id, billing_provider_id: provider!.id, effective_from: '2026-01-01', unit_rule: 'per_15_any',
  filing_rule: 'months_after_service_month', filing_months: 6, reduction_tiers: [{ through: 9, reduce_percent: 25 }, { through: 12, reduce_percent: 50 }], auth_required: true, auth_exempt_outreach: true,
  claim_form: '837p', claim_grouping: 'member_month', terms_confirmed: true, correction_days: 30, dispute_days: 180, default_diagnosis: 'Z71.89',
});
const rates: Array<[string, string, string | null, string, boolean, boolean, number]> = [
  ['G9008', 'U1', null, 'clinical', false, false, 37.5], ['G9008', 'U1', 'GQ', 'clinical', true, false, 37.5], ['G9008', 'U8', null, 'clinical', false, true, 15], ['G9008', 'U8', 'GQ', 'clinical', true, true, 15],
  ['G9012', 'U2', null, 'non_clinical', false, false, 25], ['G9012', 'U2', 'GQ', 'non_clinical', true, false, 25], ['G9012', 'U8', null, 'non_clinical', false, true, 12.5], ['G9012', 'U8', 'GQ', 'non_clinical', true, true, 12.5],
];
for (const [code, m1, m2, cls, telehealth, outreach, amount] of rates) {
  await make('rate', { contract_id: contract.id, service_code: code, modifier_1: m1, modifier_2: m2, description: `${code} ${[m1, m2].filter(Boolean).join(' ')} (fictional rate)`, staff_classification: cls, payment_basis: 'per_unit', amount, effective_from: '2026-01-01', telehealth, outreach, contract_clause: 'Fictional rate for the demo' });
}

// Members on the fictional plan, verified for the months of service, enrolled, with approved authorizations.
const people = [['ZZTEST Gloria', 'Mendez', '1966-04-12', '97000001G'], ['ZZTEST Hiro', 'Tanaka', '1972-08-30', '97000002H'], ['ZZTEST Ines', 'Duarte', '1984-02-17', '97000003I'], ['ZZTEST Jon', 'Pike', '1959-12-05', '97000004J']] as const;
const members: Array<{ id: string; episode: string; auth: string }> = [];
for (const [i, [first, last, dob, cin]] of people.entries()) {
  const member = await make('member', { first_name: first, last_name: last, date_of_birth: dob, sex_at_birth: i % 2 ? 'M' : 'F', cin, status: 'active', street: `${100 + i} Demo Lane`, city: 'Santa Maria', state: 'CA', zip: '93454' });
  await make('coverage', { member_id: member.id, payer_id: plan.id, plan_name: 'ZZTEST Community Health Plan', member_number_text: cin, rank: 1, effective_date: '2026-01-01', status: 'active', last_verified_on: '2026-12-01', last_verified_result: 'Active' });
  const episode = await make('episode', { member_id: member.id, program_id: ecm!.id, payer_id: plan.id, stage: 'enrolled', engagement_status: 'accepted', engagement_status_date: '2026-09-15', enrolled_on: '2026-09-15', care_manager_id: careManager.user_id });
  const auth = i === 3 ? null : await make('authorization', { member_id: member.id, episode_id: episode.id, payer_id: plan.id, program_id: ecm!.id, type: 'initial', status: 'approved', plan_reference: `W${7000000 + i}`, start_date: '2026-09-15', end_date: '2027-03-14', units_authorized: 120, diagnosis_code: 'Z59.00' });
  // A check answers for its own date and the covered days before it, so each is dated after that month's services.
  for (const day of ['2026-10-31', '2026-11-30', '2026-12-15']) await make('eligibility_check', { member_id: member.id, payer_id: plan.id, service_date: day, coverage_start: '2026-01-01', coverage_end: '2026-12-31', active: true, status: 'active', run_at: `${day}T16:00:00Z`, headline: 'Active (fictional check)' });
  members.push({ id: member.id, episode: episode.id, auth: auth?.id ?? '' });
}

// Signed notes: each one becomes a charge by itself.
const note = (m: typeof members[number], author: { user_id: string }, date: string, minutes: number, method: string, pos: string) => make('note', {
  member_id: m.id, episode_id: m.episode, program_id: ecm!.id, type: 'care_coordination', service_date: date, duration_minutes: minutes, contact_method: method, place_of_service: pos, billable: true, diagnosis_code: 'Z59.00',
  author_id: author.user_id, status: 'signed', signed_by: author.user_id, signed_at: `${date}T20:00:00Z`, narrative: 'Fictional care coordination contact for the billing demo.',
});
const lineOf = async (noteId: string) => (await query<{ id: string }>(`select id from o_service_line where note_id = $1 and deleted_at is null`, [noteId]))[0]?.id;
const lines: string[][] = [[], [], [], []];
for (const [i, m] of members.entries()) {
  for (const [d, mins, method, pos, who] of [['2026-10-06', 40, 'in_person', '12', clinician], ['2026-10-20', 20, 'phone', '10', careManager], ['2026-11-04', 35, 'in_person', '12', careManager], ['2026-12-02', 25, 'phone', '10', clinician]] as const) {
    const n = await note(m, who, d, mins, method, pos);
    const id = await lineOf(n.id);
    if (id) lines[i]!.push(id);
  }
}

// Claims: October for every member is built, approved by a second person, batched and sent as production; November stays in
// the queue at different stages; December charges stay ready to bill. Member 4 has no authorization, so their charges hold.
const settingsBefore = (base.agency.settings?.billing ?? {}) as Record<string, unknown>;
await saveBillingSettings(prep, { edi: { senderId: 'ZZTESTSENDER', usageIndicator: 'P' } } as never);
// Claims leave only by an approved route: the administrator prepares it with its (fictional) evidence and the biller approves it.
const route = String((await addRoute(prep, { payer_id: String(plan.id), transaction: 'claims_out', route_type: 'direct_edi' })).id);
await saveRoute(prep, route, { owner_user_id: biller.user_id, backup_user_id: admin.user_id, enrollment_evidence: 'ZZTEST enrollment letter (fictional)', agreement_reference: 'ZZTEST agreement 1 (fictional)', test_evidence: 'ZZTEST test file accepted (fictional)', payer_identifiers: 'ZZTESTPLAN' });
for (const step of ONBOARDING) await setOnboardingStep(prep, route, { key: step.key, done: true, on: '2026-10-15', reference: 'ZZTEST record (fictional)' });
await approveRoute(approver, route);
const october = (await claims.buildClaims(prep, { payerId: plan.id, through: '2026-10-31' })).claims;
for (const c of october) await claims.approveClaim(approver, c.id, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' });
const batch = await claims.createBatch(approver, { claimIds: october.map((c) => c.id) });
await claims.transmitBatch(approver, batch.id, { reference: 'ZZTEST-UPLOAD-1' });
// The story is set in early November: the batch went out on 3 November, before the plan's acknowledgments (5 November) and payment.
await query(`update o_claim set submitted_at = '2026-11-03T17:00:00Z' where id = any($1::uuid[])`, [october.map((c) => c.id)]);
await query(`update o_claim_submission set created_at = '2026-11-03T17:00:00Z' where batch_record_id = $1`, [batch.id]).catch(() => undefined);
const subs = await query<{ claim_id: string; set_control: string }>(`select claim_id, set_control from o_claim_submission where batch_record_id = $1`, [batch.id]);
const numbers = new Map((await query<{ id: string; number: string }>(`select id, number from o_claim where id = any($1::uuid[])`, [october.map((c) => c.id)])).map((r) => [r.id, r.number]));
const d = '20261105';
// The number of lines a transaction has, from ST to SE: a file that states another number is refused.
const counted = (lines: string[]) => lines.map((l) => l.startsWith('SE*') ? `SE*${lines.filter((x) => !/^(ISA|GS|GE|IEA)\*/.test(x)).length}*0001~` : l);
const env = (kind: string, version: string, body: string[]) => [`ISA*00*          *00*          *ZZ*ZZTESTPLAN     *ZZ*ZZTESTSENDER   *261105*0900*^*00501*000000901*0*P*:~`, `GS*${kind}*ZZTESTPLAN*ZZTESTSENDER*${d}*0900*901*X*${version}~`, ...counted(body), 'GE*1*901~', 'IEA*1*000000901~'].join('\n');
await importEdi(prep, env('FA', '005010X231A1', ['ST*999*0001*005010X231A1~', `AK1*HC*${batch.group_control}*005010X222A1~`, ...subs.flatMap((s) => [`AK2*837*${s.set_control}*005010X222A1~`, 'IK5*A~']), `AK9*A*${subs.length}*${subs.length}*${subs.length}~`, `SE*${3 + subs.length * 2}*0001~`]));
await importEdi(prep, env('HN', '005010X214', ['ST*277*0001*005010X214~', `BHT*0085*08*ZZ1*${d}*0900*TH~`, 'HL*1**20*1~', 'NM1*PR*2*ZZTEST COMMUNITY HEALTH PLAN*****PI*ZZTEST1~', 'TRN*1*ZZBATCH~', `DTP*050*D8*${d}~`, `DTP*009*D8*${d}~`, 'HL*2*1*21*1~', 'NM1*41*2*HARBOR COMMUNITY CARE*****46*ZZTESTSENDER~', 'TRN*2*ZZ1~', `STC*A1:19*${d}*WQ*0~`, 'HL*3*2*19*1~', 'NM1*85*2*HARBOR COMMUNITY CARE*****XX*1234567893~',
  ...october.flatMap((c, i) => [`HL*${4 + i}*3*PT~`, 'NM1*QC*1*ZZTEST*MEMBER****MI*97000000~', `TRN*2*${numbers.get(c.id)}~`, `STC*A2:20*${d}*WQ*0~`, `REF*1K*ZZPCN${1000 + i}~`, 'DTP*472*RD8*20261001-20261031~']), 'SE*40*0001~']));

// The payment: member 1 paid in full, member 2 underpaid on one line, member 3 denied (no authorization on file at the plan).
const charge = async (id: string) => (await query<{ number: string; charge: number; units: number; service_code: string; modifier_1: string | null; modifier_2: string | null; service_date: string }>(`select number, charge::float, units::float, service_code, modifier_1, modifier_2, service_date::text from o_service_line where id = $1`, [id]))[0]!;
const paidClaims = october.filter((c) => [members[0]!.id, members[1]!.id, members[2]!.id].includes(String(c.member_id)));
const body: string[] = []; let total = 0;
for (const [k, c] of paidClaims.entries()) {
  const ls = (await query<{ id: string }>(`select id from o_service_line where claim_id = $1 order by service_date`, [c.id])).map((r) => r.id);
  const svc: string[] = []; let billed = 0; let paid = 0;
  for (const [j, id] of ls.entries()) {
    const l = await charge(id);
    const code = ['HC', l.service_code, l.modifier_1, l.modifier_2].filter(Boolean).join(':');
    billed += l.charge;
    if (k === 2) { svc.push(`SVC*${code}*${l.charge}*0**${l.units}~`, `DTM*472*${l.service_date.replace(/-/g, '')}~`, `CAS*CO*197*${l.charge}~`, `REF*6R*${l.number}~`); continue; }
    const pay = k === 1 && j === 0 ? Math.round(l.charge * 0.6 * 100) / 100 : l.charge;
    paid += pay;
    svc.push(`SVC*${code}*${l.charge}*${pay}**${l.units}~`, `DTM*472*${l.service_date.replace(/-/g, '')}~`, ...(pay < l.charge ? [`CAS*CO*45*${Math.round((l.charge - pay) * 100) / 100}~`] : []), `REF*6R*${l.number}~`);
  }
  total += paid;
  body.push(`CLP*${numbers.get(c.id)}*${k === 2 ? 4 : 1}*${billed}*${paid}*0*MC*ZZPCN${1000 + october.findIndex((x) => x.id === c.id)}*11*1~`, 'NM1*QC*1*ZZTEST*MEMBER****MI*97000000~', ...svc);
}
total = Math.round(total * 100) / 100;
const remit = await importEdi(prep, counted([`ISA*00*          *00*          *ZZ*ZZTESTPLAN     *ZZ*ZZTESTSENDER   *261201*0900*^*00501*000000902*0*P*:~`, 'GS*HP*ZZTESTPLAN*ZZTESTSENDER*20261201*0900*902*X*005010X221A1~', 'ST*835*0001~',
  `BPR*I*${total}*C*ACH*CCP*01*999999992*DA*123456*1953865941**01*999988880*DA*98765*20261201~`, 'TRN*1*ZZTESTEFT0001*1953865941~', 'DTM*405*20261130~', 'N1*PR*ZZTEST COMMUNITY HEALTH PLAN~', 'REF*2U*ZZTEST1~', 'N1*PE*HARBOR COMMUNITY CARE SERVICES*XX*1234567893~', 'LX*1~',
  ...body, `SE*${body.length + 10}*0001~`, 'GE*1*902~', 'IEA*1*000000902~']).join('\n'), { fileName: 'ZZTEST-835-demo.txt' });
const remitId = (remit.summary.remittances as Array<{ remittanceId: string }> | undefined)?.[0]?.remittanceId;
if (remitId) await recordDeposit(prep, remitId, { date: '2026-12-02', amount: total, reference: 'ZZTEST-BANK-1' });

// November: two claims built as drafts (one approved and waiting for a batch); December stays ready to bill.
const november = (await claims.buildClaims(prep, { payerId: plan.id, through: '2026-11-30' })).claims;
if (november[0]) await claims.approveClaim(approver, november[0].id, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' });
await saveBillingSettings(prep, { edi: { ...(settingsBefore.edi as object ?? {}), usageIndicator: 'T' } } as never);

console.log(`Fictional billing demo added: plan, ${rates.length} rates, ${members.length} members, ${lines.flat().length} charges, ${october.length} October claims sent (batch ${batch.number}) with 999, 277CA and an 835 of $${total.toFixed(2)}, ${november.length} November drafts.`);
await pool.end();
