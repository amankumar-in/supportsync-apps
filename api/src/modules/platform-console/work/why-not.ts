// "Why can't they see it?" for one staff account and one page, feature or right: the first true reason, who can change it and where. Nothing is decided here: every
// answer comes from the function the app itself asks when that person opens the page. Precedents: Salesforce's "Why can this user see this?" and AWS's IAM policy simulator.
import { query } from '../../../db/client.js';
import { inAgency } from '../../../db/scope.js';
import { dayIn } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { type AgencyRow, type Ctx, roleOfRow, rolesOfRow } from '../../../lib/context.js';
import { badRequest, notFound } from '../../../lib/errors.js';
import { usDay } from '../../../lib/words.js';
import { withoutOff } from '../../../platform/features.js';
import { specialPermissions } from '../../../platform/permissions.js';
import { allObjects, getObject } from '../../../platform/registry.js';
import { MORE_ROLES, reachOf } from '../../../platform/staff-roles.js';
import { WITHIN_SQL, type Within } from '../../../platform/within.js';
import { lockedUntil } from '../../../auth/passwords.js';
import { availability, featureList, type Step } from '../../setup/features.js';
import { systemCtxFor } from '../../workflow/store.js';
import { accessAfterClearance } from '../../workforce/clearance.js';
import { catalogEntry, checkEntitlement, entitlementsOf, MODULE_CATALOG } from '../entitlements.js';
import { closedInCompany, heldPermissions, holding, holdsMember, isCompanyAgency, moduleOfPermission } from '../holdings.js';
import { AI_FEATURES, flagOn, INSTEAD, listFlags, SWITCHES, switchedOff, type AiFeature, type SwitchKey } from '../switches.js';
import { SEAT_OUT } from '../usage.js';

export interface Topic { value: string; label: string; group: string }
/** `yes`: nothing we can see stops them. `limit`: they can open the page, and it may show only part of the records. */
export type WhyCode = 'account' | 'not_bought' | 'not_started' | 'ended' | 'status' | 'flag' | 'switch' | 'role' | 'agency_switch' | 'clearance' | 'not_live' | 'agreement' | 'limit' | 'yes';
export interface WhyAnswer { code: WhyCode; title: string; why: string; /** Who can change it. */ who: string | null; /** Where, in the console. */ to: { path: string; label: string } | null; /** What else is true, or what to try next. */ next: string[] }

/** Pages that everybody in the agency has are left out: nobody asks for them, and there is nothing to work out. */
const PAUSES = (Object.keys(SWITCHES) as SwitchKey[]).filter((k) => !['read_only', 'sign_ins', 'ai'].includes(k));
/** Everything a person can be asked about at this agency, from the app's own lists. */
export async function topicsOf(agency: AgencyRow): Promise<Topic[]> {
  const features = (await inAgency(agency.id, () => featureList(systemCtxFor(agency)))).features; const flags = (await listFlags() as Array<{ key: string; name: string; type: string; archived_at: Date | null }>).filter((f) => f.type === 'release' && !f.archived_at);
  const by = (a: Topic, b: Topic) => a.label.localeCompare(b.label);
  return [
    ...allObjects().filter((o) => !(isCompanyAgency(agency) && closedInCompany(o.key))).map((o) => ({ value: `page:${o.key}`, label: o.plural, group: 'Pages' })).sort(by),
    ...features.map((f) => ({ value: `feature:${f.key}`, label: f.name, group: 'Features' })).sort(by),
    ...MODULE_CATALOG.filter((m) => !m.neverGated).map((m) => ({ value: `module:${m.key}`, label: m.name, group: 'Modules' })).sort(by),
    ...PAUSES.map((k) => ({ value: `outside:${k}`, label: SWITCHES[k][0], group: 'What leaves SupportSync' })).sort(by),
    ...Object.entries(AI_FEATURES).map(([k, [name]]) => ({ value: `ai:${k}`, label: name, group: 'AI features' })).sort(by),
    ...flags.map((f) => ({ value: `flag:${f.key}`, label: f.name, group: 'New features' })).sort(by),
    ...specialPermissions.map((p) => ({ value: `right:${p.key}`, label: p.label, group: 'Single rights' })).sort(by),
  ];
}

interface Person { ctx: Ctx; status: string; seatOut: boolean; endsOn: string | null; within: Within | null; /** What the roles allow, before the package and the switches. */ byRole: Set<string>; names: string }
/** The same row and the same steps as when the person opens a page (lib/context.ts), without asking who is signed in. */
async function personIn(agencyId: string, userId: string): Promise<Person> {
  const [row] = await query<Record<string, unknown>>(`select u.name as u_name, u.email as u_email, m.id as m_id, m.role_id, m.status, r.key as r_key, r.name as r_name, r.record_access, r.permissions, r.based_on, m.access_ends_on::text as access_ends_on, ${MORE_ROLES}, ${WITHIN_SQL}, row_to_json(a) as agency, ${SEAT_OUT} as seat_out
      from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id join agency a on a.id = m.agency_id where m.agency_id = $1 and m.user_id = $2`, [agencyId, userId]);
  if (!row) throw notFound('Person'); const agency = row.agency as AgencyRow; const all = rolesOfRow(row, agency.timezone); const role = roleOfRow(row, all);
  const held = heldPermissions(agency, all.permissions, (await switchedOff('read_only', agencyId))?.message); withoutOff(agency, held.permissions, held.withheld); const { permissions } = await accessAfterClearance(agency, userId, held.permissions);
  const ctx: Ctx = { user: { id: userId, name: String(row.u_name), email: String(row.u_email) }, agency, membership: { id: String(row.m_id), role_id: String(row.role_id), team_id: null, title: null, credentials: null, preferences: {} }, role, permissions, withheld: held.withheld, can: (p) => permissions.has(p), ip: 'console', userAgent: 'console' };
  return { ctx, status: String(row.status), seatOut: row.seat_out === true, endsOn: row.access_ends_on as string | null, within: row.within as Within | null, byRole: new Set(all.permissions), names: all.roles.map((r) => r.name).join(', ') };
}

const AGENCY_ADMIN = 'An administrator of the agency'; const at = (id: string, tab?: string) => `/console/agencies/${id}${tab ? `?tab=${tab}` : ''}`;
const TRY = ['Have them check that the right agency is open, then sign out and in again.', 'If the page is there and something in it is missing, ask for the error number and look it up in System health.'];

/** The account itself, before any page: whoever cannot come in sees nothing. */
async function account(p: Person): Promise<WhyAnswer | null> {
  const id = p.ctx.agency.id; const today = dayIn(p.ctx.agency.timezone, now()); const say = (title: string, why: string, who: string, to: WhyAnswer['to'] = null): WhyAnswer => ({ code: 'account', title, why, who, to, next: [] });
  if (p.ctx.agency.status === 'closed') return say('The agency’s workspace is closed', 'Nobody can sign in to it.', 'An Operator who manages agencies', { path: at(id), label: 'Open the agency' });
  if (p.status === 'invited') return say('They have not accepted the invitation', 'The account works once they open the link and set their own password.', `${AGENCY_ADMIN}, or an Operator who manages agencies: send the invitation again`);
  if (p.status !== 'active') return say('Their account is turned off', 'The agency ended their access.', `${AGENCY_ADMIN}: Staff, the person, Access`);
  if (p.endsOn && p.endsOn < today) return say('Their access has ended', `The agency set ${usDay(p.endsOn)} as the last day.`, `${AGENCY_ADMIN}: Staff, the person, Access`);
  if (p.seatOut) return say('They have no seat', 'Their seat was given back, so they cannot come in.', AGENCY_ADMIN, { path: at(id, 'usage'), label: 'Open seats' });
  const locked = await lockedUntil(p.ctx.user.email); if (locked) return say('Their sign-in is locked', 'There were too many wrong passwords. It opens again by itself.', `${AGENCY_ADMIN}, or an Operator who manages agencies: unlock sign-in`);
  return null;
}

/** The package and the state of the agency, for a module. An ended module can still be read for a while, so only `absent` hides anything. */
function bought(agency: AgencyRow, module: string): WhyAnswer | null {
  const h = holding(agency, module); if (h !== 'absent') return null; const a = checkEntitlement(agency, module); if (a.allowed) return null; const name = catalogEntry(module)?.name ?? 'This module'; const grant = entitlementsOf(agency)?.modules[module];
  const base = { who: 'An Operator who changes packages', to: { path: at(agency.id, 'package'), label: 'Open the package' }, next: [] };
  if (a.reason === 'not_started') return { code: 'not_started', title: `${name} has not started yet`, why: grant?.from ? `It starts on ${usDay(grant.from)}.` : 'It starts on a later day.', ...base };
  if (a.reason === 'ended') return { code: 'ended', title: `${name} has ended`, why: grant?.to ? `The last day was ${usDay(grant.to)}, and the days for reading are over.` : 'The days for reading are over.', ...base };
  return { code: 'not_bought', title: `The agency does not have ${name}`, why: 'It is not in the agency’s package.', ...base };
}
/** What stays open of a module that ended, as a line beside another answer. */
const ending = (agency: AgencyRow, module: string): string[] => { const h = holding(agency, module); return h === 'read_only' ? [`${catalogEntry(module)?.name ?? 'This module'} has ended: its records can be read, not changed.`] : h === 'closing' ? [`${catalogEntry(module)?.name ?? 'This module'} has ended: open work can be finished, nothing new can start.`] : []; };

const switchAnswer = (message: string): WhyAnswer => ({ code: 'switch', title: 'It is switched off right now', why: message, who: 'An Operator who changes flags and off switches', to: { path: '/console/controls', label: 'Open off switches' }, next: [] });
const roleAnswer = (p: Person): WhyAnswer => ({ code: 'role', title: 'Their role does not allow it', why: `Role: ${p.names}.`, who: `${AGENCY_ADMIN}: Admin, Roles and permissions. SupportSync does not change roles inside an agency`, to: null, next: [] });
const clearanceAnswer = (): WhyAnswer => ({ code: 'clearance', title: 'They are not cleared to work with members yet', why: 'The agency holds member records back until every staff requirement is met.', who: 'HR at the agency: the staff page shows what is missing', to: null, next: [] });

/** The rest of the way for something that one of these permissions opens. `object`: the record type of the page, for how far they see in it. */
async function through(p: Person, permissions: string[], object: string | null): Promise<WhyAnswer> {
  const { agency } = p.ctx; const id = agency.id; const module = moduleOfPermission(permissions[0]!); const no = bought(agency, module); if (no) return no;
  // Asked for the permission by itself, whatever the role says, so that a role is not blamed for what the agency's state took away.
  const readOnly = (await switchedOff('read_only', id))?.message ?? null; const held = heldPermissions(agency, permissions, readOnly); const why = held.withheld.get(permissions[0]!);
  if (!held.permissions.size && why) return why.code === 'switched_off' ? switchAnswer(why.message) : why.code === 'suspended' ? { code: 'status', title: agency.status === 'read_only' ? 'The agency can only read right now' : 'The agency is suspended', why: 'Its status takes this away from everybody.', who: 'An Operator who manages agencies', to: { path: at(id), label: 'Open the agency' }, next: [] } : { code: 'not_bought', title: 'The agency does not have this', why: isCompanyAgency(agency) ? 'The sales workspace holds no member information.' : 'It is not in the agency’s package.', who: 'An Operator who changes packages', to: { path: at(id, 'package'), label: 'Open the package' }, next: [] };
  const mine = permissions.filter((k) => p.byRole.has(k)); if (!mine.length) return roleAnswer(p);
  const now_ = new Set(mine.filter((k) => held.permissions.has(k))); const withheld = new Map(held.withheld); withoutOff(agency, now_, withheld); if (!now_.size) return { code: 'agency_switch', title: 'The agency turned it off', why: 'It is off in the agency’s own list of features.', who: `${AGENCY_ADMIN}: Admin, Features`, to: null, next: [] };
  if (!mine.some((k) => p.ctx.can(k))) return clearanceAnswer();
  const paused: string[] = []; for (const k of PAUSES) if (INSTEAD[k].permission?.some((x) => permissions.includes(x))) { const off = await switchedOff(k, id); if (off) paused.push(off.message); }
  const beside = [...(agency.status === 'read_only' || agency.status === 'suspended' ? [`The agency is ${agency.status === 'suspended' ? 'suspended' : 'read-only'}: they can read, not change.`] : []), ...ending(agency, module), ...paused, ...(readOnly ? [readOnly] : [])];
  if (object && getObject(object)) {
    const reach = p.within ? 'within' : reachOf(p.ctx, object);
    // Never whether such a record exists: only that a page can hold back some.
    if (reach !== 'all') return { code: 'limit', title: 'They can open the page, but not every record', why: { own: 'Their role shows only records that are theirs.', team: 'Their role shows only records of their team.', within: 'They are held to some programs or sites.' }[reach], who: `${AGENCY_ADMIN}: the role, or Access on the staff page`, to: null, next: [...beside, ...(holdsMember(object) ? ['A record with a restricted tag can stay hidden too. SupportSync cannot see whether there is one.'] : [])] };
    return yes(p, [...beside, ...(holdsMember(object) ? ['A record with a restricted tag can stay hidden from them. SupportSync cannot see whether there is one.'] : [])]);
  }
  return yes(p, beside);
}
function yes(_p: Person, beside: string[] = []): WhyAnswer { return { code: 'yes', title: 'They should see it', why: 'The package, the switches, their role and their clearance all allow it.', who: null, to: null, next: [...beside, ...TRY] }; }

const STEP: Record<Step, (p: Person, words: string) => WhyAnswer> = {
  off_switch: (_p, words) => switchAnswer(words), package: (p, words) => ({ code: 'not_bought', title: 'The agency does not have it now', why: words, who: 'An Operator who changes packages', to: { path: at(p.ctx.agency.id, 'package'), label: 'Open the package' }, next: [] }),
  agreement: (p, words) => ({ code: 'agreement', title: 'An agreement or license is missing', why: words, who: 'An Operator who manages agencies', to: { path: at(p.ctx.agency.id, 'sending'), label: 'Open sending' }, next: [] }),
  go_live: (p, words) => ({ code: 'not_live', title: 'The program or health plan is not live', why: words, who: 'An Operator who switches production on', to: { path: at(p.ctx.agency.id, 'plans'), label: 'Open health plans' }, next: [] }),
  role: (p) => roleAnswer(p), agency: (_p, words) => ({ code: 'agency_switch', title: 'The agency turned it off', why: words, who: `${AGENCY_ADMIN}: Admin, Features`, to: null, next: [] }),
};

/** Modules that are sold for one health plan and program work only where that one has come far enough (entitlements.ts says how far). */
const CELL: Record<string, string> = { 'forms.plan_pack': 'level >= 2', 'route.electronic': `production = 'on'` };

/** The first true reason, in the order in which the app itself asks. */
export async function whyNot(agencyId: string, userId: string, topic: string): Promise<WhyAnswer> {
  const p = await personIn(agencyId, userId); const [kind, key] = [topic.slice(0, topic.indexOf(':')), topic.slice(topic.indexOf(':') + 1)]; const { agency } = p.ctx; const unknown = () => badRequest('Choose a page or feature from the list.');
  const known = kind === 'page' ? Boolean(getObject(key)) : (await topicsOf(agency)).some((t) => t.value === topic); if (!known) throw unknown();
  const first = await account(p); if (first) return first;
  if (kind === 'page') return through(p, [`${key}.view`], key);
  if (kind === 'right') return through(p, [key], null);
  if (kind === 'outside') { const k = key as SwitchKey; const permissions = INSTEAD[k].permission ?? []; const no = permissions.length ? bought(agency, moduleOfPermission(permissions[0]!)) : null; if (no) return no; const off = await switchedOff(k, agencyId); return off ? switchAnswer(off.message) : permissions.length ? through(p, permissions, null) : yes(p); }
  if (kind === 'ai') { const no = bought(agency, 'assistant'); if (no) return no; const off = await switchedOff('ai', agencyId, key as AiFeature); if (off) return switchAnswer(off.message); return byStep(p, await inAgency(agencyId, () => availability(p.ctx, 'assistant'))); }
  // The app asks for a flag with the person and their main role, as here (platform/routes.ts).
  if (kind === 'flag') return (await flagOn(key, { agencyId, userId, role: p.ctx.role.key })) ? yes(p) : { code: 'flag', title: 'It is not released to them yet', why: 'The feature comes out step by step, and its flag is off for this person.', who: 'An Operator who changes flags and off switches', to: { path: '/console/controls?tab=flags', label: 'Open flags' }, next: [] };
  if (kind === 'feature') { const a = byStep(p, await inAgency(agencyId, () => availability(p.ctx, key))); return a.code === 'role' && !(await cleared(p)) ? clearanceAnswer() : a; }
  if (kind === 'module') {
    const no = bought(agency, key); if (no) return no; const pause = key === 'assistant' ? await switchedOff('ai', agencyId, 'assistant') : key === 'telehealth' ? await switchedOff('video', agencyId) : null; if (pause) return switchAnswer(pause.message);
    if (CELL[key]) return (await query(`select 1 from pc_cell where agency_id = $1 and ${CELL[key]} limit 1`, [agencyId])).length ? yes(p, ending(agency, key)) : STEP.go_live(p, 'No health plan and program of this agency has come far enough for it.');
    const views = [...allObjects().map((o) => `${o.key}.view`), ...specialPermissions.map((s) => s.key)].filter((x) => moduleOfPermission(x) === key); return views.length ? through(p, views, null) : yes(p, ending(agency, key));
  }
  throw unknown();
}
const byStep = (p: Person, a: { on: boolean; stopped_by: Step | null; message: string | null }): WhyAnswer => (a.on || !a.stopped_by ? yes(p) : STEP[a.stopped_by](p, a.message ?? ''));
/** Whether clearance leaves this person everything their role gives. */
const cleared = async (p: Person): Promise<boolean> => (await accessAfterClearance(p.ctx.agency, p.ctx.user.id, new Set(p.byRole))).notCleared === null;
