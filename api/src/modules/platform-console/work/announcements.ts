// Announcements: news, a change that needs action, or planned work, written once for the staff of chosen agencies. What is sent is never edited: a correction is a new version that says so.
// Precedents: Intercom's news (audience, preview, who has read it) and Slack's required acknowledgment. Staff see it in the line under the top bar and on What's new; members never do.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { atOnce, query, queryAs } from '../../../db/client.js';
import { addDays, dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { requireMember, type Ctx } from '../../../lib/context.js';
import { badRequest, conflict, fieldError, forbidden, notFound, HttpError } from '../../../lib/errors.js';
import { count, usDay } from '../../../lib/words.js';
import { defineAction } from '../../../platform/actions.js';
import { hasRole, holdersOf } from '../../../platform/by-role.js';
import { registerDdl } from '../../../platform/ddl.js';
import { button, mailIn } from '../../messaging/mail.js';
import { publicBaseUrl } from '../../scheduling/access.js';
import { consoleAudit, requireOperator, type Operator } from '../access.js';
import { requireConfirmed } from '../confirm.js';
import { reachesOutside } from '../outside.js';
import { SEAT_OUT } from '../usage.js';
import { audienceSchema, countiesInUse, openAgencies, reachOf, rings, rolesOf, STAFF, type Audience, type Reached, type Staff } from './announce-audience.js';
import { approvalKind, askApproval } from './approvals.js';
import { isLink, noPersonOrMail } from './plain-text.js';
import { changeTold } from './rule-changes.js';
import { addWaiting } from './waiting.js';

registerDdl(
  `create table if not exists pc_announcement (id uuid primary key default gen_random_uuid(), thread_id uuid not null, version integer not null default 1, kind text not null, title text not null, text text not null, link text, link_label text, act_by date, must_read boolean not null default false, email_admins boolean not null default false,
     audience jsonb not null, staff text[] not null default '{}', starts_on date not null, ends_on date not null, correction text, change_ref text, state text not null default 'draft', agencies uuid[] not null default '{}', people integer not null default 0, made_by text not null, made_by_name text not null, made_at timestamptz not null, updated_at timestamptz not null,
     sent_at timestamptz, sent_by_name text, approved_by_name text, down_at timestamptz, down_by_name text, down_reason text, unique (thread_id, version))`,
  `create index if not exists pc_announcement_live_idx on pc_announcement (state, starts_on, ends_on)`,
  `create table if not exists pc_announcement_read (announcement_id uuid not null, agency_id uuid not null references agency(id) on delete cascade, user_id text not null, at timestamptz not null, primary key (announcement_id, agency_id, user_id))`,
);

export const KINDS = { news: 'News', action: 'Change that needs action', planned: 'Planned work' } as const; export type Kind = keyof typeof KINDS;
/** `replaced`: a corrected version stands in its place. `waiting`: a second person has to approve it. */
type State = 'draft' | 'waiting' | 'sent' | 'replaced' | 'down';
interface Row { id: string; thread_id: string; version: number; kind: Kind; title: string; text: string; link: string | null; link_label: string | null; act_by: string | null; must_read: boolean; email_admins: boolean; audience: Audience; staff: Staff[]; starts_on: string; ends_on: string; correction: string | null; change_ref: string | null; state: State; agencies: string[]; people: number; made_by: string; made_by_name: string; made_at: Date; updated_at: Date; sent_at: Date | null; sent_by_name: string | null; approved_by_name: string | null; down_at: Date | null; down_by_name: string | null; down_reason: string | null }
const SELECT = `select p.*, p.act_by::text as act_by, p.starts_on::text as starts_on, p.ends_on::text as ends_on from pc_announcement p`;
const today = () => dayIn(DEFAULT_ZONE);
const phaseOf = (r: Pick<Row, 'state' | 'starts_on' | 'ends_on'>) => (r.state !== 'sent' ? r.state : r.starts_on > today() ? 'planned' : r.ends_on < today() ? 'ended' : 'sent');

/** What an Operator who is limited to one agency may touch: only an announcement that was written for that agency alone. */
const onlyFor = (r: Pick<Row, 'audience'>, agencyId: string) => r.audience.to === 'named' && r.audience.agencies.length === 1 && r.audience.agencies[0] === agencyId;
async function load(o: Operator, id: string): Promise<Row> { const [r] = await query<Row>(`${SELECT} where p.id::text = $1`, [id]); if (!r || (o.scopeAgencyId && !(await within(o.scopeAgencyId, [r])).length)) throw notFound('Announcement'); return r; }
/** Which of these an Operator of one agency may see. A version for that agency alone is not theirs either while the version it would replace stands at others: sending it takes that one away there. */
async function within(agencyId: string, rows: Row[]): Promise<Row[]> {
  const own = rows.filter((r) => onlyFor(r, agencyId)); const wide = new Set((await query<{ thread_id: string }>(`select thread_id from pc_announcement where thread_id = any($1::uuid[]) and state = 'sent' and agencies <> array[$2::uuid]`, [own.map((r) => r.thread_id), agencyId])).map((r) => r.thread_id));
  return own.filter((r) => !wide.has(r.thread_id));
}

// ---------- Writing ----------
const day = z.iso.date('Enter a date.'); const maybe = (n: number) => z.string().trim().max(n).nullish().transform((v) => v || null);
const input = z.object({ id: z.uuid().nullish(), kind: z.enum(Object.keys(KINDS) as [Kind, ...Kind[]]), title: z.string().trim().min(3, 'Title is required.').max(120), text: z.string().trim().min(3, 'Text is required.').max(3000), link: maybe(500), link_label: maybe(60), act_by: day.nullish().transform((v) => v || null), must_read: z.boolean().default(false), email_admins: z.boolean().default(false),
  audience: audienceSchema, staff: z.array(z.enum(Object.keys(STAFF) as [Staff, ...Staff[]])).default([]), starts_on: day, ends_on: day, correction: maybe(300), change_ref: z.uuid().nullish().transform((v) => v || null) });
type Input = z.output<typeof input>;
function check(o: Operator, i: Input, earlier: boolean): void {
  if (o.scopeAgencyId && !onlyFor({ audience: i.audience }, o.scopeAgencyId)) throw forbidden('Your Operator account is limited to one agency.');
  for (const k of ['title', 'text', 'link_label', 'correction'] as const) noPersonOrMail(k, i[k]);
  if (i.link && !isLink(i.link)) throw fieldError('link', 'Enter an app address, such as /calendar, or a web address that starts with https.');
  if (i.ends_on < i.starts_on) throw fieldError('ends_on', 'The end is before the start.'); if (i.ends_on > addDays(i.starts_on, 366)) throw fieldError('ends_on', 'Choose an end within a year of the start.');
  if (i.kind === 'action' && !i.act_by) throw fieldError('act_by', 'Act by is required.'); if (i.act_by && i.act_by < i.starts_on) throw fieldError('act_by', 'The day to act by is before the start.');
  if (i.kind === 'action' && !i.link) throw fieldError('link', 'Link is required.'); if (earlier && !i.correction) throw fieldError('correction', 'What was corrected is required.');
}
async function saveDraft(o: Operator, i: Input): Promise<string> {
  const old = i.id ? await load(o, i.id) : null; if (old && old.state !== 'draft') throw conflict(old.state === 'waiting' ? 'This announcement waits for approval. Take the request back to change it.' : 'A sent announcement is not changed. Write a correction.');
  check(o, i, (old?.version ?? 1) > 1); const at = now();
  const v = [i.kind, i.title, i.text, i.link, i.link ? i.link_label : null, i.kind === 'action' ? i.act_by : null, i.must_read, i.email_admins, JSON.stringify(i.audience), i.staff, i.starts_on, i.ends_on, i.correction, i.change_ref ?? old?.change_ref ?? null, at];
  const [r] = old ? await query<{ id: string }>(`update pc_announcement set kind=$1, title=$2, text=$3, link=$4, link_label=$5, act_by=$6, must_read=$7, email_admins=$8, audience=$9, staff=$10, starts_on=$11, ends_on=$12, correction=$13, change_ref=$14, updated_at=$15 where id=$16 and state='draft' returning id`, [...v, old.id])
    : await query<{ id: string }>(`with n as (select gen_random_uuid() as id) insert into pc_announcement (id, thread_id, kind, title, text, link, link_label, act_by, must_read, email_admins, audience, staff, starts_on, ends_on, correction, change_ref, updated_at, made_at, made_by, made_by_name) select n.id, n.id, $1,$2,$3,$4,$5,$6::date,$7::boolean,$8::boolean,$9::jsonb,$10::text[],$11::date,$12::date,$13,$14,$15::timestamptz,$15::timestamptz,$16,$17 from n returning id`, [...v, o.user.id, o.user.name]);
  if (!r) throw conflict('Somebody changed this announcement meanwhile. Open it again.');
  await consoleAudit(o, { action: old ? 'announcement.save' : 'announcement.create', area: 'announcements', agencyId: o.scopeAgencyId, target: r.id, summary: `${old ? 'Changed' : 'Wrote'} the draft announcement “${i.title}”.`, after: { kind: i.kind, audience: i.audience, staff: i.staff, starts_on: i.starts_on, ends_on: i.ends_on } });
  return r.id;
}
/** A new version of what was sent, to be changed before it goes out. The earlier one stays in place until then. */
async function correct(o: Operator, id: string): Promise<string> {
  const r = await load(o, id); if (r.state !== 'sent') throw conflict('Only an announcement that is out can be corrected.');
  const [open] = await query<{ id: string }>(`select id from pc_announcement where thread_id = $1 and version > $2 and state in ('draft', 'waiting') limit 1`, [r.thread_id, r.version]); if (open) return open.id;
  const at = now(); const start = r.starts_on > today() ? r.starts_on : today(); const end = r.ends_on > start ? r.ends_on : addDays(start, 14);
  const [made] = await query<{ id: string }>(`insert into pc_announcement (thread_id, version, kind, title, text, link, link_label, act_by, must_read, email_admins, audience, staff, starts_on, ends_on, change_ref, made_by, made_by_name, made_at, updated_at) select thread_id, version + 1, kind, title, text, link, link_label, act_by, must_read, email_admins, audience, staff, $2::date, $3::date, change_ref, $4, $5, $6, $6 from pc_announcement where id = $1 on conflict (thread_id, version) do nothing returning id`, [r.id, start, end, o.user.id, o.user.name, at]);
  if (!made) throw conflict('Somebody else just began a correction. Open the announcement again.');
  await consoleAudit(o, { action: 'announcement.correct', area: 'announcements', agencyId: o.scopeAgencyId, target: made.id, summary: `Began a correction of the announcement “${r.title}”.` }); return made.id;
}

// ---------- Sending ----------
interface Payload { id: string; updated_at: string; agencies: string[]; /** Where an earlier version stands now and this one will not. */ leaves: string[] }
const ids = (reach: Reached[]) => reach.map((a) => a.id).sort();
/** The agencies where the version before it stands now and this one will not: for them, sending it is a taking down. */
async function leaving(threadId: string, id: string | null, reach: Reached[]): Promise<Array<{ id: string; real: boolean }>> {
  return query<{ id: string; real: boolean }>(`select a.id, coalesce(a.settings->'platform'->>'kind', '') = 'production' as real from agency a where a.status <> 'closed' and not (a.id = any($3::uuid[])) and exists (select 1 from pc_announcement p where p.thread_id = $1 and p.id is distinct from $2 and p.state = 'sent' and a.id = any(p.agencies)) order by a.id`, [threadId, id, ids(reach)]);
}
/** Every agency that sees a difference, and how many of them hold real records. The password and the second person go by these, not only by who hears the new words. */
const touched = (reach: Reached[], leaves: Array<{ real: boolean }>) => ({ all: reach.length + leaves.length, real: reach.filter(isReal).length + leaves.filter((a) => a.real).length });
const stale = (r: Row) => { if (r.ends_on < today()) throw fieldError('ends_on', 'The end has passed. Choose a later one.'); if (r.act_by && r.act_by < today()) throw fieldError('act_by', 'The day to act by has passed. Choose a later one.'); };
/** All of it or nothing: the new version, the end of the one before it, the emails and the audit trail. */
const publish = (o: Operator, r: Row, reach: Reached[], leaves: string[], from: State, approved: { by: string; asked: string } | null): Promise<void> => atOnce(async () => {
  const at = now(); const people = reach.reduce((n, a) => n + a.people, 0);
  // Held, so that no version of it is sent or taken down between this look and the change.
  await query(`select 1 from pc_announcement where thread_id = $1 order by version for update`, [r.thread_id]); if ((await leaving(r.thread_id, r.id, reach)).map((a) => a.id).join() !== leaves.join()) throw conflict('Where the earlier version stands has changed meanwhile. Send it again.');
  const [mine] = await query(`update pc_announcement set state = 'sent', agencies = $2, people = $3, sent_at = $4, sent_by_name = $5, approved_by_name = $6 where id = $1 and state = $7 and updated_at = $8 returning id`, [r.id, ids(reach), people, at, approved?.asked ?? o.user.name, approved?.by ?? null, from, r.updated_at]); if (!mine) throw conflict('Somebody already sent or changed this announcement.');
  // The version before it goes at the same moment, for every agency that had it, and so does its email that has not left yet.
  for (const old of await query<{ id: string; agencies: string[] }>(`update pc_announcement set state = 'replaced' where thread_id = $1 and id <> $2 and state = 'sent' returning id, agencies`, [r.thread_id, r.id])) await stopMails(old);
  if (r.email_admins) await mailAdmins(r, reach);
  // An Operator of one agency has no part in rule changes, which belong to all.
  if (r.change_ref && !o.scopeAgencyId) await noteTold(o, r.change_ref);
  const what = `“${r.title}”${r.version > 1 ? ' (corrected)' : ''}`; if (reach.length !== 1) await consoleAudit(o, { action: 'announcement.send', area: 'announcements', target: r.id, summary: `Sent the announcement ${what} to ${count(reach.length, 'agency', 'agencies')}.`, after: { agencies: reach.length, people, kind: r.kind } });
  for (const a of reach) await consoleAudit(o, { action: 'announcement.send', area: 'announcements', agencyId: a.id, target: r.id, summary: `Sent the announcement ${what}.`, agencySummary: `SupportSync sent an announcement to staff: ${what}.` });
  for (const id of leaves) await consoleAudit(o, { action: 'announcement.down', area: 'announcements', agencyId: id, target: r.id, summary: `The corrected announcement ${what} does not go to this agency any more.`, agencySummary: `SupportSync took down an announcement to staff: ${what}.` });
});
const stopMails = (r: Pick<Row, 'id' | 'agencies'>) => query(`update outbox_message set status = 'cancelled' where agency_id = any($1::uuid[]) and status = 'queued' and meta->>'announcement' = $2`, [r.agencies, r.id]);
/** The rule change this announcement was written for now counts as told. A change that nobody confirmed yet, or that is closed, stays as it is: the announcement is out all the same. */
async function noteTold(o: Operator, change: string): Promise<void> { try { await changeTold(o, change); } catch (e) { if (!(e instanceof HttpError)) throw e; } }
/** An email for administrators. An agency with made-up records gets none, whatever is chosen. */
async function mailAdmins(r: Row, reach: Reached[]): Promise<void> {
  const { queueOutbox } = await import('../../scheduling/tables.js'); const at = now();
  for (const a of reach) {
    if (!(await reachesOutside(a.id, 'email'))) continue; const later = r.starts_on > dayIn(a.timezone) ? new Date(`${r.starts_on}T16:00:00Z`) : null;
    const people = await holdersOf(a.id, ['agency_admin']); const mails = await query<{ email: string }>(`select email from "user" where id = any($1::text[])`, [people.map((p) => p.user_id)]);
    for (const m of mails) await queueOutbox({ agencyId: a.id, channel: 'email', to: m.email, kind: 'service_notice', meta: { staff: true, product: true, announcement: r.id }, at, sendAfter: later, subject: `SupportSync: ${r.version > 1 ? 'Correction: ' : ''}${r.title}`,
      body: mailIn('en', r.title, r.correction ? `Corrected: ${r.correction}` : null, ...r.text.split(/\n+/), r.act_by ? `Act by ${usDay(r.act_by)}.` : null, button('Open SupportSync', `${publicBaseUrl()}/whats-new`)) });
  }
}
const isReal = (a: Reached) => a.kind === 'production';
/** Goes out at once, or asks a second person when more than one real agency hears it. */
async function send(o: Operator, id: string): Promise<{ state: 'sent' | 'waiting'; agencies: number; people: number }> {
  const r = await load(o, id); if (r.state !== 'draft') throw conflict('This announcement is not a draft any more.'); stale(r); if (r.version > 1 && !r.correction) throw fieldError('correction', 'What was corrected is required.');
  const reach = await reachOf(r.audience, r.staff); if (!reach.length) throw badRequest('No agency fits this audience.'); const people = reach.reduce((n, a) => n + a.people, 0); if (!people) throw badRequest('Nobody at these agencies does this work yet.');
  const leaves = await leaving(r.thread_id, r.id, reach); const { all, real } = touched(reach, leaves); if (real <= 1) { await publish(o, r, reach, leaves.map((a) => a.id), 'draft', null); return { state: 'sent', agencies: reach.length, people }; }
  // Held first, so that nobody changes it between the question and the answer.
  const [held] = await query(`update pc_announcement set state = 'waiting' where id = $1 and state = 'draft' and updated_at = $2 returning id`, [r.id, r.updated_at]); if (!held) throw conflict('Somebody changed this announcement meanwhile. Open it again.');
  try {
    await askApproval(o, { kind: 'announcement', title: `Send “${r.title}” to ${count(reach.length, 'agency', 'agencies')}`, summary: r.text, reach: all, payload: { id: r.id, updated_at: new Date(r.updated_at).toISOString(), agencies: ids(reach), leaves: leaves.map((a) => a.id) } satisfies Payload,
      changes: [{ what: 'Kind', after: KINDS[r.kind] }, { what: 'Agencies', after: `${count(reach.length, 'agency', 'agencies')}, ${count(reach.filter(isReal).length, 'real agency', 'real agencies')}` }, ...(leaves.length ? [{ what: 'No longer shown at', after: `${count(leaves.length, 'agency', 'agencies')}, ${count(leaves.filter((a) => a.real).length, 'real agency', 'real agencies')}` }] : []), { what: 'Staff', after: `${r.staff.length ? r.staff.map((s) => STAFF[s].label).join(', ') : 'Everyone'}, ${count(people, 'person', 'people')}` }, { what: 'Shown', after: `${usDay(r.starts_on)} to ${usDay(r.ends_on)}` },
        ...(r.act_by ? [{ what: 'Act by', after: usDay(r.act_by) }] : []), ...(r.link ? [{ what: 'Link', after: r.link }] : []), ...(r.correction ? [{ what: 'Corrects an earlier version', after: r.correction }] : []), ...(r.must_read ? [{ what: 'Must be marked as read', after: 'Yes' }] : []), ...(r.email_admins ? [{ what: 'Email to administrators', after: 'Yes' }] : [])] });
  } catch (e) { await query(`update pc_announcement set state = 'draft' where id = $1 and state = 'waiting'`, [r.id]); throw e; }
  return { state: 'waiting', agencies: reach.length, people };
}
approvalKind<Payload>('announcement', { label: 'Announcement', needs: 'operations.manage',
  apply: async (p, approver, asked) => {
    const [r] = await query<Row>(`${SELECT} where p.id = $1`, [p.id]); if (!r || r.state !== 'waiting' || new Date(r.updated_at).toISOString() !== p.updated_at) throw conflict('The announcement is not as it was when this was asked.');
    stale(r); const reach = await reachOf(r.audience, r.staff); if (ids(reach).join() !== p.agencies.join()) throw conflict('The agencies that fit the audience have changed since this was asked. Take the request back and send it again.');
    await publish(approver, r, reach, p.leaves, 'waiting', { by: approver.user.name, asked: asked.byName }); return `Sent to ${count(reach.length, 'agency', 'agencies')}.`;
  },
  dropped: async (p) => { await query(`update pc_announcement set state = 'draft' where id = $1 and state = 'waiting'`, [p.id]); } });

const takeDown = (o: Operator, r: Row, reason: string): Promise<void> => atOnce(async () => {
  const [gone] = await query(`update pc_announcement set state = 'down', down_at = $2, down_by_name = $3, down_reason = $4 where id = $1 and state = 'sent' returning id`, [r.id, now(), o.user.name, reason]); if (!gone) throw conflict('This announcement is not out.');
  // An email that has not left yet stays here.
  await stopMails(r);
  await consoleAudit(o, { action: 'announcement.down', area: 'announcements', agencyId: r.agencies.length === 1 ? r.agencies[0]! : null, target: r.id, summary: `Took down the announcement “${r.title}”.`, reason, agencySummary: r.agencies.length === 1 ? `SupportSync took down the announcement “${r.title}”.` : null });
});

// ---------- Who has read it ----------
interface ReadLine { agency_id: string; name: string; kind: string; people: number; read: number; admins: number; admins_read: number }
/** Counts for each agency, of the people who do this work now. Who exactly has not read it is the agency's own business. */
async function readBy(r: Pick<Row, 'id' | 'agencies' | 'staff'>): Promise<ReadLine[]> {
  if (!r.agencies.length) return [];
  return query<ReadLine>(`select a.id as agency_id, a.name, coalesce(a.settings->'platform'->>'kind', 'demo') as kind, count(x.user_id) filter (where x.wanted)::int as people, count(x.at) filter (where x.wanted)::int as read, count(x.user_id) filter (where x.admin)::int as admins, count(x.at) filter (where x.admin)::int as admins_read
    from agency a left join lateral (select m.user_id, d.at, (cardinality($3::text[]) = 0 or k.keys && $3::text[]) as wanted, ('agency_admin' = any(k.keys) and (cardinality($3::text[]) = 0 or k.keys && $3::text[])) as admin from membership m join "user" u on u.id = m.user_id cross join lateral (select held_role_keys(m.agency_id, m.user_id) as keys) k
      left join pc_announcement_read d on d.announcement_id = $1 and d.agency_id = m.agency_id and d.user_id = m.user_id where m.agency_id = a.id and m.status = 'active' and u.email not like '%@system.supportsync.invalid' and not (${SEAT_OUT})) x on true
    where a.id = any($2::uuid[]) and a.status <> 'closed' group by a.id, a.name, a.settings order by a.name`, [r.id, r.agencies, rolesOf(r.staff)]);
}
/** An important one that administrators have left unread for three days is worth a call. */
addWaiting('announcements', { label: 'Announcements', needs: 'operations.manage', read: async (o) => {
  const rows = (await query<Row>(`${SELECT} where p.state = 'sent' and p.must_read and p.starts_on <= $1 and p.ends_on >= $2 order by p.starts_on`, [addDays(today(), -3), today()])).filter((r) => !o.scopeAgencyId || onlyFor(r, o.scopeAgencyId)); const out = [];
  for (const r of rows) {
    const late = (await readBy(r)).filter((a) => a.admins > 0 && a.admins_read < a.admins); if (!late.length) continue; const one = late.length === 1 ? late[0]! : null;
    out.push({ key: `announcement:${r.id}`, group: 'agency' as const, title: `${one ? `An administrator of ${one.name} has` : `Administrators of ${late.length} agencies have`} not read “${r.title}”`, why: r.act_by ? `They have to act by ${usDay(r.act_by)}` : 'It must be marked as read', to: `/console/announcements?id=${r.id}`, agencyId: one?.agency_id ?? null, agency: one?.name ?? null, due: r.act_by, since: r.sent_at, tone: r.act_by && r.act_by <= addDays(today(), 7) ? 'warn' as const : null });
  }
  return out;
} });

// ---------- In the agency app ----------
export interface StaffNotice { id: string; kind: Kind; title: string; text: string; link: string | null; link_label: string | null; act_by: string | null; must_read: boolean; correction: string | null; sent_at: Date; read: boolean }
type Reader = Pick<Ctx, 'agency' | 'user' | 'role' | 'support' | 'auditor'>;
/** What stands for this person today. Somebody who only looks in (SupportSync's own staff, an outside auditor) is told nothing and counts as nobody. */
export async function announcementsFor(ctx: Reader): Promise<StaffNotice[]> {
  if (ctx.support || ctx.auditor) return [];
  const rows = await queryAs<Omit<StaffNotice, 'read'> & { staff: Staff[] }>('controls', `select id, kind, title, text, link, link_label, act_by::text as act_by, must_read, correction, sent_at, staff from pc_announcement where state = 'sent' and $1::uuid = any(agencies) and starts_on <= $2 and ends_on >= $2 order by (kind = 'action') desc, sent_at desc limit 50`, [ctx.agency.id, dayIn(ctx.agency.timezone)]);
  const mine = rows.filter((r) => !r.staff.length || hasRole(ctx, ...rolesOf(r.staff))); if (!mine.length) return [];
  const read = new Set((await query<{ id: string }>(`select announcement_id as id from pc_announcement_read where agency_id = $1 and user_id = $2 and announcement_id = any($3::uuid[])`, [ctx.agency.id, ctx.user.id, mine.map((r) => r.id)])).map((r) => r.id));
  return mine.map(({ staff: _staff, ...r }) => ({ ...r, read: read.has(r.id) }));
}
defineAction({ name: 'list_announcements', title: 'Announcements', effect: 'read', permission: [], description: 'What SupportSync told the staff of this agency and still holds: news, changes that need action with their date, and planned work.', input: z.object({}), run: async (ctx) => ({ announcements: await announcementsFor(ctx) }) });

// ---------- Routes ----------
type P = { Params: { id: string } }; const idOf = (request: FastifyRequest<P>) => z.uuid().parse(request.params.id);
export async function announcementRoutes(app: FastifyInstance): Promise<void> {
  const may = (request: FastifyRequest) => requireOperator(request, 'operations.manage');
  app.get('/api/console/announcements', async (request) => {
    const o = await requireOperator(request); const every = await query<Row>(`${SELECT} order by p.updated_at desc limit 500`); const all = o.scopeAgencyId ? await within(o.scopeAgencyId, every) : every; const of = o.scopeAgencyId ? null : await rings();
    const reads = new Map((await query<{ id: string; n: number }>(`select announcement_id as id, count(*)::int as n from pc_announcement_read where announcement_id = any($1::uuid[]) group by 1`, [all.map((r) => r.id)])).map((r) => [r.id, r.n])); const agencies = (await openAgencies()).filter((a) => !o.scopeAgencyId || a.id === o.scopeAgencyId);
    return { today: today(), announcements: all.filter((r) => r.state !== 'replaced').map((r) => ({ id: r.id, version: r.version, kind: r.kind, title: r.title, state: phaseOf(r), agencies: r.agencies.length, people: r.people, read: reads.get(r.id) ?? 0, starts_on: r.starts_on, ends_on: r.ends_on, act_by: r.act_by, must_read: r.must_read, by: r.sent_by_name ?? r.made_by_name, updated_at: r.sent_at ?? r.updated_at })),
      choices: { agencies: agencies.map((a) => ({ value: a.id, label: a.name })), counties: o.scopeAgencyId ? [] : await countiesInUse(), rings: of ? [...new Set(of.values())].sort() : null, only: o.scopeAgencyId } };
  });
  app.get<P>('/api/console/announcements/:id', async (request) => {
    const o = await requireOperator(request); const r = await load(o, idOf(request)); const versions = (await query<Row>(`${SELECT} where p.thread_id = $1 order by p.version desc`, [r.thread_id])).filter((v) => !o.scopeAgencyId || onlyFor(v, o.scopeAgencyId));
    return { announcement: { ...r, state: phaseOf(r) }, reads: await readBy(r), versions: versions.map((v) => ({ id: v.id, version: v.version, state: phaseOf(v), title: v.title, correction: v.correction, sent_at: v.sent_at, by: v.sent_by_name ?? v.made_by_name })) };
  });
  app.post('/api/console/announcements/preview', async (request) => {
    const o = await may(request); const b = z.object({ audience: audienceSchema, staff: input.shape.staff, /** The draft it is about: a correction also counts where the earlier version stands. */ id: z.uuid().nullish() }).parse(request.body); if (o.scopeAgencyId && !onlyFor({ audience: b.audience }, o.scopeAgencyId)) throw forbidden('Your Operator account is limited to one agency.');
    const draft = b.id ? await load(o, b.id) : null; const reach = await reachOf(b.audience, b.staff); const leaves = draft ? await leaving(draft.thread_id, draft.id, reach) : []; return { agencies: reach.map(({ id, name, kind, people }) => ({ id, name, kind, people })), people: reach.reduce((n, a) => n + a.people, 0), leaves: leaves.length, needs_approval: touched(reach, leaves).real > 1 };
  });
  app.post('/api/console/announcements', async (request) => { const o = await may(request); return { id: await saveDraft(o, input.parse(request.body)) }; });
  app.post<P>('/api/console/announcements/:id/send', async (request) => {
    const o = await may(request); const r = await load(o, idOf(request)); if (r.state === 'draft') { const reach = await reachOf(r.audience, r.staff); if (touched(reach, await leaving(r.thread_id, r.id, reach)).all > 1) await requireConfirmed(request, o); } return send(o, r.id);
  });
  app.post<P>('/api/console/announcements/:id/correct', async (request) => { const o = await may(request); return { id: await correct(o, idOf(request)) }; });
  app.post<P>('/api/console/announcements/:id/down', async (request) => { const o = await may(request); const b = z.object({ reason: z.string().trim().min(3, 'Reason is required.').max(500) }).parse(request.body); const r = await load(o, idOf(request)); if (r.agencies.length > 1) await requireConfirmed(request, o); await takeDown(o, r, b.reason); return { ok: true }; });
  app.delete<P>('/api/console/announcements/:id', async (request) => {
    const o = await may(request); const r = await load(o, idOf(request)); const [gone] = await query(`delete from pc_announcement where id = $1 and state = 'draft' returning id`, [r.id]); if (!gone) throw conflict('Only a draft can be deleted.');
    await consoleAudit(o, { action: 'announcement.delete', area: 'announcements', agencyId: o.scopeAgencyId, target: r.id, summary: `Deleted the draft announcement “${r.title}”.` }); return { ok: true };
  });
  /** A person dismissed it, or marked it as read. */
  app.post<P>('/api/announcements/:id/read', async (request) => {
    const ctx = await requireMember(request); const id = idOf(request); if (!(await announcementsFor(ctx)).some((a) => a.id === id)) throw notFound('Announcement');
    await query(`insert into pc_announcement_read (announcement_id, agency_id, user_id, at) values ($1,$2,$3,$4) on conflict do nothing`, [id, ctx.agency.id, ctx.user.id, now()]); return { ok: true };
  });
}
