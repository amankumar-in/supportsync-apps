// Today: what waits for this Operator from the parts of the console that were there before it, the morning brief, and the search of the console.
// Each source reads what its own page reads and opens that page; nothing is settled here. Precedents: Linear's inbox, Stripe's "Things to do", and the command menu of both.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../../../db/client.js';
import { across } from '../../../db/scope.js';
import { addDays, dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { badRequest, logFailure } from '../../../lib/errors.js';
import { every } from '../../../lib/jobs.js';
import { count, longDay } from '../../../lib/words.js';
import { registerDdl } from '../../../platform/ddl.js';
import { button, mailIn } from '../../messaging/mail.js';
import { list as planForms } from '../../planforms/library/work.js';
import { listRules } from '../../planforms/selection.js';
import { publicBaseUrl } from '../../scheduling/access.js';
import { listsInUse } from '../../workforce/exclusions/flag.js';
import { consoleAudit, OPERATOR_KEYS, requireOperator, type Operator } from '../access.js';
import { listBarriers } from '../barriers.js';
import { entitlementsOf } from '../entitlements.js';
import { isOpen } from '../onboarding/template.js';
import { listIncidents } from '../operations.js';
import { listPacks } from '../packs/store.js';
import { listProcessors } from '../processors.js';
import { listCellRequests, listCells } from '../readiness/cells.js';
import { openItems } from '../readiness/assign.js';
import { PLANS } from '../registry.js';
import { nameOfRequest } from '../setup-requests.js';
import { nameOf, papersProblem, stateOf, type Papers } from '../support-access.js';
import { platformInfo } from '../tenant-info.js';
import { certificateBlocks, listDeletions } from '../tenants/deletion.js';
import { listRequests } from '../tenants/requests.js';
import { jobs } from '../upkeep.js';
import { places } from './profile-places.js';
import { addWaiting, groupByDay, mayAny, waitingFor, type Waiting, type WaitingGroup } from './waiting.js';

registerDdl(`create table if not exists pc_today (user_id text primary key, seen text[] not null default '{}', brief_mail boolean not null default false, brief_on date)`);
const today = () => dayIn(DEFAULT_ZONE); const DAY = 86_400_000;
const everyAgency = (o: Operator): boolean => !o.scopeAgencyId;
const clock = (at: Date | string) => new Date(at).toLocaleTimeString('en-US', { timeZone: DEFAULT_ZONE, hour: 'numeric', minute: '2-digit' });
const names = async (ids: Array<string | null | undefined>): Promise<Map<string, string>> => new Map((await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [ids.filter(Boolean)])).map((u) => [u.id, u.name]));

// ---------- What waits ----------
// Upkeep and accessibility reports open alerts too. They have a source of their own here with the due date and the page, so their alerts are left out.
addWaiting('alerts', { label: 'Health alerts', needs: 'operations.manage', read: async (o) => (!everyAgency(o) ? [] : (await query<{ id: string; title: string; severity: number; agency_id: string | null; agency: string | null; first_at: Date; assignee_id: string | null; assignee: string | null }>(
  `select x.id, x.title, x.severity, x.agency_id, a.name as agency, x.first_at, x.assignee_id, u.name as assignee from pc_alert x left join agency a on a.id = x.agency_id left join "user" u on u.id = x.assignee_id where x.state <> 'closed' and x.key !~ '^(upkeep:|exclusion_|barriers_)' order by x.severity, x.first_at`)).map((a): Waiting => (
  { key: `alert:${a.id}`, group: 'now', title: a.title, why: a.severity === 1 ? 'Critical alert' : a.severity === 2 ? 'Major alert' : 'Minor alert', to: '/console/health', agencyId: a.agency_id, agency: a.agency, since: a.first_at, ownerId: a.assignee_id, owner: a.assignee, tone: a.severity === 1 ? 'bad' : a.severity === 2 ? 'warn' : null }))) });

addWaiting('requests', { label: 'Requests for a new agency', needs: 'tenants.manage', read: async (o) => (!everyAgency(o) ? [] : (await listRequests({ status: 'open' })).map((r): Waiting => (
  { key: `request:${r.id}`, group: 'now', title: r.kind === 'agency' ? 'A won sale waits for its agency' : 'A demo agency was requested', to: `/console/agencies/new?request=${r.id}`, agency: r.organization ?? r.opportunity_name, since: r.requested_at }))) });

addWaiting('setup-requests', { label: 'Requests from agencies', needs: 'entitlements.edit|readiness.manage', read: async (o) => {
  const day = today(); const rows = await query<{ id: string; number: number; area: string; agency_id: string; agency: string; state: string; planned_on: string | null; asked_at: Date; last: string | null }>(`select s.id, s.number, s.area, s.agency_id, a.name as agency, s.state, s.planned_on, s.asked_at, s.thread->-1->>'side' as last from setup_request s join agency a on a.id = s.agency_id where s.state in ('open', 'planned') and ($1::uuid is null or s.agency_id = $1)`, [o.scopeAgencyId]);
  // The subject was typed by somebody at the agency, so it stays on its own page.
  return rows.flatMap((r): Waiting[] => { const at = { key: `ask:${r.id}`, to: '/console/requests?tab=agencies', agencyId: r.agency_id, agency: r.agency, since: r.asked_at }; const what = `${nameOfRequest(r)}${r.area === 'package' ? ' about the package' : ''}`;
    if (r.state === 'planned') return [{ ...at, group: r.planned_on ? groupByDay(r.planned_on, day) : 'later', title: `${what} is planned`, due: r.planned_on, tone: r.planned_on && r.planned_on < day ? 'warn' : null }];
    return [r.last === 'supportsync' ? { ...at, group: 'agency', title: `${what} was answered and is still open` } : { ...at, group: 'now', title: `${what} waits for an answer` }]; });
} });
addWaiting('cell-requests', { label: 'Requests for a health plan', needs: 'readiness.manage', read: async (o) => (await listCellRequests({ status: 'pending', ...(o.scopeAgencyId ? { agencyId: o.scopeAgencyId } : {}) })).map((r): Waiting => (
  { key: `cell-request:${r.id}`, group: 'now', title: `Asked for ${PLANS.find((p) => p.id === r.plan_id)?.shortName ?? 'a health plan'}`, to: `/console/agencies/${r.agency_id}?tab=plans`, agencyId: r.agency_id, agency: r.agency_name ?? null, since: r.requested_at })) });

addWaiting('onboarding', { label: 'Onboarding steps', needs: 'readiness.manage|tenants.manage', read: async (o) => {
  const day = today(); const rows = (await query<{ agency_id: string; agency: string; owner_id: string | null; owner: string | null; side: 'client' | 'supportsync'; title: string; status: Parameters<typeof isOpen>[0]; due_on: string }>(
    `select p.agency_id, a.name as agency, p.owner_id, u.name as owner, t.side, t.title, t.status, t.due_on from ob_task t join ob_project p on p.id = t.project_id join agency a on a.id = p.agency_id left join "user" u on u.id = p.owner_id where p.status = 'active' and t.due_on <= $1 and ($2::uuid is null or p.agency_id = $2) order by t.due_on, t.stage_position, t.position`, [addDays(day, 7), o.scopeAgencyId])).filter((t) => isOpen(t.status));
  // One line for each agency and side, or one agency that is behind would push everything else off the page.
  const lines = new Map<string, typeof rows>(); for (const t of rows) { const k = `${t.agency_id}:${t.side}:${t.due_on < day ? 'late' : 'due'}`; lines.set(k, [...(lines.get(k) ?? []), t]); }
  return [...lines].map(([k, ts]): Waiting => { const t = ts[0]!; const late = t.due_on < day; const ours = t.side === 'supportsync';
    return { key: `onboarding:${k}`, group: ours ? groupByDay(t.due_on, day) : 'agency', title: ts.length === 1 ? `${late ? 'Late' : 'Due'}: ${t.title}` : `${count(ts.length, 'onboarding step')} ${late ? (ts.length === 1 ? 'is late' : 'are late') : 'due'}`, why: ts.length > 1 ? `First: ${t.title}` : null, to: `/console/agencies/${t.agency_id}?tab=onboarding`, agencyId: t.agency_id, agency: t.agency, due: t.due_on, ownerId: t.owner_id, owner: t.owner, tone: late ? (ours ? 'bad' : 'warn') : null }; });
} });

addWaiting('golive', { label: 'Go-live approvals', needs: 'golive.approve', read: async (o) => (await listCells(o.scopeAgencyId ?? undefined)).filter((c) => c.goLive.status !== 'approved' && c.goLive.approvals.agency && !c.goLive.approvals.supportsync).map((c): Waiting => (
  { key: `golive:${c.id}`, group: 'approval', title: `Go-live of ${c.planName}, ${c.programName}`, why: 'The agency has approved', to: `/console/agencies/${c.agencyId}?tab=plans`, agencyId: c.agencyId, agency: c.agencyName, since: c.goLive.approvals.agency!.at })) });
addWaiting('golive-items', { label: 'Go-live checklist', needs: 'readiness.manage', read: async (o) => {
  const day = today(); const { items } = await openItems(o.scopeAgencyId ?? undefined); const near = items.filter((i) => i.ownerId && i.dueOn && i.dueOn <= addDays(day, 7)); const ours = new Set((await query<{ user_id: string }>(`select user_id from platform_admin where user_id = any($1::text[])`, [near.map((i) => i.ownerId)])).map((r) => r.user_id));
  return near.map((i): Waiting => ({ key: `golive-item:${i.key}`, group: ours.has(i.ownerId!) ? groupByDay(i.dueOn!, day) : 'agency', title: i.item, why: `${i.planName}, ${i.programName}`, to: '/console/readiness?tab=items', agencyId: i.agencyId, agency: i.agencyName, due: i.dueOn, ownerId: i.ownerId, owner: i.ownerName, tone: i.overdue ? 'warn' : null }));
} });

// Only one's own: an access is opened by the person who asked, and nobody can take it over. The reason and the members stay on its page.
addWaiting('support-access', { label: 'Support access', needs: 'support.request', read: async (o) => (await query<Parameters<typeof stateOf>[0] & { agency: string }>(`select s.*, a.name as agency from pc_support_access s join agency a on a.id = s.agency_id where s.operator_id = $1 and s.ended_at is null and s.reviewed_at is null and s.requested_at > $2 and ($3::uuid is null or s.agency_id = $3)`, [o.user.id, new Date(now().getTime() - 30 * DAY), o.scopeAgencyId])).flatMap((r): Waiting[] => {
  const state = stateOf(r); const at = { key: `access:${r.id}`, to: '/console/support-access', agencyId: r.agency_id, agency: r.agency, ownerId: o.user.id, owner: o.user.name };
  return state === 'waiting' ? [{ ...at, group: 'agency', title: `Support access ${nameOf(r)} waits for the agency`, since: r.requested_at }] : state === 'approved' ? [{ ...at, group: 'now', title: `Support access ${nameOf(r)} is approved and not opened`, since: r.decided_at }] : state === 'open' ? [{ ...at, group: 'now', title: `Support access ${nameOf(r)} is open`, why: r.expires_at ? `Ends at ${clock(r.expires_at)} Pacific. End it when you are done.` : null, since: r.opened_at, tone: 'warn' }] : [];
}) });

const QUIET_HOURS = 24;
addWaiting('incidents', { label: 'Incidents', needs: 'operations.manage', read: async (o) => (!everyAgency(o) ? [] : (((await listIncidents()).incidents) as unknown as Array<{ id: string; number: string; title: string; state: string; severity: number; owner_id: string; owner: string | null; started_at: Date; privacy_answer: string | null; updates: Array<{ at: string }> }>).filter((i) => i.state !== 'resolved').map((i): Waiting => {
  const last = new Date(i.updates[0]?.at ?? i.started_at).getTime(); const quiet = now().getTime() - last >= QUIET_HOURS * 3_600_000;
  return { key: `incident:${i.id}`, group: 'now', title: `${i.number} ${i.title}`, why: quiet ? `No update for ${count(Math.floor((now().getTime() - last) / DAY), 'day')}` : i.privacy_answer ? 'Not resolved' : 'Not answered yet: was personal information affected?', to: '/console/incidents', since: i.started_at, ownerId: i.owner_id, owner: i.owner, tone: quiet || i.severity === 1 ? 'bad' : 'warn' };
})) });

const PAPERS_AHEAD = 60; const PACKAGE_AHEAD = 90;
type Account = Papers & { user_id: string; name: string; ends_on: string | null; scope: string | null };
const accounts = (user: string | null) => query<Account>(`select a.user_id, u.name, o.ends_on, o.scope_agency_id as scope, o.trained_on::text, o.confidentiality_on::text, coalesce(o.contractor, false) as contractor, o.subcontractor_on::text from platform_admin a join "user" u on u.id = a.user_id left join pc_operator o on o.user_id = a.user_id where (o.ends_on is null or o.ends_on >= $1) and ($2::text is null or a.user_id = $2) order by u.name`, [today(), user]);
/** Papers and end date of one account. The rule for papers is the one that opens and closes support access. */
function accountItems(p: Account, own: boolean): Waiting[] {
  const day = today(); const out: Waiting[] = []; const at = { to: '/console/operators', ownerId: own ? p.user_id : null, owner: own ? p.name : null, personal: own }; const lacks = papersProblem(p, day);
  if (lacks) out.push({ ...at, key: `papers:${p.user_id}`, group: 'now', title: own ? 'Your papers are not complete' : `The papers of ${p.name} are not complete`, why: lacks, tone: 'warn' });
  else if (papersProblem(p, addDays(day, PAPERS_AHEAD))) { const due = addDays(p.trained_on!, 365); out.push({ ...at, key: `papers:${p.user_id}`, group: groupByDay(due, day), title: own ? 'Your privacy and security training runs out' : `The privacy and security training of ${p.name} runs out`, due }); }
  if (p.ends_on && p.ends_on <= addDays(day, PAPERS_AHEAD)) out.push({ ...at, key: `account:${p.user_id}`, group: groupByDay(p.ends_on, day), title: own ? 'Your Operator account ends' : `The Operator account of ${p.name} ends`, due: p.ends_on });
  return out;
}
// Whoever manages Operators finds their own line in the list of all. For others it matters where papers are asked for: support access, and making an agency.
addWaiting('my-account', { label: 'Your papers', needs: 'support.request|tenants.manage', read: async (o) => (o.can('operators.manage') && everyAgency(o) ? [] : (await accounts(o.user.id)).flatMap((p) => accountItems(p, true)).map((w) => ({ ...w, to: o.can('support.request') ? '/console/support-access' : '/console/agencies' }))) });
addWaiting('operators', { label: 'Papers and accounts of Operators', needs: 'operators.manage', read: async (o) => (!everyAgency(o) ? [] : (await accounts(null)).flatMap((p) => accountItems(p, p.user_id === o.user.id))) });

interface AgencyRow { id: string; name: string; settings: Record<string, unknown>; timezone: string | null }
addWaiting('packages', { label: 'Packages that end', needs: 'entitlements.edit|tenants.manage', read: async (o) => {
  const day = today(); const edge = addDays(day, PACKAGE_AHEAD); const out: Waiting[] = [];
  for (const a of await query<AgencyRow>(`select id, name, settings, timezone from agency where status <> 'closed' and settings->'platform'->>'company' is distinct from 'true' and ($1::uuid is null or id = $1)`, [o.scopeAgencyId])) {
    const at = { agencyId: a.id, agency: a.name }; const info = platformInfo(a); const trial = info.trialEndsOn;
    if (trial && trial >= day && trial <= edge) out.push({ ...at, key: `trial:${a.id}`, group: groupByDay(trial, day), title: 'The demo ends', to: `/console/agencies/${a.id}`, due: trial });
    const held = entitlementsOf(a, day); if (!held) continue; const on = Object.values(held.modules).filter((g) => g.on && (!g.to || g.to >= day)); const ends = on.filter((g) => g.to && g.to <= edge).map((g) => g.to!).sort(); const first = ends[0];
    // A package that follows on without a gap needs nobody.
    if (!first || (held.next && held.next.from <= addDays(first, 1))) continue; const whole = ends.length === on.length;
    out.push({ ...at, key: `package:${a.id}:${first}`, group: groupByDay(first, day), title: whole ? 'The package ends' : `${count(ends.length, 'module')} of the package ${ends.length === 1 ? 'ends' : 'end'}`, why: whole ? 'No package follows' : null, to: `/console/agencies/${a.id}?tab=package`, due: first, tone: first <= addDays(day, 30) ? 'warn' : null });
  }
  return out;
} });
addWaiting('services', { label: 'Contracts of outside services', needs: 'operations.manage', read: async (o) => { const day = today(); return !everyAgency(o) ? [] : (await listProcessors()).filter((p) => p.baa_ends_on && p.baa_ends_on <= addDays(day, PACKAGE_AHEAD)).map((p): Waiting => (
  { key: `baa:${p.id}`, group: groupByDay(p.baa_ends_on!, day), title: `The business associate agreement with ${p.name} ${p.baa_ends_on! < day ? 'has ended' : 'ends'}`, to: '/console/services', due: p.baa_ends_on, tone: p.baa_ends_on! < day ? 'bad' : null })); } });

addWaiting('upkeep', { label: 'Upkeep', needs: 'operations.manage', read: async (o) => {
  if (!everyAgency(o) || !(await listsInUse())) return []; const day = today(); const due = (await jobs()).filter((j) => j.due_on && j.due_on <= addDays(day, 7)); const who = await names(due.map((j) => j.owner_id));
  return due.map((j): Waiting => ({ key: `upkeep:${j.key}`, group: groupByDay(j.due_on!, day), title: j.title, why: j.missed, to: '/console/upkeep', due: j.due_on, ownerId: j.owner_id, owner: j.owner_id ? who.get(j.owner_id) ?? null : null, ...(j.late && j.backup_id === o.user.id ? { mine: true } : {}), tone: j.late ? 'bad' : null }));
} });

addWaiting('plan-forms', { label: 'Plan forms', needs: 'forms.approve', read: async (o) => {
  if (!everyAgency(o)) return []; const maps = await query<{ template_id: string; submitted_by: string | null; submitted_by_name: string | null; submitted_at: Date | null }>(`select template_id, submitted_by, submitted_by_name, submitted_at from pf_map where status = 'review'`); const forms = maps.length ? await planForms() : []; const rules = (await listRules()).filter((r) => r.status === 'proposed').length;
  // Whoever submitted a map cannot approve it, so it does not wait for them.
  return [...maps.filter((m) => m.submitted_by !== o.user.id).flatMap((m): Waiting[] => { const f = forms.find((x) => x.id === m.template_id); return f ? [{ key: `form:${m.template_id}`, group: 'approval', title: `Form map: ${f.title}`, why: [f.plan, m.submitted_by_name && `submitted by ${m.submitted_by_name}`].filter(Boolean).join(', ') || null, to: `/console/plan-forms/${m.template_id}`, since: m.submitted_at }] : []; }),
    ...(rules ? [{ key: 'form-rules', group: 'approval' as WaitingGroup, title: `${count(rules, 'selection rule')} for plan forms ${rules === 1 ? 'waits' : 'wait'} for approval`, to: '/console/plan-forms?tab=rules' }] : [])];
} });

addWaiting('accessibility', { label: 'Accessibility reports', needs: 'operations.manage', read: async (o) => { const day = today(); return !everyAgency(o) ? [] : (await listBarriers()).barriers.filter((b) => b.state === 'new' || b.state === 'working').map((b): Waiting => (
  { key: `barrier:${b.id}`, group: groupByDay(b.due_on, day), title: `Accessibility report ${b.number} needs an answer`, why: b.stops ? 'The person could not finish because of it' : null, to: '/console/accessibility', due: b.due_on, since: b.created_at, ownerId: b.owner_id, owner: (b as { owner?: string | null }).owner ?? null, tone: b.overdue ? 'bad' : b.stops ? 'warn' : null })); } });

addWaiting('deletions', { label: 'Deleted agencies', needs: 'tenants.manage', read: async (o) => (await listDeletions()).flatMap((d): Waiting[] => {
  const at = { key: `deletion:${d.id}`, to: `/console/deletions/${d.id}`, agencyId: d.agency_id, agency: d.agency_name };
  if (d.state === 'asked') return d.asked_by === o.user.id ? [] : [{ ...at, group: 'approval', title: 'Deleting the data of an agency', why: `${d.asked_by_name} asked`, since: d.asked_at, tone: 'warn' }];
  if (d.state === 'stopped') return [{ ...at, group: 'now', title: 'The deletion stopped before the end', since: d.approved_at, tone: 'bad' }];
  if (d.state === 'deleted') { const open = d.providers.filter((p) => !p.outcome).length; return [{ ...at, group: 'now', title: open ? `${count(open, 'provider')} ${open === 1 ? 'has' : 'have'} not confirmed the deletion` : certificateBlocks(d).length ? 'The backup period of a deletion is not recorded' : 'The certificate of a deletion is not signed', since: d.deleted_at }]; }
  if (d.state === 'signed' && !d.sent_on) return [{ ...at, group: 'now', title: 'The certificate of a deletion was not sent', since: d.signed_at }];
  return [];
}) });
addWaiting('admin-recovery', { label: 'Recovery of administrators', needs: 'tenants.manage', read: async (o) => (await query<{ id: string; agency_id: string; agency: string; asked_by: string; asked_by_name: string; asked_at: Date }>(`select r.id, r.agency_id, a.name as agency, r.asked_by, r.asked_by_name, r.asked_at from pc_admin_recovery r join agency a on a.id = r.agency_id where r.state = 'asked' and r.asked_by <> $1`, [o.user.id])).map((r): Waiting => (
  { key: `recovery:${r.id}`, group: 'approval', title: 'Recovering the sign-in of an administrator', why: `${r.asked_by_name} asked`, to: `/console/agencies/${r.agency_id}`, agencyId: r.agency_id, agency: r.agency, since: r.asked_at, tone: 'warn' })) });

// ---------- The page, the count in the menu and the brief ----------
const FRESH: WaitingGroup[] = ['now', 'approval'];
const settings = async (user: string) => (await query<{ seen: string[]; brief_mail: boolean }>(`select seen, brief_mail from pc_today where user_id = $1`, [user]))[0] ?? { seen: [], brief_mail: false };
/** New since this person last looked at Today, and theirs to settle. Never the length of the list. */
const freshOf = (items: Waiting[], seen: string[]): number => { const had = new Set(seen); return items.filter((w) => w.mine && FRESH.includes(w.group) && !had.has(w.key)).length; };
const company = async (): Promise<string | null> => (await query<{ id: string }>(`select id from agency where settings->'platform'->>'company' = 'true' limit 1`))[0]?.id ?? null;

const SAY: Array<[WaitingGroup, (n: number) => string]> = [['now', (n) => `${count(n, 'thing needs', 'things need')} you now`], ['approval', (n) => `${count(n, 'thing waits', 'things wait')} for your approval`], ['week', (n) => `${count(n, 'thing is', 'things are')} due this week`], ['agency', (n) => `${count(n, 'thing waits', 'things wait')} on an agency`]];
const end = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);
/** A short text made from the same list that the page shows: how many, and the first few by name. Without names it is fit for an email. */
export function briefText(items: Waiting[], missing: string[], named: boolean): string {
  const mine = items.filter((w) => w.mine); const out: string[] = [`${longDay(today())}.`];
  for (const [group, say] of SAY) { const of = mine.filter((w) => w.group === group); if (!of.length) continue; out.push(end(say(of.length))); if (named && FRESH.includes(group)) { for (const w of of.slice(0, 3)) out.push(end(`${w.title}${w.agency ? `, ${w.agency}` : ''}`)); if (of.length > 3) out.push(`And ${of.length - 3} more.`); } }
  if (out.length === 1) out.push(missing.length ? 'Nothing else is known to wait for you.' : 'Nothing waits for you.');
  if (missing.length) out.push(`Could not be loaded: ${missing.join(', ')}.`);
  return out.join(' ');
}
/** The Operator as a request would find them, for work without one. Null when the account has ended. */
async function operatorFor(user: string): Promise<Operator | null> {
  const [r] = await query<{ name: string; email: string; role: string; title: string | null; keys: string[] | null; scope: string | null }>(`select u.name, u.email, a.role, o.title, o.keys, o.scope_agency_id as scope from platform_admin a join "user" u on u.id = a.user_id left join pc_operator o on o.user_id = a.user_id where a.user_id = $1 and (o.ends_on is null or o.ends_on >= $2)`, [user, today()]); if (!r) return null;
  const keys = new Set(r.role === 'admin' ? Object.keys(OPERATOR_KEYS) : r.keys ?? []); return { user: { id: user, name: r.name, email: r.email }, role: r.role, title: r.title, keys, scopeAgencyId: r.scope, ip: '', userAgent: '', can: (k) => keys.has(k) };
}
/** On weekday mornings, once a day, to the Operators who turned it on. */
export async function mailBriefs(): Promise<void> {
  const at = now(); const day = dayIn(DEFAULT_ZONE, at); const weekday = new Date(`${day}T12:00:00Z`).getUTCDay(); const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: DEFAULT_ZONE, hour: 'numeric', hourCycle: 'h23' }).format(at));
  if (weekday === 0 || weekday === 6 || hour < 7 || hour > 11) return;
  await across('jobs', async () => {
    const people = await query<{ user_id: string }>(`select user_id from pc_today where brief_mail and brief_on is distinct from $1`, [day]); if (!people.length) return; const from = await company(); if (!from) return; const { queueOutbox } = await import('../../scheduling/tables.js');
    for (const p of people) {
      // Taken first, so that two servers never send it twice; given back when it could not be made.
      const o = await operatorFor(p.user_id); if (!o) continue; const [mine] = await query(`update pc_today set brief_on = $2 where user_id = $1 and brief_mail and brief_on is distinct from $2 returning user_id`, [p.user_id, day]); if (!mine) continue;
      try { const { items, missing } = await waitingFor(o); await queueOutbox({ agencyId: from, channel: 'email', to: o.user.email, kind: 'operator_alert', meta: { staff: true }, at, subject: 'SupportSync: your morning brief', body: mailIn('en', 'Your morning brief', briefText(items, missing, false), button('Open Today', `${publicBaseUrl()}/console/today`)) }); }
      catch (e) { logFailure('Mailing the morning brief')(e); await query(`update pc_today set brief_on = null where user_id = $1`, [p.user_id]); }
    }
  });
}
every(mailBriefs, 10 * 60_000);

// ---------- Search ----------
export interface Found { name: string; about?: string | null; /** The page it opens. */ to: string }
interface Finder { label: string; /** The permission its page asks for; `a|b` for either. */ needs?: string; find: (o: Operator, text: string) => Promise<Found[]> }
const finders = new Map<string, Finder>();
/** Called once by each part when its file loads. `text` is lower case and at least two letters long. A finder never looks at members, and returns only what this Operator may open. */
export function addSearch(key: string, finder: Finder): void { finders.set(key, finder); }
/** Whether every typed word is in one of these texts. */
export const matches = (text: string, ...of: Array<string | null | undefined>): boolean => { const all = of.filter(Boolean).join(' ').toLowerCase(); return text.split(/\s+/).filter(Boolean).every((w) => all.includes(w)); };
const MOST = 6;
addSearch('agencies', { label: 'Agencies', find: async (o, text) => (await query<{ id: string; name: string; slug: string; status: string }>(`select id, name, slug, status from agency where settings->'platform'->>'company' is distinct from 'true' and ($1::uuid is null or id = $1) order by lower(name)`, [o.scopeAgencyId])).filter((a) => matches(text, a.name, a.slug)).map((a) => ({ name: a.name, about: a.status === 'active' ? null : a.status.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()), to: `/console/agencies/${a.id}` })) });
addSearch('plans', { label: 'Health plans and counties', find: async (_o, text) => places().filter((p) => matches(text, p.name, p.short)).map((p) => ({ name: p.name, to: `/console/plan-profiles/${p.key}` })) });
addSearch('packs', { label: 'Setup packs', needs: 'packs.manage', find: async (o, text) => (!everyAgency(o) ? [] : (await listPacks()).filter((p) => matches(text, p.name)).map((p) => ({ name: p.name, to: '/console/packs' }))) });
addSearch('rule-changes', { label: 'Rule changes', find: async (_o, text) => (await (await import('./rule-changes.js')).openRuleChanges()).filter((c) => matches(text, c.title, c.publisher)).map((c) => ({ name: c.title, about: c.confirmed ? null : 'Not confirmed', to: c.to })) });
addSearch('playbooks', { label: 'Playbooks', find: async (o, text) => (await import('./playbooks.js')).findPlaybooks(o, text) });
export async function searchConsole(o: Operator, typed: string): Promise<{ groups: Array<{ key: string; label: string; found: Found[] }>; missing: string[] }> {
  const text = typed.trim().toLowerCase(); const groups: Array<{ key: string; label: string; found: Found[] }> = []; const missing: string[] = []; if (text.length < 2) return { groups, missing };
  const starts = (f: Found) => (f.name.toLowerCase().startsWith(text) ? 0 : 1);
  for (const [key, f] of finders) { if (!mayAny(o, f.needs)) continue; try { const found = (await f.find(o, text)).sort((a, b) => starts(a) - starts(b)).slice(0, MOST); if (found.length) groups.push({ key, label: f.label, found }); } catch (e) { logFailure(`Searching the console (${key})`)(e); missing.push(f.label); } }
  return { groups, missing };
}

export async function todayRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/console/today', async (request) => { const o = await requireOperator(request); const { items, missing, covers } = await waitingFor(o); return { today: today(), items, missing, covers, brief: briefText(items, missing, true), mail: { on: (await settings(o.user.id)).brief_mail, possible: Boolean(await company()) } }; });
  app.get('/api/console/today/count', async (request) => { const o = await requireOperator(request); const { items } = await waitingFor(o); return { fresh: freshOf(items, (await settings(o.user.id)).seen) }; });
  /** What the page showed. Only what is still on the list is kept, so that something that comes back counts as new. */
  app.post('/api/console/today/seen', async (request) => {
    const o = await requireOperator(request); const { keys } = z.object({ keys: z.array(z.string().max(400)).max(2000) }).parse(request.body);
    await query(`insert into pc_today (user_id, seen) values ($1, $2) on conflict (user_id) do update set seen = excluded.seen`, [o.user.id, keys]); return { ok: true };
  });
  app.post('/api/console/today/brief', async (request) => {
    const o = await requireOperator(request); const { on } = z.object({ on: z.boolean() }).parse(request.body); if (on && !(await company())) throw badRequest('Email needs the sales workspace of SupportSync. Create it first.');
    // Turned on during the morning, it starts with the next one: the page is open already.
    await query(`insert into pc_today (user_id, brief_mail, brief_on) values ($1, $2, $3) on conflict (user_id) do update set brief_mail = excluded.brief_mail, brief_on = excluded.brief_on`, [o.user.id, on, on ? today() : null]);
    await consoleAudit(o, { action: 'brief.mail', area: 'operators', target: o.user.id, summary: `Turned ${on ? 'on' : 'off'} the morning brief by email.` }); return { on };
  });
  app.get('/api/console/search', async (request) => { const o = await requireOperator(request); const { q } = z.object({ q: z.string().max(100) }).parse(request.query); return searchConsole(o, q); });
}
