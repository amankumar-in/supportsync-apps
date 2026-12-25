// Off switches and flags. An off switch stops one kind of outside work at once, for one agency or for all, with a reason; a flag lets a
// new feature out step by step. Neither can touch the rules that protect people: there is no switch for them.
// Precedents: LaunchDarkly (flags with owner, targeting and a removal date), PagerDuty and Statuspage (what is off, since when, why).
import { query, queryAs } from '../../db/client.js';
import { DEFAULT_ZONE, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest, conflict, HttpError, notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { consoleAudit, type Operator } from './access.js';
import { planById, programByKey } from './registry.js';

registerDdl(
  `create table if not exists pc_switch (id uuid primary key default gen_random_uuid(), key text not null, agency_id uuid references agency(id) on delete cascade, reason text not null, on_at timestamptz not null, on_by_name text not null, off_at timestamptz, off_by_name text, off_reason text)`,
  // One AI feature, and one health plan and program of an agency, can be switched off without the rest (TELE-252).
  `alter table pc_switch add column if not exists feature text, add column if not exists plan_id text, add column if not exists program text`,
  // The agency's own choice, made in Admin, stands beside ours and is ended only by the agency (PLAT-261).
  `alter table pc_switch add column if not exists own boolean not null default false`,
  `drop index if exists pc_switch_on_idx, pc_switch_one_idx`,
  `create unique index if not exists pc_switch_each_idx on pc_switch (key, coalesce(agency_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(feature, ''), coalesce(plan_id, ''), coalesce(program, ''), own) where off_at is null`,
  // “Write with AI” was a setting of its own before; an agency that had turned it off keeps it off.
  `insert into pc_switch (key, agency_id, feature, reason, on_at, on_by_name, own) select 'ai', id, 'writing', 'Turned off by the agency', updated_at, 'Earlier setting', true from agency where settings->'ai'->>'buttons' = 'false' on conflict do nothing`,
  `update agency set settings = settings #- '{ai,buttons}' where settings->'ai' ? 'buttons'`,
  `create table if not exists pc_flag (key text primary key, name text not null, description text, type text not null, owner_name text not null, on_for_all boolean not null default false, percent integer not null default 0, remove_by date, created_at timestamptz not null, created_by_name text not null, archived_at timestamptz)`,
  `create table if not exists pc_flag_rule (flag text not null references pc_flag(key) on delete cascade, scope text not null, value text not null, is_on boolean not null, primary key (flag, scope, value))`,
);

export const SWITCHES = {
  texting: ['Texting', 'Text messages are paused'], email: ['Email', 'Emails are paused'], ai: ['AI features', 'AI features are paused'], exports: ['List and report exports', 'Exports are paused'], sign_ins: ['New sign-ins', 'New sign-ins are paused'],
  eligibility: ['Eligibility checks', 'Electronic eligibility checks are paused'], claims: ['Claims', 'Sending claims is paused'], plan_files: ['Plan files', 'Sending files to health plans is paused'], immunizations: ['Immunization registry', 'Reports to the immunization registry are paused'],
  fax: ['Fax', 'Faxes are paused'], prescribing: ['Electronic prescribing', 'Electronic prescribing is paused'], calls: ['Phone calls', 'Calls from the agency line are paused'], video: ['Video visits', 'Video visits are paused'], calendars: ['Outside calendars', 'Outside calendars are paused'], webhooks: ['Webhooks', 'Webhooks are paused'],
  identity: ['Identity checks', 'Online identity checks are paused'], seal: ['Document seals', 'Digital seals are paused'], read_only: ['Read-only mode', 'SupportSync is read-only for now'],
} as const;
export type SwitchKey = keyof typeof SWITCHES;
/** The parts of AI features that can be switched off one by one. */
export const AI_FEATURES = {
  assistant: ['Assistant', 'The assistant is paused'], writing: ['Write with AI and summaries', 'Writing with AI is paused'], drafts: ['Prepared drafts', 'Prepared drafts are paused'],
  notes: ['Notes from sessions', 'AI notes are paused'], transcripts: ['Transcripts', 'Transcripts are paused'], captions: ['Captions', 'Captions are paused'],
  // The word check (crisis/words.ts) goes on without it.
  danger: ['Check for danger in messages', 'Reading messages for danger is paused'],
} as const;
export type AiFeature = keyof typeof AI_FEATURES;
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
  identity: { say: 'Use another way to check who signs.', permission: ['document.view'] }, seal: { say: 'People can sign. Signed copies get their seal when it is back on.', permission: ['document.view'] },
  read_only: { say: 'You can open records. Changes are not saved.' },
};
/** What is off for this agency now. */
export async function offNow(agencyId: string): Promise<Array<{ key: SwitchKey; message: string }>> {
  const keys = [...new Set((await state()).on.filter((s) => s.agency_id === null || s.agency_id === agencyId).map((s) => s.key))].filter((k) => k in SWITCHES);
  return Promise.all(keys.map(async (key) => ({ key, message: (await switchedOff(key, agencyId))!.message })));
}
/** Rules that protect people. No flag, package, setting or switch may be named for one of them. */
export const PROTECTED = ['authorization', 'audit', 'sensitive_segregation', 'minor_consent', 'out_of_state', 'safety_hold', 'confidential_address', 'part2', 'consent', 'records_request', 'break_glass', 'legal_hold', 'staff_signature'];

interface On { key: SwitchKey; agency_id: string | null; reason: string; feature: AiFeature | null; plan_id: string | null; program: string | null; own: boolean }
/** How long an answer is kept in memory. A change is felt everywhere within this time, and at once on the server that made it. */
export const FRESH_MS = 15_000;
let cache: { at: number; on: On[]; flags: Map<string, FlagState> } | null = null;
interface FlagState { type: string; on_for_all: boolean; percent: number; rules: Array<{ scope: string; value: string; is_on: boolean }> }
export const forgetSwitches = () => { cache = null; };
async function state() {
  if (cache && Date.now() - cache.at < FRESH_MS) return cache; const [on, flags, rules] = await Promise.all([queryAs<On>('controls', `select key, agency_id, reason, feature, plan_id, program, own from pc_switch where off_at is null`), queryAs<{ key: string; type: string; on_for_all: boolean; percent: number }>('controls', `select key, type, on_for_all, percent from pc_flag where archived_at is null`), queryAs<{ flag: string; scope: string; value: string; is_on: boolean }>('controls', `select * from pc_flag_rule`)]);
  // After a backup was brought back the switch is as old as the backup: the server's own setting starts it read-only (docs/setup/recovery.md).
  if (process.env.READ_ONLY === 'on') on.push({ key: 'read_only', agency_id: null, reason: 'Set on the server', feature: null, plan_id: null, program: null, own: false });
  cache = { at: Date.now(), on, flags: new Map(flags.map((f) => [f.key, { ...f, rules: rules.filter((r) => r.flag === f.key) }])) }; return cache;
}
const words = (s: On): string => s.own ? `${AI_FEATURES[s.feature!][1].replace(/paused$/, 'turned off')} by your agency${s.plan_id ? ' for this health plan and program' : ''}.` : `${s.feature ? AI_FEATURES[s.feature][1] : SWITCHES[s.key][1]}: ${s.reason}`;
/** The switch that is on for this agency, or for everyone. With a feature, one that is only for that feature counts too. A switch for one health plan and program is asked for with `cellSwitches`. */
export async function switchedOff(key: SwitchKey, agencyId: string | null, feature?: AiFeature): Promise<{ message: string } | null> { const hit = (await state()).on.find((s) => s.key === key && (s.agency_id === null || s.agency_id === agencyId) && !s.plan_id && (!s.feature || s.feature === feature)); return hit ? { message: words(hit) } : null; }
/** The health plans and programs of this agency for which it is off. */
export async function cellSwitches(key: SwitchKey, agencyId: string, feature?: AiFeature): Promise<Array<{ plan_id: string; program: string; message: string }>> { return (await state()).on.filter((s) => s.key === key && s.agency_id === agencyId && s.plan_id && (!s.feature || s.feature === feature)).map((s) => ({ plan_id: s.plan_id!, program: s.program!, message: words(s) })); }
export async function assertNotOff(key: SwitchKey, agencyId: string | null): Promise<void> { const off = await switchedOff(key, agencyId); if (off) throw new HttpError(503, 'switched_off', off.message); }

const share = (text: string) => { let h = 0; for (const c of text) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 100; };
export interface Who { agencyId: string; userId?: string; role?: string; cell?: string }
/** Whether a feature behind a flag is out for this person. An unknown flag is off. The most exact rule decides: person, role, cell, agency, then the share. */
export async function flagOn(key: string, who: Who): Promise<boolean> {
  const f = (await state()).flags.get(key); if (!f) return false; const rule = (scope: string, value?: string) => (value ? f.rules.find((r) => r.scope === scope && r.value === value)?.is_on : undefined);
  return rule('user', who.userId) ?? rule('role', who.role) ?? rule('cell', who.cell) ?? rule('agency', who.agencyId) ?? (f.on_for_all || share(`${key}:${who.agencyId}`) < f.percent);
}
export async function assertReleased(key: string, who: Who): Promise<void> { if (!(await flagOn(key, who))) throw new HttpError(404, 'not_released', 'This feature is not available yet.'); }

/** The release flags that are on for this person, as `release.<key>` beside their permissions: new behavior ships behind one, and the web asks `can('release.<key>')` (NFR-230). */
export async function releasedFor(who: Who): Promise<string[]> {
  const out: string[] = []; for (const [key, f] of (await state()).flags) if (f.type === 'release' && await flagOn(key, who)) out.push(`release.${key}`); return out;
}

// ---------- Changing them ----------

export async function setSwitch(o: Operator, key: SwitchKey, input: { agencyId: string | null; on: boolean; reason: string; feature?: AiFeature | null; cell?: { plan_id: string; program: string } | null }): Promise<void> {
  const reason = input.reason.trim(); if (reason.length < 3) throw badRequest('Reason is required.'); const [agency] = input.agencyId ? await query<{ name: string }>(`select name from agency where id = $1`, [input.agencyId]) : []; if (input.agencyId && !agency) throw notFound('Agency');
  const feature = input.feature ?? null; const cell = input.cell ?? null; if ((feature || cell) && key !== 'ai') throw badRequest('Only AI features can be turned off one by one.'); if (cell && !input.agencyId) throw badRequest('Choose the agency first.');
  const plan = cell ? planById(cell.plan_id) : null; const program = cell ? programByKey(cell.program) : null; if (cell && (!plan || !program)) throw badRequest('Choose a health plan and program from the list.');
  const name = feature ? AI_FEATURES[feature][0] : SWITCHES[key][0]; const where = `${agency?.name ?? 'all agencies'}${cell ? `, ${plan!.shortName}, ${program!.name}` : ''}`; const which = [key, input.agencyId, feature, cell?.plan_id ?? null, cell?.program ?? null];
  if (input.on) { const rows = await query(`insert into pc_switch (key, agency_id, feature, plan_id, program, reason, on_at, on_by_name) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing returning 1`, [...which, reason, now(), o.user.name]); if (!rows.length) throw conflict(`${name} is already off.`); }
  else { const rows = await query(`update pc_switch set off_at = $6, off_by_name = $7, off_reason = $8 where key = $1 and agency_id is not distinct from $2 and feature is not distinct from $3 and plan_id is not distinct from $4 and program is not distinct from $5 and not own and off_at is null returning 1`, [...which, now(), o.user.name, reason]); if (!rows.length) throw conflict(`${name} is not off.`); }
  forgetSwitches(); await consoleAudit(o, { action: input.on ? 'switch.off' : 'switch.on', area: 'switches', agencyId: input.agencyId, target: [key, feature, cell?.plan_id, cell?.program].filter(Boolean).join(':'), summary: `${name} turned ${input.on ? 'off' : 'back on'} for ${where}.`, reason, agencySummary: input.agencyId ? `SupportSync turned ${name.toLowerCase().replace(/\bai\b/g, 'AI')} ${input.on ? 'off' : 'back on'}${cell ? ` for ${plan!.shortName}, ${program!.name}` : ''}: ${reason}` : null });
}
/** What the agency itself turned off among the AI features, and what SupportSync did, for its settings page. */
export async function aiSwitchesOf(agencyId: string): Promise<Array<{ feature: AiFeature | null; plan_id: string | null; program: string | null; own: boolean; reason: string }>> { return (await state()).on.filter((s) => s.key === 'ai' && (s.agency_id === null || s.agency_id === agencyId)).map(({ feature, plan_id, program, own, reason }) => ({ feature, plan_id, program, own, reason })); }
/** The agency turns one AI feature off, wholly or for some of its health plans and programs, or on again. Our own switches stay as they are. */
export async function setOwnAiSwitch(agencyId: string, by: string, feature: AiFeature, off: boolean, cells: Array<{ plan_id: string; program: string }>): Promise<void> {
  const want = off ? [{ plan_id: null, program: null }] : cells; await query(`update pc_switch set off_at = $3, off_by_name = $4 where agency_id = $1 and feature = $2 and key = 'ai' and own and off_at is null and not (coalesce(plan_id, '') || ':' || coalesce(program, '') = any($5::text[]))`, [agencyId, feature, now(), by, want.map((w) => `${w.plan_id ?? ''}:${w.program ?? ''}`)]);
  for (const w of want) await query(`insert into pc_switch (key, agency_id, feature, plan_id, program, reason, on_at, on_by_name, own) values ('ai',$1,$2,$3,$4,'Turned off by the agency',$5,$6,true) on conflict do nothing`, [agencyId, feature, w.plan_id, w.program, now(), by]);
  forgetSwitches();
}
export const listSwitches = () => query<{ id: string; key: string; feature: string | null; plan_id: string | null; program: string | null; agency_id: string | null; agency: string | null; reason: string; on_at: Date; on_by_name: string; off_at: Date | null; off_by_name: string | null; off_reason: string | null; own: boolean }>(`select s.*, a.name as agency from pc_switch s left join agency a on a.id = s.agency_id order by s.off_at is not null, s.on_at desc limit 500`);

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
