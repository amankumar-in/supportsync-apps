// Playbooks: step-by-step guides for what is done again and again, so that it is done the same good way every time. They are shipped with a first set that Operators change; each change
// is a new version, and a run keeps the steps it began with. Precedents: Process Street, Trainual. Runs are in playbook-runs.ts, the shipped set in playbooks-shipped.ts.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { atOnce, query } from '../../../db/client.js';
import { across } from '../../../db/scope.js';
import { now } from '../../../lib/clock.js';
import { badRequest, conflict, fieldError, forbidden, logFailure, notFound } from '../../../lib/errors.js';
import { every } from '../../../lib/jobs.js';
import { count, usDay } from '../../../lib/words.js';
import { registerDdl } from '../../../platform/ddl.js';
import { assertAgencyScope, consoleAudit, requireOperator, type Operator } from '../access.js';
import { isLink, noPerson } from './plain-text.js';
import { CHECK_KEYS, CHECKS } from './playbook-checks.js';
import { addNote, assertWorks, begin, changeStep, endRun, listRuns, lookAtAll, runPage, setLead, today, WORKS, type Play } from './playbook-runs.js';
import { SHIPPED_PLAYBOOKS, type For, type PlayStep } from './playbooks-shipped.js';
import { assertOperator, mailOperators, operatorsFor } from './tell-operators.js';
import { mayAny } from './waiting.js';

registerDdl(
  `create table if not exists pc_playbook (id uuid primary key default gen_random_uuid(), key text unique, title text not null, about text not null, "for" text not null, steps jsonb not null, version integer not null default 1, every_months integer, next_on date, owner_id text, archived_at timestamptz, updated_at timestamptz not null, updated_by_name text)`,
  `create table if not exists pc_playbook_version (playbook_id uuid not null references pc_playbook(id) on delete cascade, version integer not null, title text not null, about text not null, steps jsonb not null, at timestamptz not null, by_name text not null, primary key (playbook_id, version))`,
);
interface Row extends Play { key: string | null; about: string; every_months: number | null; next_on: string | null; owner_id: string | null; owner: string | null; updated_at: Date; updated_by_name: string | null }
const SELECT = `select p.*, p.next_on::text as next_on, u.name as owner from pc_playbook p left join "user" u on u.id = p.owner_id where p.archived_at is null`;
const load = async (id: string): Promise<Row> => { const [r] = await query<Row>(`${SELECT} and p.id = $1`, [id]); if (!r) throw notFound('Playbook'); return r; };

/** The same day some months later, or the last day of a shorter month. */
export function addMonths(day: string, n: number): string { const [y, m, d] = day.split('-').map(Number) as [number, number, number]; const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)); return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(d, last.getUTCDate()))).toISOString().slice(0, 10); }
/** Puts the shipped playbooks into the console, once each. The ones on a schedule begin on the first day of the next month. */
export async function shipPlaybooks(): Promise<void> {
  const have = new Set((await query<{ key: string }>(`select key from pc_playbook where key is not null`)).map((r) => r.key)); const first = addMonths(`${today().slice(0, 8)}01`, 1);
  for (const p of SHIPPED_PLAYBOOKS) if (!have.has(p.key)) await atOnce(async () => {
    const [r] = await query<{ id: string }>(`insert into pc_playbook (key, title, about, "for", steps, every_months, next_on, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (key) do nothing returning id`, [p.key, p.title, p.about, p.for, JSON.stringify(p.steps), p.every ?? null, p.every ? first : null, now()]);
    if (r) await query(`insert into pc_playbook_version (playbook_id, version, title, about, steps, at, by_name) values ($1,1,$2,$3,$4,$5,'SupportSync')`, [r.id, p.title, p.about, JSON.stringify(p.steps), now()]);
  });
}

// ---------- Changing a playbook ----------
const words = z.string().trim(); const maybe = (n: number) => words.max(n).nullish().transform((v) => v || null);
const step = z.object({ key: maybe(60), title: words.min(3, 'Step is required.').max(160), how: maybe(500), to: maybe(300), auto: z.enum(CHECK_KEYS).nullish().transform((v) => v || null), day: z.number({ error: 'Day is required.' }).int().min(0, 'Enter 0 or more.').max(400, 'Enter 400 or fewer.'), proof: maybe(200), source: z.object({ label: words.min(2, 'Source is required.').max(120), url: words.max(500), confirmed: z.boolean().default(false) }).nullish().transform((v) => v || null) });
const input = z.object({ title: words.min(3, 'Title is required.').max(120), about: words.min(3, 'About is required.').max(200), for: z.enum(['agency', 'company', 'operator']), steps: z.array(step).min(1, 'Add a step.').max(60), version: z.number().int().optional() });
/** A time limit that is called a rule needs the page where it is written. */
const DEADLINE = /\b(?:\d+|one|two|three|five|six|seven|ten|thirty|sixty)\s+(?:business |calendar |working )?(?:hours?|days?|months?|years?)\b/i; const RULE = /\b(?:law|legal|federal|state rule|regulation|hipaa|statute|cfr|deadline)\b/i;
function check(i: z.output<typeof input>): PlayStep[] {
  return i.steps.map((s, n) => {
    const at = `steps.${n}`; for (const k of ['title', 'how', 'proof'] as const) noPerson(`${at}.${k}`, s[k]); if (s.to && !isLink(s.to.replace(':agency', 'x'))) throw fieldError(`${at}.to`, 'Enter an address in the console, or a web address that starts with https.'); if (s.to?.includes(':agency') && i.for !== 'agency') throw fieldError(`${at}.to`, 'This playbook is not about one agency.');
    if (s.auto && CHECKS[s.auto].for !== i.for) throw fieldError(`${at}.auto`, 'This check does not fit the playbook.'); if (s.source && !/^https:\/\//.test(s.source.url)) throw fieldError(`${at}.source.url`, 'Enter a web address that starts with https.');
    const said = `${s.title} ${s.how ?? ''}`; if (!s.source && DEADLINE.test(said) && RULE.test(said)) throw fieldError(`${at}.how`, 'Add the page where this deadline is written.');
    return { ...s, key: s.key ?? randomUUID().slice(0, 8) };
  });
}
async function keep(o: Operator, id: string, version: number, v: { title: string; about: string; steps: PlayStep[] }): Promise<void> {
  await atOnce(async () => {
    const [r] = await query(`update pc_playbook set title = $3, about = $4, steps = $5, version = version + 1, updated_at = $6, updated_by_name = $7 where id = $1 and version = $2 and archived_at is null returning id`, [id, version, v.title, v.about, JSON.stringify(v.steps), now(), o.user.name]); if (!r) throw conflict('Somebody changed this playbook meanwhile. Open it again.');
    await query(`insert into pc_playbook_version (playbook_id, version, title, about, steps, at, by_name) values ($1,$2,$3,$4,$5,$6,$7)`, [id, version + 1, v.title, v.about, JSON.stringify(v.steps), now(), o.user.name]);
  });
}

// ---------- By itself ----------
/** Starts what is due. The date moves on in the same step, so two servers never start it twice; after a long pause it starts once and not for every time that was missed. */
export async function startDue(): Promise<number> {
  return across('jobs', async () => {
    try { await shipPlaybooks(); } catch (e) { logFailure('Bringing in the shipped playbooks')(e); } let n = 0;
    // One that cannot be started, or whose lead cannot be mailed, must not keep the others from starting.
    for (const p of await query<Row>(`${SELECT} and p.every_months is not null and p.next_on <= $1 order by p.next_on, p.title`, [today()])) try {
      let next = p.next_on!; while (next <= today()) next = addMonths(next, p.every_months!);
      const id = await atOnce(async () => { const [mine] = await query(`update pc_playbook set next_on = $2 where id = $1 and next_on = $3 returning id`, [p.id, next, p.next_on]); return mine ? begin(p, { agencyId: null, userId: null, subject: null, leadId: p.owner_id, startedOn: today(), by: 'SupportSync', scheduledFor: p.next_on }) : null; });
      if (!id) continue; n++; await consoleAudit(null, { action: 'playbook.start', area: 'playbooks', target: id, summary: `“${p.title}” started by itself.` }); await mailOperators([p.owner_id], `${p.title} has started`, `You lead it. ${count(p.steps.length, 'step')}.`, { label: 'Open the playbook', path: `/console/playbooks/runs/${id}` });
    } catch (e) { logFailure(`Starting the playbook ${p.id}`)(e); }
    return n;
  });
}
every(startDue, 60 * 60_000);
every(lookAtAll, 60 * 60_000);

/** For the search of the console: what this person may start. */
export async function findPlaybooks(o: Operator, text: string): Promise<Array<{ name: string; about: string; to: string }>> {
  const all = await query<Row>(`${SELECT} order by p.title`); const wanted = text.trim().toLowerCase().split(/\s+/).filter(Boolean); if (!wanted.length) return [];
  return all.filter((p) => (!o.scopeAgencyId || p.for === 'agency') && wanted.every((w) => `${p.title} ${p.about} ${p.steps.map((s) => s.title).join(' ')}`.toLowerCase().includes(w))).slice(0, 10).map((p) => ({ name: p.title, about: p.about, to: `/console/playbooks?start=${p.id}` }));
}

// ---------- Routes ----------
type P = { Params: { id: string; step: string } }; const idOf = (request: FastifyRequest<P>) => z.uuid().parse(request.params.id); const day = z.iso.date('Enter a date.'); const who = z.string().max(80).nullish().transform((v) => v || null);
export async function playbookRoutes(app: FastifyInstance): Promise<void> {
  const edits = async (request: FastifyRequest) => { const o = await requireOperator(request, 'operations.manage'); if (o.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.'); return o; };
  app.get('/api/console/playbooks', async (request) => {
    const o = await requireOperator(request); await shipPlaybooks(); const rows = (await query<Row>(`${SELECT} order by p.title`)).filter((p) => !o.scopeAgencyId || p.for === 'agency');
    return { today: today(), may: mayAny(o, WORKS), playbooks: rows.map((p) => { const own = SHIPPED_PLAYBOOKS.find((s) => s.key === p.key); return { ...p, shipped: Boolean(own), changed: Boolean(own) && p.version > 1 }; }), runs: await listRuns(o), operators: await operatorsFor(o.scopeAgencyId), checks: Object.entries(CHECKS).map(([value, c]) => ({ value, label: c.label, for: c.for })),
      agencies: await query(`select id as value, name as label from agency where status <> 'closed' and settings->'platform'->>'company' is distinct from 'true' and ($1::uuid is null or id = $1) order by name`, [o.scopeAgencyId]) };
  });
  app.post('/api/console/playbooks', async (request) => {
    const o = await edits(request); const i = input.parse(request.body); const steps = check(i);
    const id = await atOnce(async () => { const [r] = await query<{ id: string }>(`insert into pc_playbook (title, about, "for", steps, updated_at, updated_by_name) values ($1,$2,$3,$4,$5,$6) returning id`, [i.title, i.about, i.for, JSON.stringify(steps), now(), o.user.name]); await query(`insert into pc_playbook_version (playbook_id, version, title, about, steps, at, by_name) values ($1,1,$2,$3,$4,$5,$6)`, [r!.id, i.title, i.about, JSON.stringify(steps), now(), o.user.name]); return r!.id; });
    await consoleAudit(o, { action: 'playbook.create', area: 'playbooks', target: id, summary: `Made the playbook “${i.title}”.` }); return { id };
  });
  app.put<P>('/api/console/playbooks/:id', async (request) => {
    const o = await edits(request); const p = await load(idOf(request)); const i = input.parse(request.body); if (i.for !== p.for) throw fieldError('for', 'What a playbook is about stays. Make a new one.'); if (i.version === undefined) throw badRequest('Open the playbook again.');
    await keep(o, p.id, i.version, { title: i.title, about: i.about, steps: check(i) }); await consoleAudit(o, { action: 'playbook.save', area: 'playbooks', target: p.id, summary: `Changed the playbook “${i.title}” to version ${p.version + 1}.`, before: { title: p.title, steps: p.steps.map((s) => s.title) }, after: { title: i.title, steps: i.steps.map((s) => s.title) } }); return { id: p.id };
  });
  app.get<P>('/api/console/playbooks/:id/versions', async (request) => { const o = await requireOperator(request); const p = await load(idOf(request)); if (o.scopeAgencyId && p.for !== 'agency') throw notFound('Playbook'); return { versions: await query(`select version, title, steps, at, by_name from pc_playbook_version where playbook_id = $1 order by version desc`, [p.id]) }; });
  /** Back to the steps as they are shipped, as a new version. */
  app.post<P>('/api/console/playbooks/:id/original', async (request) => {
    const o = await edits(request); const p = await load(idOf(request)); const own = SHIPPED_PLAYBOOKS.find((s) => s.key === p.key); if (!own) throw badRequest('This playbook was made here. There is no shipped version.');
    await keep(o, p.id, p.version, own); await consoleAudit(o, { action: 'playbook.original', area: 'playbooks', target: p.id, summary: `Brought back the shipped steps of “${own.title}”.` }); return { ok: true };
  });
  app.post<P>('/api/console/playbooks/:id/archive', async (request) => {
    const o = await edits(request); const p = await load(idOf(request)); await query(`update pc_playbook set archived_at = $2 where id = $1`, [p.id, now()]); await consoleAudit(o, { action: 'playbook.archive', area: 'playbooks', target: p.id, summary: `Took the playbook “${p.title}” out of use.` }); return { ok: true };
  });
  app.post<P>('/api/console/playbooks/:id/schedule', async (request) => {
    const o = await edits(request); const p = await load(idOf(request)); const b = z.object({ every_months: z.number().int().min(1).max(36).nullable(), next_on: day.nullish().transform((v) => v || null), owner_id: who }).parse(request.body); if (p.for !== 'company') throw badRequest('Only a playbook about SupportSync itself starts by itself.');
    if (b.every_months && !b.next_on) throw fieldError('next_on', 'Next start is required.'); if (b.next_on && b.next_on < today()) throw fieldError('next_on', 'Choose today or a later day.'); await assertOperator(b.owner_id);
    await query(`update pc_playbook set every_months = $2, next_on = $3, owner_id = $4 where id = $1`, [p.id, b.every_months, b.every_months ? b.next_on : null, b.owner_id]);
    await consoleAudit(o, { action: 'playbook.schedule', area: 'playbooks', target: p.id, summary: b.every_months ? `“${p.title}” starts every ${count(b.every_months, 'month')}, next on ${usDay(b.next_on!)}.` : `“${p.title}” does not start by itself any more.`, before: { every_months: p.every_months, next_on: p.next_on, owner: p.owner_id }, after: b }); return { ok: true };
  });
  app.post<P>('/api/console/playbooks/:id/start', async (request) => {
    const o = await requireOperator(request); assertWorks(o); const p = await load(idOf(request)); const b = z.object({ agency_id: z.uuid().nullish().transform((v) => v || null), user_id: who, subject: maybe(120), lead_id: who, started_on: day.nullish().transform((v) => v || null) }).parse(request.body ?? {});
    if (p.for === 'agency') { if (!b.agency_id) throw fieldError('agency_id', 'Agency is required.'); assertAgencyScope(o, b.agency_id); if (!(await query(`select 1 from agency where id = $1 and settings->'platform'->>'company' is distinct from 'true'`, [b.agency_id])).length) throw notFound('Agency'); } else if (o.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.');
    if (p.for === 'operator') { if (!b.user_id) throw fieldError('user_id', 'Operator is required.'); if (!(await query(`select 1 from platform_admin where user_id = $1`, [b.user_id])).length) throw fieldError('user_id', 'Choose an Operator from the list.'); }
    const agencyId = p.for === 'agency' ? b.agency_id : null; await assertOperator(b.lead_id, agencyId); noPerson('subject', b.subject);
    const id = await begin(p, { agencyId, userId: p.for === 'operator' ? b.user_id : null, subject: b.subject, leadId: b.lead_id ?? o.user.id, startedOn: b.started_on ?? today(), by: o.user.name }); if (!id) throw conflict('This playbook is already under way for the same thing. Open that run, or say what this one is about.');
    await consoleAudit(o, { action: 'playbook.start', area: 'playbooks', agencyId, target: id, summary: `Started “${p.title}”.` }); return { id };
  });

  app.get<P>('/api/console/playbooks/runs/:id', async (request) => runPage(await requireOperator(request), idOf(request)));
  app.post<P>('/api/console/playbooks/runs/:id/steps/:step', async (request) => {
    const o = await requireOperator(request); const b = z.discriminatedUnion('do', [z.object({ do: z.literal('done'), proof: maybe(1000) }), z.object({ do: z.literal('skip'), reason: words.min(3, 'Reason is required.').max(500) }), z.object({ do: z.literal('reopen') }), z.object({ do: z.literal('plan'), owner_id: who, due_on: day })]).parse(request.body);
    await changeStep(o, idOf(request), z.uuid().parse(request.params.step), b); return { ok: true };
  });
  app.post<P>('/api/console/playbooks/runs/:id/notes', async (request) => { const o = await requireOperator(request); const b = z.object({ text: words.min(1, 'Note is required.').max(2000), step_id: z.uuid().nullish() }).parse(request.body); await addNote(o, idOf(request), b.step_id ?? null, b.text); return { ok: true }; });
  app.post<P>('/api/console/playbooks/runs/:id/lead', async (request) => { const o = await requireOperator(request); await setLead(o, idOf(request), z.object({ lead_id: who }).parse(request.body).lead_id); return { ok: true }; });
  app.post<P>('/api/console/playbooks/runs/:id/finish', async (request) => { await endRun(await requireOperator(request), idOf(request), { finish: true }); return { ok: true }; });
  app.post<P>('/api/console/playbooks/runs/:id/stop', async (request) => { const o = await requireOperator(request); const b = z.object({ reason: words.min(3, 'Reason is required.').max(500) }).parse(request.body); await endRun(o, idOf(request), { stop: b.reason }); return { ok: true }; });
}
