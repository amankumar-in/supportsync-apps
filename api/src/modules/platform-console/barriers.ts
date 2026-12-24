// The accessibility page's reports: something in the product that a person could not use because of a disability (NFR-022). Each one has a number, an owner and a day to answer by, and
// is worked to its end in the console. Precedent: the feedback process of the W3C accessibility statement and GitHub's issue states. A report holds no name and no way to reach the person:
// whoever sent it reads the answer with their own link, and staff also get a notice.
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query, queryAs, transaction } from '../../db/client.js';
import { across, inAgency } from '../../db/scope.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { requireMember } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { limitTries } from '../../lib/tries.js';
import { registerDdl } from '../../platform/ddl.js';
import { consoleAudit, requireOperator, type Operator } from './access.js';

registerDdl(
  `create table if not exists pc_barrier (id uuid primary key default gen_random_uuid(), number text not null unique, key_hash text not null unique, came_from text not null, from_agency uuid references agency(id) on delete set null, user_id text, lang text not null default 'en', page text, doing text not null, problem text not null,
    uses text[] not null default '{}', stops boolean not null default false, state text not null default 'new', owner_id text, due_on date not null, answer text, answered_at timestamptz, closed_at timestamptz, created_at timestamptz not null, updated_at timestamptz not null)`,
  `create table if not exists pc_barrier_event (id bigserial primary key, barrier_id uuid not null references pc_barrier(id) on delete cascade, at timestamptz not null, by_name text not null, what text not null, note text)`,
);
export const USES = { screen_reader: 'Screen reader', keyboard: 'Keyboard only', zoom: 'Zoom or large text', voice: 'Voice control', touch: 'Phone or tablet', other: 'Something else' } as const;
export const BARRIER_STATES = { new: 'New', working: 'In progress', fixed: 'Fixed', closed: 'Closed without a change' } as const; type BarrierState = keyof typeof BARRIER_STATES;
const FROM = { staff: 'Staff app', member: 'Member website', public: 'Website' } as const; const ZONE = 'America/Los_Angeles'; const hash = (key: string) => createHash('sha256').update(key).digest('hex');
const DEFAULTS = { days: 14, owner_id: null as string | null };
/** What nobody should read here: a report goes to SupportSync, which works without members' records. */
const PRIVATE = [/\b\d{3}-?\d{2}-?\d{4}\b/, /\b9\d{7}[A-Z]\b/i, /[^\s@]+@[^\s@]+\.[^\s@]+/, /\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/];

async function barrierSettings(): Promise<typeof DEFAULTS> { const [r] = await query<{ value: Partial<typeof DEFAULTS> }>(`select value from pc_pack_setting where key = 'barriers'`); return { ...DEFAULTS, ...r?.value }; }
/** The person chosen for these reports, else the first administrator of the console, while they still have access. */
async function ownerNow(chosen: string | null): Promise<string | null> {
  const [p] = await query<{ user_id: string }>(`select a.user_id from platform_admin a join "user" u on u.id = a.user_id left join pc_operator o on o.user_id = a.user_id where o.ends_on is null or o.ends_on >= $2 order by (a.user_id = $1) desc nulls last, a.role = 'admin' desc, u.name limit 1`, [chosen, dayIn(ZONE, now())]); return p?.user_id ?? null;
}
const report = z.object({
  doing: z.string().trim().min(3, 'What were you trying to do is required.').max(500), problem: z.string().trim().min(3, 'What got in the way is required.').max(3000), page: z.string().trim().max(200).nullish(),
  uses: z.array(z.enum(Object.keys(USES) as [keyof typeof USES, ...Array<keyof typeof USES>])).max(6).default([]), stops: z.boolean().default(false), lang: z.enum(['en', 'es']).default('en'),
});
const PAGE = /^\/[\w/.-]*$/;
/** Without the parts that open or name something: an ID or a private link stays with the person. */
const screenOf = (page: string | null | undefined) => { const path = page?.split(/[?#]/)[0] ?? ''; return PAGE.test(path) ? path.split('/').map((s) => (/^[0-9a-f-]{32,}$/i.test(s) || /^[\w-]{20,}$/.test(s) ? '…' : s)).join('/') : null; };

export async function sendReport(input: z.infer<typeof report>, who: { from: keyof typeof FROM; agencyId: string | null; userId: string | null }): Promise<{ number: string; key: string; due_on: string }> {
  if (PRIVATE.some((p) => p.test(input.doing) || p.test(input.problem))) throw badRequest(input.lang === 'es' ? 'Quite los números de teléfono, los correos y los números de identificación. Este informe no debe tener datos personales.' : 'Take out phone numbers, email addresses and ID numbers. This report should hold no personal information.');
  const s = await barrierSettings(); const owner = await ownerNow(s.owner_id); const key = randomBytes(18).toString('base64url'); const at = now(); const due = addDays(dayIn(ZONE, at), s.days);
  const number = await transaction(async () => {
    const [n] = await query<{ n: number }>(`insert into pc_pack_setting (key, value, updated_at) values ('barrier_number', '1', $1) on conflict (key) do update set value = to_jsonb((pc_pack_setting.value::text)::int + 1), updated_at = excluded.updated_at returning (value::text)::int as n`, [at]); const given = `AB-${String(n!.n).padStart(4, '0')}`;
    const [made] = await query<{ id: string }>(`insert into pc_barrier (number, key_hash, came_from, from_agency, user_id, lang, page, doing, problem, uses, stops, owner_id, due_on, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14) returning id`,
      [given, hash(key), who.from, who.agencyId, who.userId, input.lang, screenOf(input.page), input.doing, input.problem, input.uses, input.stops, owner, due, at]);
    await query(`insert into pc_barrier_event (barrier_id, at, by_name, what) values ($1,$2,$3,'Reported')`, [made!.id, at, FROM[who.from]]); return given;
  });
  return { number, key, due_on: due };
}

interface Row { id: string; number: string; came_from: keyof typeof FROM; from_agency: string | null; agency: string | null; user_id: string | null; page: string | null; doing: string; problem: string; uses: Array<keyof typeof USES>; stops: boolean; state: BarrierState; owner_id: string | null; owner: string | null; due_on: string; answer: string | null; answered_at: Date | null; closed_at: Date | null; created_at: Date }
const done = (s: BarrierState) => s === 'fixed' || s === 'closed';
export async function listBarriers() {
  const today = dayIn(ZONE, now()); const rows = await query<Row & { events: unknown }>(`select b.*, b.due_on::text, a.name as agency, u.name as owner, (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'by_name', e.by_name, 'what', e.what, 'note', e.note) order by e.id desc), '[]') from pc_barrier_event e where e.barrier_id = b.id) as events
    from pc_barrier b left join agency a on a.id = b.from_agency left join "user" u on u.id = b.owner_id order by b.state in ('fixed', 'closed'), b.due_on, b.created_at limit 1000`);
  return { barriers: rows.map(({ user_id: _user, ...r }) => ({ ...r, key_hash: undefined, from: FROM[r.came_from], state_name: BARRIER_STATES[r.state], uses: r.uses.map((u) => USES[u]), overdue: !done(r.state) && r.due_on < today })), states: BARRIER_STATES, settings: await barrierSettings(),
    owners: await query(`select a.user_id as value, u.name as label from platform_admin a join "user" u on u.id = a.user_id left join pc_operator o on o.user_id = a.user_id where o.ends_on is null or o.ends_on >= $1 order by u.name`, [today]) };
}
const change = z.object({ state: z.enum(Object.keys(BARRIER_STATES) as [BarrierState, ...BarrierState[]]), owner_id: z.string().max(80), due_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Answer by is required.'), answer: z.string().trim().max(3000).nullish(), note: z.string().trim().max(2000).nullish() });
export async function workBarrier(o: Operator, id: string, i: z.infer<typeof change>): Promise<void> {
  const [b] = await query<Row>(`select b.*, b.due_on::text from pc_barrier b where id = $1`, [id]); if (!b) throw notFound('Report'); const answer = i.answer || null; const [owner] = await query<{ name: string }>(`select u.name from platform_admin a join "user" u on u.id = a.user_id where a.user_id = $1`, [i.owner_id]);
  if (!owner) throw badRequest('Choose an Operator as owner.'); if (done(i.state) && !answer) throw badRequest('Answer is required to finish a report.'); if (i.due_on !== b.due_on && !i.note) throw badRequest('Note is required when the day to answer by changes.');
  const at = now(); const what = [i.state !== b.state && BARRIER_STATES[i.state], i.owner_id !== b.owner_id && `Owner: ${owner.name}`, i.due_on !== b.due_on && 'New day to answer by', answer !== b.answer && 'Answer written'].filter(Boolean).join(', ') || 'Note';
  if (what === 'Note' && !i.note) throw badRequest('Nothing was changed.');
  await query(`update pc_barrier set state = $2, owner_id = $3, due_on = $4, answer = $5, answered_at = case when $5::text is distinct from answer then $6 else answered_at end, closed_at = case when $7 then coalesce(closed_at, $6) end, updated_at = $6 where id = $1`, [id, i.state, i.owner_id, i.due_on, answer, at, done(i.state)]);
  await query(`insert into pc_barrier_event (barrier_id, at, by_name, what, note) values ($1,$2,$3,$4,$5)`, [id, at, o.user.name, what, i.note || null]); await consoleAudit(o, { action: 'barrier.work', area: 'operations', target: id, summary: `${b.number}: ${what}.` });
  if (b.user_id && b.from_agency && (answer !== b.answer || (done(i.state) && i.state !== b.state))) { const { notifyMany } = await import('../messaging/notify.js'); await inAgency(b.from_agency, () => notifyMany(b.from_agency!, [b.user_id], { title: `Answer to your accessibility report ${b.number}`, body: answer ?? BARRIER_STATES[i.state], link: '/accessibility' })); }
}
/** Late reports, and new ones nobody took up: one alert each for the Operators. */
export async function barrierFindings(): Promise<Array<{ key: string; agency: null; severity: 2 | 3; title: string; n: number }>> {
  const [r] = await query<{ late: number; fresh: number }>(`select count(*) filter (where due_on < $1)::int as late, count(*) filter (where state = 'new')::int as fresh from pc_barrier where state in ('new', 'working')`, [dayIn(ZONE, now())]);
  return [...(r!.late ? [{ key: 'barriers_late', agency: null, severity: 2 as const, title: 'Accessibility reports are past their date', n: r!.late }] : []), ...(r!.fresh ? [{ key: 'barriers_new', agency: null, severity: 3 as const, title: 'New accessibility reports', n: r!.fresh }] : [])];
}
/** What the person who sent it reads. */
const shown = (r: Row) => ({ number: r.number, doing: r.doing, state: r.state, due_on: r.due_on, answer: r.answer, answered_at: r.answered_at, sent_at: r.created_at });

export async function barrierRoutes(app: FastifyInstance) {
  type P = { Params: Record<string, string> }; const few = (request: FastifyRequest) => limitTries(request, 'accessibility', 6, 600_000); const all = async (request: FastifyRequest, key?: string) => { const o = await requireOperator(request, key); if (o.scopeAgencyId) throw badRequest('Your Operator account is limited to one agency.'); return o; };
  app.post('/api/public/accessibility', async (request) => { few(request); const b = report.extend({ from: z.enum(['member', 'public']).default('public') }).parse(request.body); return sendReport(b, { from: b.from, agencyId: null, userId: null }); });
  app.get<P>('/api/public/accessibility/:key', async (request) => { limitTries(request, 'accessibility-read', 30); const [r] = await query<Row>(`select b.*, b.due_on::text from pc_barrier b where key_hash = $1`, [hash(String(request.params.key))]); if (!r) throw notFound('Report'); return shown(r); });
  app.post('/api/accessibility', async (request) => { few(request); const ctx = await requireMember(request); const b = report.parse(request.body); return across('controls', () => sendReport(b, { from: 'staff', agencyId: ctx.agency.id, userId: ctx.user.id })); });
  app.get('/api/accessibility', async (request) => { const ctx = await requireMember(request); return { reports: (await queryAs<Row>('controls', `select b.*, b.due_on::text from pc_barrier b where user_id = $1 order by created_at desc limit 100`, [ctx.user.id])).map(shown) }; });
  app.get('/api/console/accessibility', async (request) => { await all(request); return listBarriers(); });
  app.post<P>('/api/console/accessibility/:id', async (request) => { await workBarrier(await all(request, 'operations.manage'), z.uuid().parse(request.params.id), change.parse(request.body)); return { ok: true }; });
  app.put('/api/console/accessibility/settings', async (request) => {
    const o = await all(request, 'operations.manage'); const b = z.object({ days: z.number().int().min(1, 'Days is required.').max(90), owner_id: z.string().max(80).nullish().transform((v) => v || null) }).parse(request.body); const before = await barrierSettings();
    if (b.owner_id && !(await query(`select 1 from platform_admin where user_id = $1`, [b.owner_id])).length) throw badRequest('Choose an Operator as owner.');
    await query(`insert into pc_pack_setting (key, value, updated_at) values ('barriers', $1, $2) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`, [JSON.stringify(b), now()]); await consoleAudit(o, { action: 'barrier.settings', area: 'operations', summary: 'Changed who gets accessibility reports and the days to answer.', before, after: b }); return { ok: true };
  });
}
