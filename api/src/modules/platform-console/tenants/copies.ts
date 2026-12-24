// Test copies: an agency's own setup with fictional records, where it can try a change to fields, layouts or workflows and then carry it over.
// Only configuration travels, both ways, as a pack that is compared first. Precedent: Salesforce developer sandboxes (create, refresh, deploy).
// Not offered on a screen or by a route (decision of the owner, Dec 23, 2026): only the reset of demo, trial and practice agencies is in use.
import { operatorWork } from '../../../db/scope.js';
import { query } from '../../../db/client.js';
import { DEFAULT_ZONE, dayIn } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { badRequest } from '../../../lib/errors.js';
import { registerDdl } from '../../../platform/ddl.js';
import { consoleAudit, type Operator } from '../access.js';
import { SECTION_KEYS } from '../packs/safety.js';
import { exportFromAgency, installIntoAgency } from '../packs/store.js';
import { loadAgency, patchPlatformInfo, platformInfo } from '../tenant-info.js';
import { provisionAgency, resetDemo, type Provisioned } from './provision.js';

registerDdl(`create table if not exists pc_copy (agency_id uuid primary key references agency(id) on delete cascade, source_id uuid not null references agency(id) on delete cascade, pack_id uuid not null, refreshed_at timestamptz not null, refreshed_by_name text not null, reset_on date)`);
const packOf = async (o: Operator, id: string, packId: string | null = null) => { const a = await loadAgency(id); return exportFromAgency(o, { agencyId: id, sections: [...SECTION_KEYS], packId, ...(packId ? {} : { name: `Setup of ${a.name}` }), notes: 'For a test copy' }); };

export const copiesOf = (agencyId: string) => query<{ id: string; name: string; status: string; refreshed_at: Date; refreshed_by_name: string }>(`select a.id, a.name, a.status, c.refreshed_at, c.refreshed_by_name from pc_copy c join agency a on a.id = c.agency_id where c.source_id = $1 order by a.name`, [agencyId]);
/** The people chosen sign in to the copy with the account they have, in the role of the same name. */
export async function makeTestCopy(...input: Parameters<typeof runMakeTestCopy>) { return operatorWork('set-up', () => runMakeTestCopy(...input)); }
async function runMakeTestCopy(o: Operator, agencyId: string, input: { name: string; slug: string; staff: string[]; endsOn?: string | null }): Promise<Provisioned> {
  const source = await loadAgency(agencyId); const info = platformInfo(source); if (info.company) throw badRequest('This is SupportSync’s own workspace.'); if (info.copyOf) throw badRequest('This agency is already a test copy.'); const people = await query<{ user_id: string; key: string }>(`select m.user_id, r.key from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and m.user_id = any($2)`, [agencyId, input.staff]); if (people.length !== new Set(input.staff).size) throw badRequest('Choose people who currently work at this agency.');
  const pack = await packOf(o, agencyId); const held = source.settings.entitlements as { packageKey?: string } | undefined; const made = await provisionAgency({ name: input.name, slug: input.slug, kind: 'practice', timezone: source.timezone, packageKey: held?.packageKey ?? 'full', endsOn: input.endsOn ?? null, demoRecords: true, onboarding: false, setupPackId: pack.pack.id, copyOf: agencyId }, o);
  if (held) await query(`update agency set settings = jsonb_set(settings, '{entitlements}', $2::jsonb) where id = $1`, [made.id, JSON.stringify(held)]); for (const p of people) await query(`insert into membership (agency_id, user_id, role_id, status, created_at, updated_at) select $1, $2, r.id, 'active', $4, $4 from role r where r.agency_id = $1 and r.key = $3 on conflict do nothing`, [made.id, p.user_id, p.key, now()]);
  await query(`insert into pc_copy (agency_id, source_id, pack_id, refreshed_at, refreshed_by_name) values ($1,$2,$3,$4,$5)`, [made.id, agencyId, pack.pack.id, now(), o.user.name]); await consoleAudit(o, { action: 'copy.create', area: 'tenants', agencyId, target: made.id, summary: `Test copy "${made.name}" of ${source.name} was created.`, agencySummary: `SupportSync made a test copy of your setup, "${made.name}". No member, document or message was copied.` }); return made;
}
async function copyRow(id: string) { const [c] = await query<{ source_id: string; pack_id: string; reset_on: string | null }>(`select source_id, pack_id, reset_on::text from pc_copy where agency_id = $1`, [id]); if (!c) throw badRequest('This agency is not a test copy.'); return c; }
/** Takes the setup of the source again. What was changed in the copy and exists in the source is set back to the source; what exists only in the copy stays. */
export async function refreshTestCopy(...input: Parameters<typeof runRefreshTestCopy>) { return operatorWork('set-up', () => runRefreshTestCopy(...input)); }
async function runRefreshTestCopy(o: Operator, copyId: string, records: boolean) {
  const c = await copyRow(copyId); const copy = await loadAgency(copyId); const pack = await packOf(o, c.source_id, c.pack_id); const r = await installIntoAgency(o, c.pack_id, { agencyId: copyId, confirm: true }); if (records) await resetDemo(copyId, copy.name, o); await query(`update pc_copy set refreshed_at = $2, refreshed_by_name = $3 where agency_id = $1`, [copyId, now(), o.user.name]); await consoleAudit(o, { action: 'copy.refresh', area: 'tenants', agencyId: copyId, target: c.source_id, summary: `The test copy "${copy.name}" was refreshed from version ${pack.version} of the setup.`, agencySummary: 'SupportSync refreshed this test copy from the agency’s setup.' }); return { version: pack.version, applied: r.applied ?? 0, skipped: r.skipped ?? [] };
}
export async function setNightlyReset(o: Operator, agencyId: string, on: boolean): Promise<void> {
  const a = await loadAgency(agencyId); const i = platformInfo(a); if (!['demo', 'trial', 'practice'].includes(i.kind) || i.company) throw badRequest('Only a demo, trial or practice agency can be reset.'); await patchPlatformInfo(agencyId, { resetNightly: on }); await consoleAudit(o, { action: 'tenant.nightly', area: 'tenants', agencyId, summary: `The nightly reset of ${a.name} was turned ${on ? 'on' : 'off'}.`, agencySummary: `The fictional records are ${on ? 'restored every night' : 'no longer restored every night'}.` });
}
/** Between midnight and 5 in the morning, once a day for each agency that asked for it. */
export async function nightlyResets(): Promise<number> {
  const at = now(); const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: DEFAULT_ZONE, hour: 'numeric', hourCycle: 'h23' }).format(at)); if (hour >= 5) return 0; const today = dayIn(DEFAULT_ZONE, at); let n = 0; const system = { user: { id: 'system', name: 'SupportSync', email: '' }, ip: '' } as unknown as Operator;
  for (const a of await query<{ id: string; name: string }>(`select id, name from agency where settings->'platform'->>'resetNightly' = 'true' and status = 'active' and coalesce(settings->'platform'->>'resetOn', '') < $1`, [today])) { await query(`update agency set settings = jsonb_set(settings, '{platform,resetOn}', to_jsonb($2::text)) where id = $1`, [a.id, today]); try { await resetDemo(a.id, a.name, system); n++; } catch (e) { console.error('Nightly reset failed', a.id, (e as Error).message); } } return n;
}
