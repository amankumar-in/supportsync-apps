// Off switches and flags. An off switch stops one kind of outside work at once, for one agency or for all, with a reason; a flag lets a
// new feature out step by step. Neither can touch the rules that protect people: there is no switch for them.
// Precedents: LaunchDarkly (flags with owner, targeting and a removal date), PagerDuty and Statuspage (what is off, since when, why).
import { query, queryAs } from '../../db/client.js';
import { DEFAULT_ZONE, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest, conflict, HttpError, notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { consoleAudit, type Operator } from './access.js';

registerDdl(
  `create table if not exists pc_switch (id uuid primary key default gen_random_uuid(), key text not null, agency_id uuid references agency(id) on delete cascade, reason text not null, on_at timestamptz not null, on_by_name text not null, off_at timestamptz, off_by_name text, off_reason text)`,
  `create unique index if not exists pc_switch_on_idx on pc_switch (key, coalesce(agency_id, '00000000-0000-0000-0000-000000000000'::uuid)) where off_at is null`,
  `create table if not exists pc_flag (key text primary key, name text not null, description text, type text not null, owner_name text not null, on_for_all boolean not null default false, percent integer not null default 0, remove_by date, created_at timestamptz not null, created_by_name text not null, archived_at timestamptz)`,
  `create table if not exists pc_flag_rule (flag text not null references pc_flag(key) on delete cascade, scope text not null, value text not null, is_on boolean not null, primary key (flag, scope, value))`,
);

export const SWITCHES = {
  texting: ['Texting', 'Text messages are paused'], email: ['Email', 'Emails are paused'], ai: ['AI features', 'AI features are paused'], exports: ['List and report exports', 'Exports are paused'], sign_ins: ['New sign-ins', 'New sign-ins are paused'],
  eligibility: ['Eligibility checks', 'Electronic eligibility checks are paused'], claims: ['Claims', 'Sending claims is paused'], plan_files: ['Plan files', 'Sending files to health plans is paused'], immunizations: ['Immunization registry', 'Reports to the immunization registry are paused'],
  fax: ['Fax', 'Faxes are paused'], prescribing: ['Electronic prescribing', 'Electronic prescribing is paused'], calls: ['Phone calls', 'Calls from the agency line are paused'], video: ['Video visits', 'Video visits are paused'], calendars: ['Outside calendars', 'Outside calendars are paused'], webhooks: ['Webhooks', 'Webhooks are paused'], read_only: ['Read-only mode', 'SupportSync is read-only for now'],
} as const;
export type SwitchKey = keyof typeof SWITCHES;
export const FLAG_TYPES = { release: 'Release', operations: 'Operations', experiment: 'Experiment', permission: 'Permission' } as const;
export const FLAG_SCOPES = { agency: 'Agency', cell: 'Health plan and program', role: 'Role', user: 'Person' } as const;
/** What staff do while it is off, and who needs to know. Without `permission` everybody does. */
export const INSTEAD: Record<SwitchKey, { say: string; permission?: string[]; to?: { label: string; path: string } }> = {
  texting: { say: 'Texts wait and go out when it is back on. Call the member if it is urgent.', permission: ['conversation.view'] }, email: { say: 'Emails wait and go out when it is back on. Call if it is urgent.', permission: ['conversation.view'] },
  ai: { say: 'Write notes and drafts yourself.' }, exports: { say: 'Try again when it is back on.', permission: ['data.export'] }, sign_ins: { say: 'People who are signed in can go on working.', permission: ['setup.users'] },
  eligibility: { say: 'Check with the payer and record the result.', permission: ['eligibility.run'], to: { label: 'Eligibility', path: '/eligibility' } }, claims: { say: 'Claims stay ready. Use the payer’s portal for one that cannot wait.', permission: ['claim.view'], to: { label: 'Claims', path: '/billing/claims' } },
  plan_files: { say: 'Files stay ready. Use the plan’s portal for one that is due.', permission: ['exchange_file.view'], to: { label: 'Plan files', path: '/exchange' } }, immunizations: { say: 'Reports wait and go out when it is back on.', permission: ['immunization.view'] },
  fax: { say: 'Send from your fax machine and record it on the document.', permission: ['document_send.create'] }, prescribing: { say: 'Print the prescription or call the pharmacy.', permission: ['rx.prepare', 'rx.prescribe'] }, calls: { say: 'Call from your own phone and record the call.', permission: ['calendar_event.view'] },
  video: { say: 'Hold the visit by phone or in person.', permission: ['calendar_event.view'] }, calendars: { say: 'Use the calendar in SupportSync.', permission: ['calendar_event.view'] }, webhooks: { say: 'Calls to other systems wait and go out when it is back on.', permission: ['automation.build'] },
  read_only: { say: 'You can open records. Changes are not saved.' },
};
/** What is off for this agency now. */
export async function offNow(agencyId: string): Promise<Array<{ key: SwitchKey; message: string }>> {
  const keys = [...new Set((await state()).on.filter((s) => s.agency_id === null || s.agency_id === agencyId).map((s) => s.key))].filter((k) => k in SWITCHES);
  return Promise.all(keys.map(async (key) => ({ key, message: (await switchedOff(key, agencyId))!.message })));
}
/** Rules that protect people. No flag, package, setting or switch may be named for one of them. */
export const PROTECTED = ['authorization', 'audit', 'sensitive_segregation', 'minor_consent', 'out_of_state', 'safety_hold', 'confidential_address', 'part2', 'consent', 'records_request', 'break_glass', 'legal_hold', 'staff_signature'];

interface On { key: SwitchKey; agency_id: string | null; reason: string }
/** How long an answer is kept in memory. A change is felt everywhere within this time, and at once on the server that made it. */
export const FRESH_MS = 15_000;
let cache: { at: number; on: On[]; flags: Map<string, FlagState> } | null = null;
interface FlagState { on_for_all: boolean; percent: number; rules: Array<{ scope: string; value: string; is_on: boolean }> }
export const forgetSwitches = () => { cache = null; };
async function state() {
  if (cache && Date.now() - cache.at < FRESH_MS) return cache; const [on, flags, rules] = await Promise.all([queryAs<On>('controls', `select key, agency_id, reason from pc_switch where off_at is null`), queryAs<{ key: string; on_for_all: boolean; percent: number }>('controls', `select key, on_for_all, percent from pc_flag where archived_at is null`), queryAs<{ flag: string; scope: string; value: string; is_on: boolean }>('controls', `select * from pc_flag_rule`)]);
  cache = { at: Date.now(), on, flags: new Map(flags.map((f) => [f.key, { ...f, rules: rules.filter((r) => r.flag === f.key) }])) }; return cache;
}
/** The switch that is on for this agency, or for everyone. */
export async function switchedOff(key: SwitchKey, agencyId: string | null): Promise<{ message: string } | null> { const hit = (await state()).on.find((s) => s.key === key && (s.agency_id === null || s.agency_id === agencyId)); return hit ? { message: `${SWITCHES[key][1]}: ${hit.reason}` } : null; }
export async function assertNotOff(key: SwitchKey, agencyId: string | null): Promise<void> { const off = await switchedOff(key, agencyId); if (off) throw new HttpError(503, 'switched_off', off.message); }

const share = (text: string) => { let h = 0; for (const c of text) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 100; };
export interface Who { agencyId: string; userId?: string; role?: string; cell?: string }
/** Whether a feature behind a flag is out for this person. An unknown flag is off. The most exact rule decides: person, role, cell, agency, then the share. */
export async function flagOn(key: string, who: Who): Promise<boolean> {
  const f = (await state()).flags.get(key); if (!f) return false; const rule = (scope: string, value?: string) => (value ? f.rules.find((r) => r.scope === scope && r.value === value)?.is_on : undefined);
  return rule('user', who.userId) ?? rule('role', who.role) ?? rule('cell', who.cell) ?? rule('agency', who.agencyId) ?? (f.on_for_all || share(`${key}:${who.agencyId}`) < f.percent);
}
export async function assertReleased(key: string, who: Who): Promise<void> { if (!(await flagOn(key, who))) throw new HttpError(404, 'not_released', 'This feature is not available yet.'); }

// ---------- Changing them ----------

export async function setSwitch(o: Operator, key: SwitchKey, input: { agencyId: string | null; on: boolean; reason: string }): Promise<void> {
  const reason = input.reason.trim(); if (reason.length < 3) throw badRequest('Reason is required.'); const [agency] = input.agencyId ? await query<{ name: string }>(`select name from agency where id = $1`, [input.agencyId]) : []; if (input.agencyId && !agency) throw notFound('Agency'); const name = SWITCHES[key][0];
  if (input.on) { const rows = await query(`insert into pc_switch (key, agency_id, reason, on_at, on_by_name) values ($1,$2,$3,$4,$5) on conflict do nothing returning 1`, [key, input.agencyId, reason, now(), o.user.name]); if (!rows.length) throw conflict(`${name} is already off.`); }
  else { const rows = await query(`update pc_switch set off_at = $3, off_by_name = $4, off_reason = $5 where key = $1 and agency_id is not distinct from $2 and off_at is null returning 1`, [key, input.agencyId, now(), o.user.name, reason]); if (!rows.length) throw conflict(`${name} is not off.`); }
  forgetSwitches(); await consoleAudit(o, { action: input.on ? 'switch.off' : 'switch.on', area: 'switches', agencyId: input.agencyId, target: key, summary: `${name} turned ${input.on ? 'off' : 'back on'} for ${agency?.name ?? 'all agencies'}.`, reason, agencySummary: input.agencyId ? `SupportSync turned ${name.toLowerCase()} ${input.on ? 'off' : 'back on'}: ${reason}` : null });
}
export const listSwitches = () => query<{ id: string; key: string; agency_id: string | null; agency: string | null; reason: string; on_at: Date; on_by_name: string; off_at: Date | null; off_by_name: string | null; off_reason: string | null }>(`select s.*, a.name as agency from pc_switch s left join agency a on a.id = s.agency_id order by s.off_at is not null, s.on_at desc limit 500`);

export interface FlagInput { name: string; description?: string | null; type: keyof typeof FLAG_TYPES; owner_name: string; on_for_all: boolean; percent: number; remove_by?: string | null; rules: Array<{ scope: keyof typeof FLAG_SCOPES; value: string; is_on: boolean }> }
export async function saveFlag(o: Operator, key: string, input: FlagInput, fresh: boolean): Promise<void> {
  if (!/^[a-z][a-z0-9_.]{2,60}$/.test(key)) throw badRequest('Key: use small letters, digits, dots and underscores.'); if (PROTECTED.some((p) => key.replace(/[.]/g, '_').includes(p))) throw badRequest('This rule protects people and can’t have a flag.'); if (input.type === 'release' && !input.remove_by) throw badRequest('A release flag needs a removal date.');
  const before = await flagRow(key); if (fresh && before) throw conflict('A flag with this key already exists.'); if (!fresh && !before) throw notFound('Flag');
  await query(`insert into pc_flag (key, name, description, type, owner_name, on_for_all, percent, remove_by, created_at, created_by_name) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict (key) do update set name = excluded.name, description = excluded.description, type = excluded.type, owner_name = excluded.owner_name, on_for_all = excluded.on_for_all, percent = excluded.percent, remove_by = excluded.remove_by`, [key, input.name.trim(), input.description?.trim() || null, input.type, input.owner_name.trim(), input.on_for_all, input.percent, input.remove_by ?? null, now(), o.user.name]);
  await query(`delete from pc_flag_rule where flag = $1`, [key]); for (const r of input.rules) await query(`insert into pc_flag_rule (flag, scope, value, is_on) values ($1,$2,$3,$4) on conflict (flag, scope, value) do update set is_on = excluded.is_on`, [key, r.scope, r.value, r.is_on]);
  forgetSwitches(); await consoleAudit(o, { action: fresh ? 'flag.create' : 'flag.change', area: 'flags', target: key, summary: `${fresh ? 'Created' : 'Changed'} the flag ${input.name.trim()}.`, before, after: { ...input } });
}
const flagRow = async (key: string) => { const [f] = await query<Record<string, unknown>>(`select *, (select coalesce(jsonb_agg(jsonb_build_object('scope', r.scope, 'value', r.value, 'is_on', r.is_on)), '[]') from pc_flag_rule r where r.flag = f.key) as rules from pc_flag f where key = $1`, [key]); return f ?? null; };
export async function archiveFlag(o: Operator, key: string): Promise<void> { const rows = await query<{ name: string }>(`update pc_flag set archived_at = $2 where key = $1 and archived_at is null returning name`, [key, now()]); if (!rows[0]) throw notFound('Flag'); forgetSwitches(); await consoleAudit(o, { action: 'flag.archive', area: 'flags', target: key, summary: `Archived the flag ${rows[0].name}.` }); }
export const listFlags = () => query(`select f.*, f.type = 'release' and f.remove_by < $1::date and f.archived_at is null as late, (select coalesce(jsonb_agg(jsonb_build_object('scope', r.scope, 'value', r.value, 'is_on', r.is_on) order by r.scope, r.value), '[]') from pc_flag_rule r where r.flag = f.key) as rules from pc_flag f order by f.archived_at is not null, f.name`, [dayIn(DEFAULT_ZONE)]);
