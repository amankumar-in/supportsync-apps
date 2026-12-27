// Completes the demonstration agency's set-up so a new fictional case can be followed from the plan's file to a paid
// claim: the agency's own identifiers and address, a staff type for the demo administrator, and amounts on the demo
// plan contract. Everything it writes is fictional and says so. The amounts are NOT the plan's rates: the contract
// stays "terms not confirmed", and the real rates are entered from the signed contract before real use.
// It only fills what is empty, so it is safe to run again, and it touches the demonstration agency only.
// Usage: tsx --env-file-if-exists=.env src/scripts/seed-demo-setup.ts   (node dist/scripts/seed-demo-setup.js in production)
import '../db/as-script.js';
import '../objects/index.js';
import { demoSeeded, markDemoSeeded } from './demo-seeded.js';
import { ensureDemoMember } from './demo-member.js';
import '../objects/clinical.js';
import '../modules/workforce/objects-people.js';
import '../modules/billing/index.js';
import { pool, query } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { now } from '../lib/clock.js';
import { syncObjectTables } from '../platform/ddl.js';
import '../platform/sensitive.js';
import { updateRecord } from '../platform/engine.js';
import { systemCtx } from '../modules/workflow/store.js';

const SYSTEM = Symbol.for('supportsync.system_write');
const slug = process.env.SEED_AGENCY_SLUG ?? 'demo-agency';
if (await demoSeeded(slug)) { await ensureDemoMember(slug); await pool.end(); process.exit(0); }
await runMigrations();
await syncObjectTables();

const [agency] = await query<{ id: string; name: string; legal_name: string | null; npi: string | null; tax_id: string | null; phone: string | null; address: Record<string, string> | null }>(`select id, name, legal_name, npi, tax_id, phone, address from agency where slug = $1`, [slug]);
if (!agency) { console.log(`No agency ${slug}; run the demo seed first.`); await pool.end(); process.exit(0); }
const done: string[] = [];

// 1. The agency's own identity, the same fictional one as its billing provider (an electronic claim needs all of it).
const [provider] = await query<{ id: string; npi: string | null; tax_id: string | null; street: string | null; city: string | null; state: string | null; zip: string | null; phone: string | null }>(
  `select id, npi, tax_id, street, city, state, zip, phone from o_billing_provider where agency_id = $1 and deleted_at is null order by is_default desc nulls last, created_at limit 1`, [agency.id]);
const ctx = await systemCtx(agency.id);
if (provider && (!provider.tax_id || !provider.street)) {
  await updateRecord(ctx, 'billing_provider', provider.id, { tax_id: provider.tax_id || '990000001', street: provider.street || '100 Demo Street', phone: provider.phone || '8055550100', [SYSTEM]: true }, { system: true });
  done.push('billing provider tax ID and address (fictional)');
}
const address = agency.address && agency.address.street ? agency.address : { street: provider?.street || '100 Demo Street', city: provider?.city || 'Santa Maria', state: provider?.state || 'CA', zip: (provider?.zip || '93454').slice(0, 5) };
if (!agency.npi || !agency.tax_id || !agency.address?.street || !agency.phone) {
  await query(`update agency set npi = coalesce(nullif(npi, ''), $2), tax_id = coalesce(nullif(tax_id, ''), $3), phone = coalesce(nullif(phone, ''), $4), address = $5, updated_at = $6 where id = $1`,
    [agency.id, provider?.npi || '1234567893', provider?.tax_id || '990000001', provider?.phone || '8055550100', JSON.stringify(address), now()]);
  done.push('agency NPI, tax ID, phone and address (fictional)');
}

// 2. The demo administrator signs notes in walk-throughs, so they need a staff type: without one no code can be chosen.
const typed = await query(`update o_staff_profile p set staff_classification = 'non_clinical' from membership m, role r
   where m.agency_id = p.agency_id and m.user_id = p.user_id and r.id = m.role_id and p.agency_id = $1 and p.deleted_at is null and coalesce(r.based_on, r.key) = 'agency_admin' and p.staff_classification is null returning p.id`, [agency.id]);
if (typed.length) done.push(`staff type "non-clinical" for ${typed.length} administrator(s) with none`);

// 3. Amounts on the demo plan contract, in the way the plan's guide says it pays: one case rate per member per calendar
//    month for ECM services, and a one-time case rate per member per outreach authorization. Fictional amounts.
const CLAUSE = 'ZZTEST fictional amount for the demo only. Not the plan’s rate: enter the rate from the signed contract before real use.';
const rates = await query<{ id: string; service_code: string; outreach: boolean | null; staff_classification: string | null; amount: number | null }>(
  `select r.id, r.service_code, r.outreach, r.staff_classification, r.amount from o_rate r join o_payer_contract c on c.id = r.contract_id join o_payer p on p.id = c.payer_id
    where r.agency_id = $1 and r.deleted_at is null and c.deleted_at is null and p.payer_id = '95386' and coalesce(c.terms_confirmed, false) = false and coalesce(r.amount, 0) = 0`, [agency.id]);
for (const rate of rates) {
  const amount = rate.outreach ? 150 : rate.staff_classification === 'clinical' ? 420 : 380;
  await updateRecord(ctx, 'rate', rate.id, { amount, payment_basis: rate.outreach ? 'case_rate_authorization' : 'case_rate_month', contract_clause: CLAUSE, [SYSTEM]: true }, { system: true });
}
if (rates.length) done.push(`${rates.length} fictional amounts on the demo plan contract (monthly case rate for services, one-time case rate for outreach)`);

// 4. Who may open records with a sensitive tag in the demo. An example only: a real agency starts with no approval, and its privacy officer decides.
const APPROVED: Record<string, string[]> = { clinician: ['part2', 'mental_health', 'hiv', 'minor_consent', 'sensitive_service'], care_manager: ['mental_health'] };
let approvals = 0;
// The demo shows Part 2 mode as well. Its people are fictional, so the mode needs no clause (modules/security/part2-mode.ts).
const mode = await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{compliance}', coalesce(settings->'compliance', '{}'::jsonb) || '{"part2_mode": true}'::jsonb) where id = $1 and settings->'compliance'->>'part2_mode' is null returning id`, [agency.id]);
if (mode.length) done.push('Part 2 mode');
for (const [role, tags] of Object.entries(APPROVED)) for (const tag of tags) approvals += (await query(
  `insert into tag_approval (agency_id, tag, role_id, approved, note, decided_by, decided_by_name, decided_at) select $1, $2, id, true, 'Example for the demo agency only', 'demo', 'Demo data', $4 from role where agency_id = $1 and key = $3
   and not exists (select 1 from tag_approval t where t.agency_id = $1 and t.tag = $2 and t.role_id = role.id) returning id`, [agency.id, tag, role, now()])).length;
if (approvals) done.push(`${approvals} example approvals to open sensitive records`);

await markDemoSeeded(agency.id);
console.log(done.length ? `Demo set-up completed: ${done.join('; ')}.` : 'The demo set-up was already complete; nothing to do.');
await ensureDemoMember(slug);
await pool.end();
