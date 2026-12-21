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
