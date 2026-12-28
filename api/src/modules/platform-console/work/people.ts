// Find a person who works at an agency and help them back in: staff accounts only, never a member and never an account of the member website. What helps is what the
// agency's own administrator can do too, through the same functions; nobody sees or sets a password here, and roles stay with the agency. Precedents: Okta's support
// console and Google Workspace's delegated help desk, which reset a way in and never read what the person works on.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { recordSignIn } from '../../../auth/events.js';
import { lockedUntil } from '../../../auth/passwords.js';
import { endAllSessions, liveSessions } from '../../../auth/sessions.js';
import { query, queryAs } from '../../../db/client.js';
import { inAgency } from '../../../db/scope.js';
import { dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { conflict, fieldError, forbidden, notFound } from '../../../lib/errors.js';
import { count } from '../../../lib/words.js';
import { endPacks } from '../../offline/pack.js';
import { assertAgencyScope, consoleAudit, requireOperator, type Operator } from '../access.js';
import { requireConfirmed } from '../confirm.js';
import { recoveryOf } from '../tenants/admin-recovery.js';
import { loadAgency } from '../tenant-info.js';
import { mayAny } from './waiting.js';
import { topicsOf, whyNot } from './why-not.js';

const NEEDS = 'tenants.manage|operations.manage'; const MOST = 50; const LETTERS = 3;
export type PersonState = 'active' | 'invited' | 'off' | 'locked';
interface Row { agency_id: string; agency: string; user_id: string; name: string; email: string; role: string; status: string; two_factor: boolean | null; operator: boolean; invited_at: Date | null; expires_at: Date | null }
export interface PersonView { agencyId: string; agency: string; userId: string; name: string; email: string; role: string; state: PersonState; lockedUntil: Date | null; lastSignIn: string | null; twoStep: boolean; invitation: { sentAt: Date; expiresAt: Date; expired: boolean } | null; operator: boolean }

const SELECT = `select m.agency_id, a.name as agency, m.user_id, u.name, u.email, r.name as role, m.status, u.two_factor_enabled as two_factor, exists (select 1 from platform_admin p where p.user_id = m.user_id) as operator, i.created_at as invited_at, i.expires_at
  from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id join agency a on a.id = m.agency_id
  left join lateral (select created_at, expires_at from invitation i where i.agency_id = m.agency_id and lower(i.email) = lower(u.email) and i.accepted_at is null and i.revoked_at is null order by created_at desc limit 1) i on true`;

/** The day of the last sign-in, never the hour: enough to help, and no record of when somebody works. */
async function withSignIns(rows: Row[]): Promise<PersonView[]> {
  const ids = [...new Set(rows.map((r) => r.user_id))]; if (!ids.length) return [];
  const last = new Map((await queryAs<{ user_id: string; at: Date }>('sign-in', `select user_id, max(at) as at from auth_event where user_id = any($1::text[]) and outcome = 'success' group by 1`, [ids])).map((r) => [r.user_id, r.at]));
  const keys = new Set((await queryAs<{ user_id: string }>('sign-in', `select distinct user_id from passkey where user_id = any($1::text[])`, [ids])).map((r) => r.user_id));
  const locks = new Map<string, Date | null>(); for (const email of new Set(rows.map((r) => r.email))) locks.set(email, await lockedUntil(email));
  return rows.map((r) => {
    const lock = r.status === 'active' ? locks.get(r.email) ?? null : null; const at = last.get(r.user_id);
    return { agencyId: r.agency_id, agency: r.agency, userId: r.user_id, name: r.name, email: r.email, role: r.role, state: r.status === 'invited' ? 'invited' : r.status !== 'active' ? 'off' : lock ? 'locked' : 'active', lockedUntil: lock, lastSignIn: at ? dayIn(DEFAULT_ZONE, new Date(at)) : null,
      twoStep: r.two_factor === true || keys.has(r.user_id), invitation: r.status === 'invited' && r.invited_at && r.expires_at ? { sentAt: r.invited_at, expiresAt: r.expires_at, expired: new Date(r.expires_at) < now() } : null, operator: r.operator };
  });
}

/** By the whole address, or by at least three letters of the name. Part of an address finds nothing: that would list who works somewhere. */
export async function findPeople(o: Operator, text: string): Promise<{ people: PersonView[]; more: boolean }> {
  const said = text.trim().replace(/\s+/g, ' '); const byEmail = said.includes('@');
  if (byEmail && !z.email().safeParse(said).success) throw fieldError('text', 'Enter the whole email address.');
  if (!byEmail && (said.match(/\p{L}/gu) ?? []).length < LETTERS) throw fieldError('text', `Enter at least ${LETTERS} letters of the name, or the whole email address.`);
  const rows = await query<Row>(`${SELECT} where ($1::uuid is null or m.agency_id = $1) and ${byEmail ? 'lower(u.email) = lower($2)' : `u.name ilike '%' || $2 || '%'`} order by u.name, a.name limit ${MOST + 1}`, [o.scopeAgencyId, byEmail ? said : said.replace(/[\\%_]/g, '\\$&')]);
  const people = await withSignIns(rows.slice(0, MOST));
  // Who was looked for and who was found stay out: the trail says that somebody looked, how, and how much came back.
  await consoleAudit(o, { action: 'people.search', area: 'people', agencyId: o.scopeAgencyId, summary: `Looked for a staff account by ${byEmail ? 'email address' : 'name'}: ${count(people.length, 'result')}.`, after: { by: byEmail ? 'email' : 'name', results: people.length } });
  return { people, more: rows.length > MOST };
}

/** The other agencies where this person can sign in. There is one sign-in for all of them. */
const elsewhere = (agencyId: string, userId: string) => query<{ id: string; name: string }>(`select a.id, a.name from membership m join agency a on a.id = m.agency_id where m.user_id = $1 and m.agency_id <> $2 and m.status = 'active' order by a.name`, [userId, agencyId]);
async function personOf(agencyId: string, userId: string): Promise<PersonView> { const [r] = await query<Row>(`${SELECT} where m.agency_id = $1 and m.user_id = $2`, [agencyId, userId]); if (!r) throw notFound('Person'); return (await withSignIns([r]))[0]!; }
export async function personPage(o: Operator, agencyId: string, userId: string) {
  const agency = await loadAgency(agencyId); const p = await personOf(agencyId, userId); const recovery = p.state === 'active' || p.state === 'locked' ? await recoveryOf(o, agencyId) : null; const only = recovery?.only_admin?.user_id === userId;
  const others = await elsewhere(agencyId, userId);
  return { person: p, sessions: (await liveSessions(userId)).length, /** Signing out ends these too. An Operator of one agency learns only that they exist, because they cannot do it. */ elsewhere: { any: others.length > 0, names: o.scopeAgencyId ? [] : others.map((a) => a.name) }, topics: await topicsOf(agency as unknown as Parameters<typeof topicsOf>[0]),
    /** Only the one administrator whom nobody at the agency can let back in goes this way. */
    recovery: only ? { waiting: recovery!.requests.some((r) => r.user_id === userId && r.state === 'asked') } : null };
}

/** An Operator's own way in is not a matter of an agency: another Operator would otherwise lock them out, or open a lock, through a side door. */
function notOperator(p: PersonView): void { if (p.operator) throw forbidden('This person is an Operator too. Their sign-in is managed on the Operators page.'); }
export async function unlock(o: Operator, agencyId: string, userId: string): Promise<void> {
  const p = await personOf(agencyId, userId); notOperator(p); if (p.state !== 'locked') throw conflict('This sign-in is not locked.');
  await recordSignIn({ email: p.email, userId, ip: o.ip, userAgent: o.userAgent, outcome: 'unlocked', method: 'operator' });
  await consoleAudit(o, { action: 'people.unlock', area: 'people', agencyId, target: userId, summary: `Unlocked the sign-in of ${p.name} at ${p.agency}.`, agencySummary: `Unlocked the sign-in of ${p.name}. The password stays the same.` });
}
export async function signOut(o: Operator, agencyId: string, userId: string): Promise<{ ended: number }> {
  const p = await personOf(agencyId, userId); notOperator(p); const others = await elsewhere(agencyId, userId);
  if (o.scopeAgencyId && others.length) throw forbidden('This person also works at another agency, and signing out would end their work there. An Operator for all agencies can do it.');
  const ended = await endAllSessions(userId);
  // Every agency where the person was signed out finds it in its own history. None of them reads there that the person works somewhere else.
  for (const a of [{ id: agencyId, name: p.agency }, ...others]) {
    await inAgency(a.id, () => endPacks(a.id, userId));
    // The request that this follows is the first agency's. Its number says nothing to the others, so it does not stand in their history.
    await consoleAudit(a.id === agencyId ? o : { ...o, reference: undefined }, { action: 'people.sign_out', area: 'people', agencyId: a.id, target: userId, summary: `Signed ${p.name} of ${a.name} out everywhere (${count(ended, 'session')}).`, agencySummary: `Signed ${p.name} out everywhere (${count(ended, 'session')}).` });
  }
  return { ended };
}

type P = { Params: { id: string; user: string } };
const looks = async (request: FastifyRequest): Promise<Operator> => { const o = await requireOperator(request); if (!mayAny(o, NEEDS)) throw forbidden('Your Operator account does not have the permission to help people at agencies.'); return o; };
export async function peopleRoutes(app: FastifyInstance): Promise<void> {
  const at = '/api/console/agencies/:id/people/:user'; const idOf = (request: FastifyRequest<P>) => ({ agency: z.uuid().parse(request.params.id), user: z.string().min(1).max(200).parse(request.params.user) });
  const read = async (request: FastifyRequest<P>) => { const o = await looks(request); const i = idOf(request); assertAgencyScope(o, i.agency); return { o, ...i }; };
  const change = async (request: FastifyRequest<P>) => { const o = await requireOperator(request, 'tenants.manage'); const i = idOf(request); assertAgencyScope(o, i.agency); await requireConfirmed(request, o); return { o, ...i }; };
  // A POST, so that no name or address stands in the address of a request or in a log of them.
  app.post('/api/console/people/search', async (request) => { const o = await looks(request); return findPeople(o, z.object({ text: z.string().max(200) }).parse(request.body).text); });
  app.get<P>(at, async (request) => { const { o, agency, user } = await read(request); return personPage(o, agency, user); });
  app.get<P>(`${at}/why`, async (request) => {
    const { o, agency, user } = await read(request); const topic = z.object({ topic: z.string().min(3, 'Page or feature is required.').max(120) }).parse(request.query).topic; const answer = await whyNot(agency, user, topic);
    await consoleAudit(o, { action: 'people.why', area: 'people', agencyId: agency, target: user, summary: `Checked why a person does not see something: ${answer.title}.`, after: { topic, answer: answer.code } }); return answer;
  });
  app.post<P>(`${at}/unlock`, async (request) => { const { o, agency, user } = await change(request); await unlock(o, agency, user); return { ok: true }; });
  app.post<P>(`${at}/sign-out`, async (request) => { const { o, agency, user } = await change(request); return signOut(o, agency, user); });
}
