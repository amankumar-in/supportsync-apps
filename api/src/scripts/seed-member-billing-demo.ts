// Adds one fictional member who is NOT on Medi-Cal to the demonstration agency, with a private plan and three charges,
// so member billing (self-pay, copay, receipts, the till) can be shown. Demo members are otherwise all Medi-Cal, and a
// Medi-Cal member can never be billed. Everything is marked ZZTEST. It does not switch member billing on.
// Safe to run again, also after seed-client-tour.ts gave these records ordinary names: it adds nothing when the member exists. It touches the demonstration agency only.
// Usage: tsx --env-file-if-exists=.env src/scripts/seed-member-billing-demo.ts   (node dist/scripts/seed-member-billing-demo.js in production)
import '../db/as-script.js';
import '../objects/index.js';
import '../objects/clinical.js';
import '../modules/workforce/objects-people.js';
import '../modules/billing/index.js';
import { pool, query } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { syncObjectTables } from '../platform/ddl.js';
import { createRecord } from '../platform/engine.js';
import { createCharge } from '../modules/billing/lines.js';
import { today } from '../modules/billing/store.js';
import { ctxForUser } from '../modules/reports/store.js';
import { systemCtx } from '../modules/workflow/store.js';

const SYSTEM = Symbol.for('supportsync.system_write');
await runMigrations();
await syncObjectTables();
const slug = process.env.SEED_AGENCY_SLUG ?? 'demo-agency';
const [agency] = await query<{ id: string }>(`select id from agency where slug = $1`, [slug]);
if (!agency) { console.log(`No agency ${slug}; run the demo seed first.`); await pool.end(); process.exit(0); }
const ctx = await systemCtx(agency.id);
const make = (object: string, data: Record<string, unknown>) => createRecord(ctx, object, { ...data, [SYSTEM]: true }, { system: true });
const [existingPayer] = await query<{ id: string }>(`select id from o_payer where agency_id = $1 and deleted_at is null and name in ('ZZTEST Private Plan', 'Shoreline Private Plan')`, [agency.id]);
const payer = existingPayer ?? await make('payer', { name: 'ZZTEST Private Plan', short_name: 'ZZPrivate', type: 'commercial', status: 'active' });
const [existingProgram] = await query<{ id: string }>(`select id from o_program where agency_id = $1 and deleted_at is null and name in ('ZZTEST Counseling (private pay)', 'Counseling (private pay)')`, [agency.id]);
const program = existingProgram ?? await make('program', { name: 'ZZTEST Counseling (private pay)', code: 'ZZCOUNSEL', type: 'other', status: 'active' });
const [existingMember] = await query<{ id: string; number: string }>(`select id, number from o_member where agency_id = $1 and deleted_at is null and ((last_name = 'Selfpay' and first_name = 'ZZTEST Bruno') or (last_name = 'Keller' and first_name = 'Bruno'))`, [agency.id]);
const member = existingMember ?? await make('member', { first_name: 'ZZTEST Bruno', last_name: 'Selfpay', date_of_birth: '1970-05-02', sex_at_birth: 'M', status: 'active', street: '5 Sample Road', city: 'Santa Maria', state: 'CA', zip: '93454', phone: '8055550142', ok_text: true });
if (!existingMember) await make('coverage', { member_id: member.id, payer_id: payer.id, member_number_text: 'ZZPRIV0001', effective_date: `${today(ctx).slice(0, 4)}-01-01`, rank: 1, status: 'active' });
// The code these charges use (a public HCPCS code), if the agency's code library does not have it yet.
const [code] = await query(`select 1 from o_service_code where agency_id = $1 and deleted_at is null and code = 'H0004' and coalesce(modifier_1, '') = ''`, [agency.id]);
if (!code) await make('service_code', { code: 'H0004', name: 'Behavioral health counseling and therapy', description: 'Behavioral health counseling and therapy, per 15 minutes', program_type: 'other', unit_basis: 'per 15 min', status: 'active', source: 'HCPCS Level II' });
const [charges] = await query<{ n: number }>(`select count(*)::int as n from o_service_line where agency_id = $1 and deleted_at is null and member_id = $2`, [agency.id, member.id]);
if (charges!.n > 0) { console.log(`${member.number} already has charges; nothing added.`); await pool.end(); process.exit(0); }
const day = today(ctx);
const back = (days: number) => new Date(Date.parse(`${day}T12:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
// Charges are entered as a real person of the agency (its first administrator), as they would be on the screen.
const [admin] = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key = 'agency_admin' order by m.created_at limit 1`, [agency.id]);
const asAdmin = admin ? await ctxForUser(agency.id, admin.user_id) : null;
if (!asAdmin) { console.log('No administrator in the demonstration agency; no charges were added.'); await pool.end(); process.exit(0); }
for (const [days, amount] of [[40, 80], [12, 80], [3, 80]] as const) {
  await createCharge(asAdmin, { member_id: String(member.id), service_date: back(days), service_code: 'H0004', units: 1, payer_id: String(payer.id), program_id: String(program.id), place_of_service: '11', diagnoses: ['Z71.9'], charge: amount });
}
console.log(`Added ${member.number} (fictional, not on Medi-Cal) with a private plan and three charges.`);
await pool.end();
