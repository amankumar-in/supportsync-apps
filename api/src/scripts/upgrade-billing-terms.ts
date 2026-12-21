// One-time upgrade of demonstration billing terms that earlier seeds got wrong. Safe to run again.
// CenCal Health's public billing page: original claims are due within six months following the month of service;
// claims received in months 7–9 are paid at 75%, months 10–12 at 50%, and later ones are denied.
// Earlier seeds stored "180 days from the date of service". Only unconfirmed terms are changed: a contract an agency
// has checked against its signed agreement is left alone. Open charges are checked again so their "file by" dates move.
// Usage: tsx --env-file-if-exists=.env src/scripts/upgrade-billing-terms.ts   (node dist/scripts/upgrade-billing-terms.js in production)
import '../objects/index.js';
import { pool, query } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { syncObjectTables } from '../platform/ddl.js';
import { updateRecord } from '../platform/engine.js';
import { recheckWhere } from '../modules/billing/lines.js';
import { systemCtx } from '../modules/workflow/store.js';

await runMigrations();
await syncObjectTables();

const tiers = [{ through: 9, reduce_percent: 25 }, { through: 12, reduce_percent: 50 }];
const contracts = await query<{ id: string; agency_id: string; name: string; payer_id: string }>(
  `select c.id, c.agency_id, c.name, c.payer_id from o_payer_contract c join o_payer p on p.id = c.payer_id and p.deleted_at is null
    where c.deleted_at is null and p.payer_id = '95386' and coalesce(c.terms_confirmed, false) = false and c.filing_rule is null`,
);
for (const c of contracts) {
  const ctx = await systemCtx(c.agency_id);
  await updateRecord(ctx, 'payer_contract', c.id, { filing_rule: 'months_after_service_month', filing_months: 6, reduction_tiers: tiers, timely_filing_days: null, [Symbol.for('supportsync.system_write')]: true }, { system: true });
  const [payer] = await query<{ id: string; timely_filing_days: number | null }>(`select id, timely_filing_days from o_payer where id = $1`, [c.payer_id]);
  if (payer && Number(payer.timely_filing_days) === 180) await updateRecord(ctx, 'payer', payer.id, { timely_filing_days: null, [Symbol.for('supportsync.system_write')]: true }, { system: true });
  const result = await recheckWhere(ctx, `t.contract_id = $2 and t.status in ('ready', 'held', 'encounter_only') and t.claim_id is null`, [c.id]);
  console.log(`Contract "${c.name}": six months after the month of service, 25% less in months 7–9, 50% less in months 10–12. ${result.checked} open charges checked again.`);
}
// Dispute and appeal rules. CenCal's public pages: corrections and disputes within six months of the remittance date;
// appeal within 90 days of the action; a dispute is acknowledged in 15 business days and resolved in 45. These are
// research defaults, not a contract: they go only onto contracts still marked unconfirmed, and the fictional demo
// contracts, and only where nothing is entered. The follow-up screen says the dates are unconfirmed.
const SYS = Symbol.for('supportsync.system_write');
const open = await query<{ id: string; agency_id: string; name: string }>(
  `select c.id, c.agency_id, c.name from o_payer_contract c join o_payer p on p.id = c.payer_id and p.deleted_at is null
    where c.deleted_at is null and c.appeal_days is null and c.dispute_months is null
      and ((p.payer_id = '95386' and coalesce(c.terms_confirmed, false) = false) or c.name like '%(fictional%' or p.name like '%(fictional)%')`);
for (const c of open) {
  await updateRecord(await systemCtx(c.agency_id), 'payer_contract', c.id, { correction_months: 6, correction_days: null, dispute_months: 6, dispute_days: null, appeal_days: 90, dispute_ack_business_days: 15, dispute_decision_business_days: 45, [SYS]: true }, { system: true });
  console.log(`Contract "${c.name}": corrections and disputes within 6 months of the remittance, appeal within 90 days, acknowledgment in 15 business days, decision in 45.`);
}
// Open denials and underpayments with no date get the nearest last day their contract now gives.
const { ways } = await import('../modules/billing/denials.js');
const undated = await query<{ id: string; agency_id: string; type: string; claim_id: string; service_line_id: string | null; received_on: string | null }>(
  `select w.id, w.agency_id, w.type, w.claim_id, w.service_line_id, to_char(w.received_on, 'YYYY-MM-DD') as received_on from o_work_item w
    where w.deleted_at is null and w.status in ('open', 'working') and w.deadline is null and w.type in ('denial', 'underpayment') and not exists (select 1 from denial_step s where s.work_item_id = w.id)`);
let dated = 0;
for (const w of undated) {
  const ctx = await systemCtx(w.agency_id);
  const found = (await ways(ctx, w, [])).ways.filter((x) => x.deadline && (w.type === 'denial' || x.key !== 'correct')).sort((a, b) => a.deadline!.localeCompare(b.deadline!))[0];
  if (!found) continue;
  await updateRecord(ctx, 'work_item', w.id, { deadline: found.deadline, deadline_basis: `${found.label}: ${found.basis}`, [SYS]: true }, { system: true });
  dated += 1;
}
if (dated) console.log(`${dated} open follow-up item(s) given the date to act by from their contract.`);
// The demonstration billing provider was seeded with a 5-digit ZIP; electronic claims need ZIP+4. Only the fictional demo provider is touched.
const demo = await query<{ id: string; agency_id: string }>(`select id, agency_id from o_billing_provider where deleted_at is null and legal_name like '%(fictional)%' and length(regexp_replace(coalesce(zip, ''), '\\D', '', 'g')) = 5`);
for (const p of demo) await updateRecord(await systemCtx(p.agency_id), 'billing_provider', p.id, { zip: '93454-0001', [Symbol.for('supportsync.system_write')]: true }, { system: true });
if (demo.length) console.log(`${demo.length} fictional demo billing provider(s) given a ZIP+4.`);
// Demo staff with a clinical license or a CHW certificate get their staff type, so their notes can be coded.
const typed = await query(`update membership m set preferences = m.preferences || jsonb_build_object('staff_classification', case when m.credentials in ('LCSW', 'LMFT') then 'clinical' else 'non_clinical' end)
  from "user" u where u.id = m.user_id and u.email like '%@demo.supportsync.test' and m.credentials in ('LCSW', 'LMFT', 'CHW') and coalesce(m.preferences->>'staff_classification', '') = '' returning m.id`);
if (typed.length) console.log(`${typed.length} demo staff member(s) given their staff type.`);
if (!contracts.length) console.log('No unconfirmed CenCal contract still uses the old 180-day rule; nothing to do.');
// File-by dates stored under an older rule are recalculated for every agency, and replaced or voided claims carry no balance.
const { refreshFilingDeadlines, recomputeClaim } = await import('../modules/billing/claims.js');
for (const a of await query<{ id: string }>(`select id from agency`)) {
  const actx = await systemCtx(a.id);
  const r = await refreshFilingDeadlines(actx);
  for (const c of await query<{ id: string }>(`select id from o_claim where agency_id = $1 and deleted_at is null and status in ('superseded', 'voided') and coalesce(balance, 0) <> 0`, [a.id])) await recomputeClaim(actx, c.id);
  if (r.charges) console.log(`Agency ${a.id}: ${r.charges} file-by dates recalculated on ${r.claims} claims.`);
}
await pool.end();
