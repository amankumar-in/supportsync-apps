// The lookout for new states: what somebody found on a watched page, and turning it into a state or a fact in one step. The pages and the findings are kept in the lists of the rule changes, under
// the purpose "opportunity". What was read only in an excerpt stays an excerpt. Precedents: triage in Linear (accept, or close with a reason) and the horizon list of RegScan.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { transaction } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import { conflict, fieldError, notFound } from '../../../lib/errors.js';
import { consoleAudit, type Operator } from '../access.js';
import { looked } from './rule-changes.js';
import { addFact, addState, cleanText, ensureStates, happened, nameOf, today, type Finding, type Q } from './states-store.js';
import { isUsState } from './us-states.js';

const need = (label: string, max: number) => z.string({ error: `${label} is required.` }).trim().min(1, `${label} is required.`).max(max); const code = z.string({ error: 'State is required.' }).refine(isUsState, 'Choose a state from the list.');
const Body = z.object({ title: need('Title', 200), what: need('What was found', 1000), publisher: need('Publisher', 120), source_title: need('Source', 300), source_link: z.url({ protocol: /^https?$/, error: 'Enter a web address.' }).max(600), certainty: z.enum(['document', 'excerpt'], 'How sure is required.'), us_state: z.string().max(2).nullish().transform((v) => v || null).refine((v) => !v || isUsState(v), 'Choose a state from the list.'), watch_id: z.uuid().nullish() });
const Use = z.discriminatedUnion('as', [z.object({ as: z.literal('state'), code }), z.object({ as: z.literal('fact'), code, program: need('Program', 120), label: need('Question', 160) })]);

/** The finding, held until this change is done. Whoever comes second finds it closed. */
async function held(q: Q, id: string): Promise<Finding> {
  const [f] = await q<Finding & { state: string }>(`select id, title, what, publisher, source_title, source_link, found_on::text, certainty, us_state, created_by_name, state from pc_change where id = $1 and kind = 'opportunity' for update`, [id]);
  if (!f) throw notFound('Opening'); if (f.state !== 'found') throw conflict('Somebody already dealt with this.'); return f;
}
const close = async (q: Q, o: Operator, id: string, to: 'done' | 'not_for_us', v: { state?: string; reason?: string }) => { await q(`update pc_change set state = $2, us_state = coalesce($3, us_state), closed_reason = $4, closed_by_name = $5, closed_at = $6, updated_at = $6 where id = $1`, [id, to, v.state ?? null, v.reason ?? null, o.user.name, now()]); await q(`insert into pc_change_event (change_id, at, by_name, what) values ($1,$2,$3,$4)`, [id, now(), o.user.name, to === 'done' ? `Went to ${nameOf(v.state!)}` : `Not for us: ${v.reason}`]); };

export async function findingRoutes(app: FastifyInstance, root: string, may: (request: FastifyRequest) => Promise<Operator>): Promise<void> {
  type P = { Params: { id: string } }; const idOf = (request: FastifyRequest<P>) => { const r = z.uuid().safeParse(request.params.id); if (!r.success) throw notFound('Opening'); return r.data; };
  app.post(`${root}/findings`, async (request, reply) => {
    const o = await may(request); const b = Body.parse(request.body); cleanText({ title: b.title, what: b.what, publisher: b.publisher, source_title: b.source_title }); await ensureStates();
    const id = await transaction(async (q) => {
      const [made] = await q<{ id: string }>(`insert into pc_change (kind, title, what, publisher, source_title, source_link, certainty, us_state, found_on, created_by_name, created_at, updated_at) values ('opportunity',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) returning id`, [b.title, b.what, b.publisher, b.source_title, b.source_link, b.certainty, b.us_state, today(), o.user.name, now()]);
      await q(`insert into pc_change_event (change_id, at, by_name, what) values ($1,$2,$3,'Found')`, [made!.id, now(), o.user.name]); if (b.watch_id) await looked(q, o, b.watch_id, 'change'); return made!.id;
    });
    await consoleAudit(o, { action: 'state.finding', area: 'readiness', target: id, summary: `Noted the opening “${b.title}”.`, after: b }); return reply.code(201).send({ id });
  });
  app.post<P>(`${root}/findings/:id/use`, async (request) => {
    const o = await may(request); const id = idOf(request); const b = Use.parse(request.body); if (b.as === 'fact') cleanText({ program: b.program, label: b.label }); await ensureStates();
    const title = await transaction(async (q) => {
      const f = await held(q, id);
      if (b.as === 'state' ? !(await addState(q, o, b.code, { owner_id: o.user.id, next_step: null })) : !(await q(`select 1 from pc_state where code = $1 for update`, [b.code])).length) throw fieldError('code', b.as === 'state' ? `${nameOf(b.code)} is on the list already. Add this as a fact.` : `${nameOf(b.code)} is not on the list yet. Add it as a state.`);
      // It comes along as the first fact, also of a new state, so that nobody has to look for where it came from.
      const fact = { program: b.as === 'fact' ? b.program : f.title.slice(0, 120), label: b.as === 'fact' ? b.label : 'What was found', value: f.what, certainty: f.certainty === 'document' ? 'read' as const : 'excerpt' as const, source_title: `${f.publisher}, ${f.source_title}`.slice(0, 300), source_link: f.source_link, source_dated: null, checked_on: f.found_on };
      await addFact(q, b.code, fact, f.created_by_name); await happened(q, b.code, o.user.name, `Fact added from the lookout: ${f.title}`); await close(q, o, id, 'done', { state: b.code }); return f.title;
    });
    await consoleAudit(o, { action: 'state.from_finding', area: 'readiness', target: b.code, summary: b.as === 'state' ? `Added the state ${nameOf(b.code)} from the opening “${title}”.` : `Added the opening “${title}” to ${nameOf(b.code)} as a fact.`, after: { finding: id, ...b } }); return { code: b.code };
  });
  app.post<P>(`${root}/findings/:id/not-for-us`, async (request) => {
    const o = await may(request); const id = idOf(request); const { reason } = z.object({ reason: need('Reason', 500) }).parse(request.body); cleanText({ reason }); await ensureStates();
    const title = await transaction(async (q) => { const f = await held(q, id); await close(q, o, id, 'not_for_us', { reason }); return f.title; });
    await consoleAudit(o, { action: 'state.finding_closed', area: 'readiness', target: id, summary: `Closed the opening “${title}”.`, reason }); return { ok: true };
  });
}
