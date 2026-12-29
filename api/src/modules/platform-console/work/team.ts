// Ready-made roles for Operators, what is risky about who may do what, and who covers for whom while somebody is away. A role is only a set of the same permissions:
// they are still changed under Operators, with its safeguards. Precedents: Stripe's team roles, Google Workspace's pre-built admin roles, and PagerDuty's overrides for cover.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query, transaction } from '../../../db/client.js';
import { across } from '../../../db/scope.js';
import { addDays, dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { badRequest, conflict, fieldError, forbidden, notFound } from '../../../lib/errors.js';
import { count, usDay } from '../../../lib/words.js';
import { registerDdl } from '../../../platform/ddl.js';
import { consoleAudit, OPERATOR_KEYS, requireOperator, type Operator } from '../access.js';
import { addWaiting, coversFrom, type Covered, type Waiting } from './waiting.js';

registerDdl(
  `create table if not exists pc_operator_role (key text primary key, name text not null, keys text[] not null default '{}', made_by_name text not null, made_at timestamptz not null, changed_by_name text, changed_at timestamptz)`,
  `create unique index if not exists pc_operator_role_name on pc_operator_role (lower(name))`,
  `create table if not exists pc_operator_role_of (user_id text primary key, role_key text not null, given_by_name text not null, given_at timestamptz not null)`,
  `create table if not exists pc_operator_away (id uuid primary key default gen_random_uuid(), user_id text not null, cover_id text not null, from_on date not null, to_on date not null, made_by_name text not null, made_at timestamptz not null, ended_at timestamptz)`,
  `create index if not exists pc_operator_away_cover on pc_operator_away (cover_id, to_on)`,
  `create table if not exists pc_operator_risk (key text primary key, reason text not null, accepted_by_name text not null, accepted_at timestamptz not null, until_on date not null)`,
);
const today = () => dayIn(DEFAULT_ZONE); const KEYS = Object.keys(OPERATOR_KEYS); const inWords = (keys: string[]) => keys.map((k) => OPERATOR_KEYS[k] ?? k);

// ---------- Roles ----------
export interface Role { key: string; name: string; keys: string[]; /** Holds every permission, as an administrator. */ admin: boolean; /** Made here, so it can be changed. */ own: boolean }
/** The person who drafts never holds the permission to approve the same thing, so that two people are needed without anybody having to remember it. */
const READY: Role[] = ([
  ['owner', 'Owner', KEYS], ['onboarding', 'Onboarding', ['tenants.manage', 'readiness.manage', 'packs.manage', 'imports.manage', 'support.request']], ['support', 'Support', ['support.request', 'operations.manage']],
  ['content_editor', 'Content editor', ['forms.map', 'packs.manage']], ['content_approver', 'Content approver', ['forms.approve']], ['compliance', 'Compliance', ['audit.view', 'golive.approve']], ['finance', 'Finance', ['entitlements.edit']],
  ['engineer', 'Engineer', ['flags.change', 'operations.manage', 'imports.manage']], ['read_only', 'Read only', ['console.view']],
  ['sales', 'Sales', ['sales.work']], ['sales_manager', 'Sales manager', ['sales.work', 'sales.settings']],
] as Array<[string, string, string[]]>).map(([key, name, keys]) => ({ key, name, keys, admin: key === 'owner', own: false }));
export async function roles(): Promise<Role[]> { return [...READY, ...(await query<{ key: string; name: string; keys: string[] }>(`select key, name, keys from pc_operator_role order by lower(name)`)).map((r) => ({ ...r, keys: r.keys.filter((k) => k in OPERATOR_KEYS), admin: false, own: true }))]; }

interface Person { user_id: string; name: string; role: string; keys: string[]; scope: string | null; scope_agency: string | null; ends_on: string | null; open: boolean; role_key: string | null; since: Date; last_used: Date | null }
/** Every Operator with what they hold and when the account was last used: a sign-in, a page opened or an entry in the audit trail. */
const people = (): Promise<Person[]> => across('sign-in', () => query<Person>(`select a.user_id, u.name, a.role, case when a.role = 'admin' then $2::text[] else coalesce(o.keys, '{}') end as keys, o.scope_agency_id as scope, g.name as scope_agency, o.ends_on, (o.ends_on is null or o.ends_on >= $1) as open, r.role_key, coalesce(o.created_at, u.created_at) as since,
  greatest((select max(e.at) from auth_event e where e.user_id = a.user_id and e.outcome = 'success'), (select max(l.last_active_at) from session s join session_activity l on l.session_id = s.id where s.user_id = a.user_id), (select max(p.at) from pc_audit p where p.user_id = a.user_id)) as last_used
  from platform_admin a join "user" u on u.id = a.user_id left join pc_operator o on o.user_id = a.user_id left join agency g on g.id = o.scope_agency_id left join pc_operator_role_of r on r.user_id = a.user_id order by u.name`, [today(), KEYS]));
const same = (a: string[], b: string[]) => a.length === b.length && a.every((k) => b.includes(k));
/** How the permissions of a person differ from their role, in words, or null when they are the same. */
function differs(p: Person, role: Role | undefined): { more: string[]; less: string[] } | null {
  if (!role || (role.admin && p.role === 'admin') || (!role.admin && p.role !== 'admin' && same(p.keys, role.keys))) return null;
  return { more: inWords(p.keys.filter((k) => !role.keys.includes(k))), less: inWords(role.keys.filter((k) => !p.keys.includes(k))) };
}

// ---------- Risks ----------
/** What one person should not hold together, because the second is the check on the first. */
const PAIRS: Array<[string, string, string]> = [['forms.map', 'forms.approve', 'prepares form maps and approves them'], ['readiness.manage', 'golive.approve', 'prepares go-live and approves it'], ['golive.approve', 'production.switch', 'approves go-live and switches production on']];
/** Work that stops, or waits for a second person who does not exist, when nobody or only one person can do it. */
const ESSENTIAL = ['tenants.manage', 'readiness.manage', 'forms.approve', 'golive.approve', 'production.switch', 'entitlements.edit', 'operations.manage', 'operators.manage'];
const IDLE_DAYS = 60; const ACCEPT_DAYS = 90;
export interface Risk { key: string; title: string; why: string; tone: 'bad' | 'warn'; user_id: string | null; accepted: { by: string; until: string; reason: string } | null }
export async function risks(all?: Person[]): Promise<Risk[]> {
  const list = (all ?? await people()).filter((p) => p.open); const day = today(); const taken = await query<{ key: string; reason: string; accepted_by_name: string; until_on: string }>(`select key, reason, accepted_by_name, until_on from pc_operator_risk where until_on >= $1`, [day]);
  const out: Array<Omit<Risk, 'accepted'>> = [];
  const holders = (k: string) => list.filter((p) => !p.scope && p.keys.includes(k)); const nobody = ESSENTIAL.filter((k) => !holders(k).length);
  if (nobody.length) out.push({ key: `nobody:${nobody.join(',')}`, title: nobody.length === 1 ? 'Nobody holds an essential permission' : `Nobody holds ${count(nobody.length, 'essential permission')}`, why: `${inWords(nobody).join('. ')}.`, tone: 'bad', user_id: null });
  for (const p of list) {
    const only = ESSENTIAL.filter((k) => { const h = holders(k); return h.length === 1 && h[0]!.user_id === p.user_id; });
    if (only.length) out.push({ key: `only:${p.user_id}:${only.join(',')}`, title: `Only ${p.name} holds ${count(only.length, 'essential permission')}`, why: `Nobody can step in or approve as a second person: ${inWords(only).map((w) => w.replace(/^./, (c) => c.toLowerCase())).join('; ')}.`, tone: 'warn', user_id: p.user_id });
    // An administrator holds everything by nature; naming each pair would say the same thing three times.
    if (p.role !== 'admin') for (const [a, b, what] of PAIRS) if (p.keys.includes(a) && p.keys.includes(b)) out.push({ key: `pair:${p.user_id}:${a}+${b}`, title: `${p.name} ${what}`, why: `One person holds both permissions: ${inWords([a, b]).map((w) => w.replace(/^./, (c) => c.toLowerCase())).join('; ')}.`, tone: 'warn', user_id: p.user_id });
    const last = p.last_used ?? p.since; if (dayIn(DEFAULT_ZONE, new Date(last)) < addDays(day, -IDLE_DAYS)) out.push({ key: `idle:${p.user_id}`, title: `The account of ${p.name} has not been used for ${IDLE_DAYS} days`, why: p.last_used ? `Last used on ${usDay(dayIn(DEFAULT_ZONE, new Date(last)))}. Remove it when it is not needed.` : 'It was never used. Remove it when it is not needed.', tone: 'warn', user_id: p.user_id });
  }
  return out.map((r) => { const t = taken.find((x) => x.key === r.key); return { ...r, accepted: t ? { by: t.accepted_by_name, until: t.until_on, reason: t.reason } : null }; });
}
addWaiting('team', { label: 'Risks in Operator access', needs: 'operators.manage', read: async (o) => (o.scopeAgencyId ? [] : (await risks()).filter((r) => !r.accepted).map((r): Waiting => ({ key: `risk:${r.key}`, group: r.tone === 'bad' ? 'now' : 'later', title: r.title, why: r.why, to: '/console/team?tab=risks', tone: r.tone }))) });

// ---------- Cover ----------
interface Away { id: string; user_id: string; name: string; cover_id: string; cover: string; from_on: string; to_on: string; made_by_name: string }
const aways = (from: string) => query<Away>(`select w.id, w.user_id, u.name, w.cover_id, c.name as cover, w.from_on, w.to_on, w.made_by_name from pc_operator_away w join platform_admin a on a.user_id = w.user_id join "user" u on u.id = w.user_id join platform_admin ca on ca.user_id = w.cover_id join "user" c on c.id = w.cover_id where w.ended_at is null and w.to_on >= $1 order by w.from_on, u.name`, [from]);
const holds = async (ids: string[]): Promise<Map<string, string[]>> => new Map((await query<{ user_id: string; keys: string[] }>(`select a.user_id, case when a.role = 'admin' then $2::text[] else coalesce(o.keys, '{}') end as keys from platform_admin a left join pc_operator o on o.user_id = a.user_id where a.user_id = any($1::text[])`, [ids, KEYS])).map((r) => [r.user_id, r.keys]));
coversFrom(async (o): Promise<Covered[]> => {
  const day = today(); const mine = (await aways(day)).filter((w) => w.cover_id === o.user.id && w.from_on <= day); if (!mine.length) return []; const keys = await holds(mine.map((w) => w.user_id));
  return mine.map((w) => ({ id: w.user_id, name: w.name, until: w.to_on, lacks: inWords((keys.get(w.user_id) ?? []).filter((k) => !o.can(k))) }));
});

export async function teamPage(o: Operator) {
  const manage = o.can('operators.manage'); const day = today(); const away = await aways(day); const keys = await holds(away.flatMap((w) => [w.user_id, w.cover_id]));
  const base = { today: day, manage, me: o.user.id, people: (await query<{ value: string; label: string }>(`select a.user_id as value, u.name as label from platform_admin a join "user" u on u.id = a.user_id left join pc_operator p on p.user_id = a.user_id where p.scope_agency_id is null and (p.ends_on is null or p.ends_on >= $1) order by u.name`, [day])),
    away: away.map((w) => ({ ...w, now: w.from_on <= day, may: manage || w.user_id === o.user.id, lacks: inWords((keys.get(w.user_id) ?? []).filter((k) => !(keys.get(w.cover_id) ?? []).includes(k))) })) };
  if (!manage) return { ...base, keys: {}, roles: [], operators: [], risks: [] };
  const [list, all] = [await roles(), await people()];
  return { ...base, keys: OPERATOR_KEYS, roles: list.map((r) => ({ ...r, people: all.filter((p) => p.role_key === r.key).map((p) => p.name) })), risks: await risks(all),
    operators: all.map((p) => { const role = list.find((r) => r.key === p.role_key); return { user_id: p.user_id, name: p.name, role_key: role?.key ?? null, role: role?.name ?? null, admin: p.role === 'admin', keys: p.keys.length, agency: p.scope_agency, open: p.open, last_used: p.last_used, differs: differs(p, role) }; }) };
}

const roleInput = z.object({ name: z.string().trim().min(1, 'Name is required.').max(60), keys: z.array(z.enum(KEYS as [string, ...string[]])).max(40).transform((k) => [...new Set(k)]) }); const day = z.iso.date('Enter a date.');
async function freeName(name: string, but: string | null): Promise<void> { if ((await roles()).some((r) => r.key !== but && r.name.toLowerCase() === name.toLowerCase())) throw fieldError('name', 'A role has this name.'); }
type P = { Params: Record<string, string> };
export async function teamRoutes(app: FastifyInstance): Promise<void> {
  // Roles and cover are about everybody who works for SupportSync, so an Operator of one agency has no part in them.
  const may = async (request: FastifyRequest, key?: string): Promise<Operator> => { const o = await requireOperator(request, key); if (o.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.'); return o; };
  app.get('/api/console/team', async (request) => teamPage(await may(request)));
  app.post('/api/console/team/roles', async (request, reply) => {
    const o = await may(request, 'operators.manage'); const i = roleInput.parse(request.body); await freeName(i.name, null); const key = `own_${randomUUID().slice(0, 8)}`;
    const [made] = await query(`insert into pc_operator_role (key, name, keys, made_by_name, made_at) values ($1,$2,$3,$4,$5) on conflict do nothing returning key`, [key, i.name, i.keys, o.user.name, now()]); if (!made) throw fieldError('name', 'A role has this name.');
    await consoleAudit(o, { action: 'role.add', area: 'operators', target: key, summary: `Made the role ${i.name}.`, after: i }); return reply.code(201).send({ key });
  });
  app.put<P>('/api/console/team/roles/:key', async (request) => {
    const o = await may(request, 'operators.manage'); const i = roleInput.parse(request.body); const was = (await roles()).find((r) => r.key === request.params.key); if (!was) throw notFound('Role'); if (!was.own) throw badRequest('A ready-made role stays as it is. Make your own role instead.'); await freeName(i.name, was.key);
    await query(`update pc_operator_role set name = $2, keys = $3, changed_by_name = $4, changed_at = $5 where key = $1`, [was.key, i.name, i.keys, o.user.name, now()]);
    // Nobody's permissions change here: that is done for each person under Operators, by its own rules.
    await consoleAudit(o, { action: 'role.change', area: 'operators', target: was.key, summary: `Changed the role ${was.name}.`, before: { name: was.name, keys: was.keys }, after: i }); return { saved: true };
  });
  app.delete<P>('/api/console/team/roles/:key', async (request) => {
    const o = await may(request, 'operators.manage'); const was = (await roles()).find((r) => r.key === request.params.key); if (!was) throw notFound('Role'); if (!was.own) throw badRequest('A ready-made role stays as it is.');
    const [gone] = await query(`delete from pc_operator_role r where r.key = $1 and not exists (select 1 from pc_operator_role_of x join platform_admin a on a.user_id = x.user_id where x.role_key = r.key) returning key`, [was.key]); if (!gone) throw conflict('Operators have this role. Give them another one first.');
    await consoleAudit(o, { action: 'role.remove', area: 'operators', target: was.key, summary: `Removed the role ${was.name}.`, before: { keys: was.keys } }); return { removed: true };
  });
  /** Only the name of the role. The permissions themselves are saved by the routes of Operators, which hold the safeguards. */
  app.put<P>('/api/console/team/operators/:user/role', async (request) => {
    const o = await may(request, 'operators.manage'); const { role } = z.object({ role: z.string().max(60).nullable() }).parse(request.body); const user = request.params.user!; if (user === o.user.id) throw badRequest('Ask another administrator to change your own access.');
    const [them] = await query<{ name: string; role: string }>(`select u.name, a.role from platform_admin a join "user" u on u.id = a.user_id where a.user_id = $1`, [user]); if (!them) throw notFound('Operator'); if (them.role === 'admin' && o.role !== 'admin') throw forbidden('Only an administrator can change an administrator.');
    const list = await roles(); const next = role ? list.find((r) => r.key === role) : null; if (role && !next) throw fieldError('role', 'Choose a role.'); const [was] = await query<{ role_key: string }>(`select role_key from pc_operator_role_of where user_id = $1`, [user]); if ((was?.role_key ?? null) === (next?.key ?? null)) return { saved: true };
    if (next) await query(`insert into pc_operator_role_of (user_id, role_key, given_by_name, given_at) values ($1,$2,$3,$4) on conflict (user_id) do update set role_key = excluded.role_key, given_by_name = excluded.given_by_name, given_at = excluded.given_at`, [user, next.key, o.user.name, now()]); else await query(`delete from pc_operator_role_of where user_id = $1`, [user]);
    await consoleAudit(o, { action: 'role.give', area: 'operators', target: user, summary: next ? `${them.name} has the role ${next.name}.` : `${them.name} has no role.`, before: { role: list.find((r) => r.key === was?.role_key)?.name ?? null }, after: { role: next?.name ?? null } }); return { saved: true };
  });
  app.post('/api/console/team/risks/accept', async (request) => {
    const o = await may(request, 'operators.manage'); const i = z.object({ key: z.string().max(400), reason: z.string().trim().min(1, 'Reason is required.').max(500) }).parse(request.body); const risk = (await risks()).find((r) => r.key === i.key); if (!risk) throw conflict('This is settled already.'); if (risk.user_id === o.user.id) throw forbidden('Somebody else has to accept a risk about your own account.'); if (risk.tone === 'bad') throw badRequest('This cannot wait. Give an Operator the permission.');
    const until = addDays(today(), ACCEPT_DAYS); await query(`insert into pc_operator_risk (key, reason, accepted_by_name, accepted_at, until_on) values ($1,$2,$3,$4,$5) on conflict (key) do update set reason = excluded.reason, accepted_by_name = excluded.accepted_by_name, accepted_at = excluded.accepted_at, until_on = excluded.until_on`, [i.key, i.reason, o.user.name, now(), until]);
    await consoleAudit(o, { action: 'risk.accept', area: 'operators', target: i.key, summary: `Accepted until ${usDay(until)}: ${risk.title}.`, reason: i.reason }); return { until };
  });
  app.post('/api/console/team/away', async (request, reply) => {
    const o = await may(request); const i = z.object({ user_id: z.string().min(1).max(80), cover_id: z.string().min(1, 'Covered by is required.').max(80), from_on: day, to_on: day }).parse(request.body);
    if (i.user_id !== o.user.id && !o.can('operators.manage')) throw forbidden(`Your Operator account does not have this permission: ${OPERATOR_KEYS['operators.manage']}.`);
    if (i.cover_id === i.user_id) throw fieldError('cover_id', 'Choose somebody else.'); if (i.to_on < i.from_on) throw fieldError('to_on', 'The last day is before the first.'); if (i.to_on < today()) throw fieldError('to_on', 'That date has passed.'); if (i.to_on > addDays(i.from_on, 366)) throw fieldError('to_on', 'Choose a day within one year.');
    const who = await query<{ user_id: string; name: string; ends_on: string | null }>(`select a.user_id, u.name, p.ends_on from platform_admin a join "user" u on u.id = a.user_id left join pc_operator p on p.user_id = a.user_id where a.user_id = any($1::text[]) and p.scope_agency_id is null and (p.ends_on is null or p.ends_on >= $2)`, [[i.user_id, i.cover_id], today()]);
    const away = who.find((w) => w.user_id === i.user_id); const cover = who.find((w) => w.user_id === i.cover_id); if (!away) throw fieldError('user_id', 'Choose an Operator.'); if (!cover) throw fieldError('cover_id', 'Choose an Operator.'); if (cover.ends_on && cover.ends_on < i.to_on) throw fieldError('cover_id', `The account of ${cover.name} ends on ${usDay(cover.ends_on)}.`);
    // One at a time: two people who enter cover at the same moment must not give one Operator two, or make two people cover for each other.
    const id = await transaction(async (q) => {
      await q(`select pg_advisory_xact_lock(hashtext('pc_operator_away'))`); const others = await q<{ user_id: string; from_on: string; to_on: string }>(`select user_id, from_on, to_on from pc_operator_away where ended_at is null and user_id = any($1::text[]) and from_on <= $3 and to_on >= $2`, [[i.user_id, i.cover_id], i.from_on, i.to_on]);
      const own = others.find((x) => x.user_id === i.user_id); if (own) throw conflict(`${away.name} is already away from ${usDay(own.from_on)} to ${usDay(own.to_on)}.`); const theirs = others.find((x) => x.user_id === i.cover_id); if (theirs) throw fieldError('cover_id', `${cover.name} is away from ${usDay(theirs.from_on)} to ${usDay(theirs.to_on)}.`);
      const [leans] = await q<{ name: string }>(`select u.name from pc_operator_away w join "user" u on u.id = w.user_id where w.ended_at is null and w.cover_id = $1 and w.from_on <= $3 and w.to_on >= $2 limit 1`, [i.user_id, i.from_on, i.to_on]); if (leans) throw conflict(`${away.name} covers for ${leans.name} in that time. Choose somebody else for ${leans.name} first.`);
      const [made] = await q<{ id: string }>(`insert into pc_operator_away (user_id, cover_id, from_on, to_on, made_by_name, made_at) values ($1,$2,$3,$4,$5,$6) returning id`, [i.user_id, i.cover_id, i.from_on, i.to_on, o.user.name, now()]); return made!.id;
    });
    await consoleAudit(o, { action: 'cover.add', area: 'operators', target: i.user_id, summary: `${cover.name} covers for ${away.name} from ${i.from_on} to ${i.to_on}.` }); return reply.code(201).send({ id });
  });
  app.delete<P>('/api/console/team/away/:id', async (request) => {
    const o = await may(request); const w = (await aways(today())).find((x) => x.id === request.params.id); if (!w) throw notFound('Cover'); if (w.user_id !== o.user.id && !o.can('operators.manage')) throw forbidden(`Your Operator account does not have this permission: ${OPERATOR_KEYS['operators.manage']}.`);
    await query(`update pc_operator_away set ended_at = $2 where id = $1 and ended_at is null`, [w.id, now()]); await consoleAudit(o, { action: 'cover.end', area: 'operators', target: w.user_id, summary: `${w.cover} no longer covers for ${w.name}.` }); return { ended: true };
  });
}
