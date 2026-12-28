// The page "States": which state comes next, what it takes, and what is opening. A state goes past a gate only when a second Operator agrees (work/approvals.ts); every other change is a normal one in the
// audit trail. Precedents: stage gates (Cooper), GitHub's required review. What is known is kept in states-store.ts, the lookout in states-findings.ts, the method in states-method.ts.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { transaction } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import { conflict, fieldError, forbidden, notFound } from '../../../lib/errors.js';
import { count, usDay } from '../../../lib/words.js';
import { consoleAudit, requireOperator, type Operator } from '../access.js';
import { approvalKind, askApproval } from './approvals.js';
import { people, watchList } from './rule-changes.js';
import { findingRoutes } from './states-findings.js';
import { before, FACTORS, gateName, GATES, STAGES, STEPS, STOPS, type FactorKey, type Stage, type StepKey, type StopKey } from './states-method.js';
import { addFact, addState, cleanText, ensureStates, factsOf, GATE_KIND, gateNow, gatePassed, happened, inAWeek, known, knownOf, listStates, missingFor, movesNow, nameOf, notBase, notWaiting, onState, openFindings, scoreOf, setStage, statePage, today, waitingGates, type FactInput, type GateAsk } from './states-store.js';
import { isUsState } from './us-states.js';
import { addWaiting, groupByDay, type Waiting } from './waiting.js';


// ---------- The decision at a gate ----------
approvalKind<GateAsk>(GATE_KIND, { label: 'Decision about a state', needs: 'readiness.manage', apply: async (p, approver, asked) => {
  const g = GATES.find((x) => x.gate === p.gate); if (!g) throw conflict('This gate is no longer used.'); const to = g.to;
  await onState(approver, p.code, 'gate', async (k, q) => {
    if (gateNow(k)?.gate !== g.gate) throw conflict('This state does not stand before this gate any more.'); if (factsOf(k) !== p.facts) throw conflict('What is known of this state changed after this was asked. Ask again.'); const lacks = missingFor(k, g); if (lacks.length) throw conflict(`${lacks[0]!.text}.`);
    await q(`insert into pc_state_check (state_code, kind, key, answer, by_name, asked_by_name, at) values ($1,'gate',$2,'passed',$3,$4,$5)`, [p.code, g.gate, approver.user.name, asked.byName, now()]); if (to) await setStage(q, k, to);
    return { what: `${gateName(g)} passed${to ? `. ${STAGES[to]}` : ''}`, before: { stage: k.row.stage }, after: { gate: g.gate, stage: to ?? k.row.stage, asked_by: asked.byName } };
  });
  return `${nameOf(p.code)} is past ${gateName(g).replace(/^G/, 'g')}.`;
} });
async function askGate(o: Operator, code: string, reason: string | null) {
  await ensureStates();
  // With the row held, so that two people cannot ask for the same decision at once.
  return transaction(async (q) => {
    if (!(await q(`select 1 from pc_state where code = $1 for update`, [code])).length) throw notFound('State'); const k = await knownOf(code, q); notBase(k); await notWaiting(code); const g = gateNow(k); if (!g) throw conflict('This state does not stand before a gate.');
    const lacks = missingFor(k, g); if (lacks.length) throw conflict(`Not possible yet. ${lacks.map((m) => `${m.text}.`).join(' ')}`); const score = scoreOf(k); const unsure = k.facts.filter((f) => f.certainty !== 'read').length;
    const done = await askApproval(o, { kind: GATE_KIND, title: `${nameOf(code)}, ${gateName(g).replace(/^G/, 'g')}`, summary: `${g.question} ${g.to ? `With a yes the state goes to ${STAGES[g.to]}.` : 'With a yes the research goes on.'} No agency changes.`, reason, payload: { code, gate: g.gate, facts: factsOf(k) } satisfies GateAsk, changes: [
      { what: 'Score', after: score ? `${score.points} of ${score.of}, ${score.unknown} not known` : 'Not scored' }, { what: 'Facts not read in the source', after: `${unsure} of ${k.facts.length}` }, ...before(g.gate).steps.map((s) => ({ what: s.title, after: k.checks.find((c) => c.kind === 'step' && c.key === s.step)?.note ?? null })),
      ...g.stops.map((key) => ({ what: STOPS[key], after: `No. ${k.checks.find((c) => c.kind === 'stop' && c.key === key)?.note ?? ''}` })) ] });
    await happened(q, code, o.user.name, `Asked for the decision on ${gateName(g).replace(/^G/, 'g')}`); return done;
  });
}

// ---------- What waits ----------
// A decision that was asked for stands on Today already, for everybody who may take it: the source of all approvals puts it there.
addWaiting('states', { label: 'States', needs: 'readiness.manage', read: async (o) => {
  if (o.scopeAgencyId) return []; await ensureStates(); const day = today(); const out: Waiting[] = []; const [all, waits, watches, findings, who] = await Promise.all([known(null), waitingGates(), watchList('opportunity'), openFindings(), people()]); const names = new Map(who.map((p) => [p.value, p.label])); const by = (id: string | null) => (id && names.has(id) ? { ownerId: id, owner: names.get(id) } : {});
  // One line for each person, or a week without a look would fill the page.
  const late = new Map<string, typeof watches>(); for (const w of watches.filter((x) => x.late)) { const key = w.owner ? w.ownerId! : ''; late.set(key, [...(late.get(key) ?? []), w]); }
  for (const [id, list] of late) out.push({ key: `state:look:${id || 'nobody'}`, group: 'now', title: list.length === 1 ? `Look for openings: ${list[0]!.title}` : `${count(list.length, 'page')} to look at for openings`, why: `Late since ${usDay(list.map((w) => w.due).sort()[0]!)}`, to: '/console/states?view=lookout', due: list.map((w) => w.due).sort()[0], tone: 'warn', ...by(id || null) });
  if (findings.length) out.push({ key: 'state:findings', group: 'now', title: `${count(findings.length, 'opening')} to sort`, why: findings.slice(0, 3).map((f) => f.title).join('; '), to: '/console/states?view=lookout' });
  for (const k of all) { const at = { to: `/console/states/${k.row.code}`, ...by(k.row.owner_id) }; const g = gateNow(k); const again = k.row.look_again_on;
    if (again && again <= inAWeek()) out.push({ ...at, key: `state:again:${k.row.code}`, group: groupByDay(again, day), title: `Look at ${nameOf(k.row.code)} again`, why: k.row.not_now_reason ? `Not now: ${k.row.not_now_reason}` : k.row.next_step, due: again, tone: again < day ? 'warn' : null });
    if (g && !waits.has(k.row.code) && !missingFor(k, g).length) out.push({ ...at, key: `state:ready:${k.row.code}:${g.gate}`, group: 'now', title: `${nameOf(k.row.code)} is ready for a decision`, why: g.question }); }
  return out;
} });

// ---------- Routes ----------
type P = { Params: Record<string, string> }; const words = (label: string, max: number) => z.string({ error: `${label} is required.` }).trim().min(1, `${label} is required.`).max(max); const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const day = z.iso.date('Enter a date.').nullish().transform((v) => v || null); const person = z.string().max(80).nullish().transform((v) => v || null); const link = z.union([z.literal(''), z.url({ protocol: /^https?$/, error: 'Enter a web address.' }).max(600)]).nullish().transform((v) => v || null);
const isPerson = async (id: string | null) => { if (id && !(await people()).some((p) => p.value === id)) throw fieldError('owner_id', 'Choose an Operator.'); };
const FactBody = z.object({ program: words('Program', 120), label: words('Question', 160), value: text(1000), certainty: z.enum(['read', 'excerpt', 'unconfirmed'], 'How sure is required.'), source_title: text(300), source_link: link, source_dated: text(80), checked_on: day });
/** What makes a fact worth its mark: read means that somebody can open the same document, and what is not confirmed has no value that others could take for one. */
function fact(body: unknown): FactInput {
  const f = FactBody.parse(body); cleanText({ program: f.program, label: f.label, value: f.value, source_title: f.source_title, source_dated: f.source_dated }); if (f.checked_on && f.checked_on > today()) throw fieldError('checked_on', 'Choose today or an earlier day.');
  if (f.certainty === 'unconfirmed') { if (f.value) throw fieldError('value', 'What is not confirmed has no value. Choose Read or Excerpt, or empty this field.'); return { ...f, checked_on: f.checked_on ?? today() }; }
  if (!f.value) throw fieldError('value', 'Value is required.'); if (f.certainty === 'read' && !f.source_title) throw fieldError('source_title', 'Source is required.'); if (f.certainty === 'read' && !f.source_link) throw fieldError('source_link', 'Link is required.'); return { ...f, checked_on: f.checked_on ?? today() };
}
const GapBody = z.object({ kind: z.enum(['carries', 'setting', 'rebuild'], 'Type is required.'), title: words('What', 200), note: text(500) }); const QuestionBody = z.object({ whom: z.enum(['state', 'plan', 'agency', 'lawyer'], 'Whom to ask is required.'), question: words('Question', 500), answer: text(1000) });

export async function stateRoutes(app: FastifyInstance): Promise<void> {
  const ROOT = '/api/console/states'; const all = (o: Operator): Operator => { if (o.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.'); return o; };
  const reads = async (request: FastifyRequest) => all(await requireOperator(request)); const may = async (request: FastifyRequest) => all(await requireOperator(request, 'readiness.manage'));
  const codeOf = (request: FastifyRequest<P>): string => { const c = request.params.code!.toUpperCase(); if (!isUsState(c)) throw notFound('State'); return c; }; const idOf = (request: FastifyRequest<P>, what: string): string => { const r = z.uuid().safeParse(request.params.id); if (!r.success) throw notFound(what); return r.data; };
  await findingRoutes(app, ROOT, may);
  app.get(ROOT, async (request) => { await reads(request); return listStates(); });
  app.get<P>(`${ROOT}/:code`, async (request) => { await reads(request); return statePage(codeOf(request)); });
  app.post(ROOT, async (request, reply) => {
    const o = await may(request); const b = z.object({ code: z.string({ error: 'State is required.' }).refine(isUsState, 'Choose a state from the list.'), owner_id: person, next_step: text(200) }).parse(request.body); await isPerson(b.owner_id); cleanText({ next_step: b.next_step }); await ensureStates();
    if (!(await transaction((q) => addState(q, o, b.code, b)))) throw fieldError('code', `${nameOf(b.code)} is on the list already.`); await consoleAudit(o, { action: 'state.add', area: 'readiness', target: b.code, summary: `Added the state ${nameOf(b.code)}.`, after: b }); return reply.code(201).send({ code: b.code });
  });
  app.put<P>(`${ROOT}/:code`, async (request) => {
    const o = await may(request); const b = z.object({ owner_id: person, next_step: text(200), look_again_on: day }).parse(request.body); await isPerson(b.owner_id); cleanText({ next_step: b.next_step });
    await onState(o, codeOf(request), 'edit', async (k, q) => {
      if (b.look_again_on && b.look_again_on !== k.row.look_again_on && b.look_again_on <= today()) throw fieldError('look_again_on', 'Choose a later day than today.'); if (k.row.stage === 'not_now' && !b.look_again_on) throw fieldError('look_again_on', 'Look again on is required.');
      await q(`update pc_state set owner_id = $2, next_step = $3, look_again_on = $4 where code = $1`, [k.row.code, b.owner_id, b.next_step, b.look_again_on]); return { what: 'Changed the owner, next step or date', before: { owner_id: k.row.owner_id, next_step: k.row.next_step, look_again_on: k.row.look_again_on }, after: b }; }); return { ok: true };
  });
  app.post<P>(`${ROOT}/:code/stage`, async (request) => {
    const o = await may(request); const code = codeOf(request); const b = z.object({ to: z.enum(Object.keys(STAGES) as [Stage, ...Stage[]], 'Stage is required.'), reason: text(500), look_again_on: day }).parse(request.body); cleanText({ reason: b.reason });
    await onState(o, code, 'stage', async (k, q) => {
      notBase(k); await notWaiting(code); if (k.row.stage === b.to) throw conflict(`${nameOf(code)} is already there.`);
      if (b.to === 'not_now') { if (!b.reason) throw fieldError('reason', 'Reason is required.'); if (!b.look_again_on) throw fieldError('look_again_on', 'Look again on is required.'); if (b.look_again_on <= today()) throw fieldError('look_again_on', 'Choose a later day than today.'); }
      else { const m = movesNow(k).find((x) => x.to === b.to); if (!m) throw conflict('This stage needs a decision at a gate.'); if (m.missing.length) throw conflict(`Not possible yet. ${m.missing.map((x) => `${x}.`).join(' ')}`); if (m.back && !b.reason) throw fieldError('reason', 'Reason is required.'); }
      await setStage(q, k, b.to, { reason: b.reason, again: b.look_again_on }); return { what: `${STAGES[b.to]}${b.reason ? `: ${b.reason}` : ''}`, before: { stage: k.row.stage }, after: { stage: b.to, look_again_on: b.look_again_on }, reason: b.reason };
    }); return { ok: true };
  });
  app.post<P>(`${ROOT}/:code/ask`, async (request) => { const o = await may(request); const b = z.object({ reason: text(500) }).parse(request.body ?? {}); cleanText({ reason: b.reason }); return askGate(o, codeOf(request), b.reason); });

  app.put<P>(`${ROOT}/:code/scores/:key`, async (request) => {
    const o = await may(request); const code = codeOf(request); const f = FACTORS.find((x) => x.key === (request.params.key as FactorKey)); if (!f) throw notFound('Factor'); const b = z.object({ points: z.union([z.literal(0), z.literal(1), z.literal(2)]).nullable(), reason: words('Reason', 500) }).parse(request.body); cleanText({ reason: b.reason });
    await onState(o, code, 'score', async (k, q) => { notBase(k); await notWaiting(code); const was = k.scores.find((s) => s.factor === f.key); await q(`insert into pc_state_score (state_code, factor, points, reason, by_name, at) values ($1,$2,$3,$4,$5,$6) on conflict (state_code, factor) do update set points = excluded.points, reason = excluded.reason, first = false, by_name = excluded.by_name, at = excluded.at`, [code, f.key, b.points, b.reason, o.user.name, now()]);
      return { what: `${f.label}: ${b.points === null ? 'not known' : count(b.points, 'point')}`, before: was ? { points: was.points, reason: was.reason } : null, after: b }; }); return { ok: true };
  });
  app.put<P>(`${ROOT}/:code/steps/:key`, async (request) => {
    const o = await may(request); const code = codeOf(request); const s = STEPS.find((x) => x.step === (request.params.key as StepKey)); if (!s) throw notFound('Step'); const b = z.object({ done: z.boolean(), note: text(1000) }).parse(request.body); cleanText({ note: b.note }); if (b.done && !b.note) throw fieldError('note', 'Write what was found, and who confirmed it.');
    await onState(o, code, 'step', async (k, q) => { notBase(k); await notWaiting(code); const shut = before(s.step).gates.find((g) => !gatePassed(k, g.gate)); if (b.done && shut) throw conflict(`${gateName(shut)} comes first.`);
      if (b.done) await q(`insert into pc_state_check (state_code, kind, key, answer, note, by_name, at) values ($1,'step',$2,'done',$3,$4,$5) on conflict (state_code, kind, key) do update set note = excluded.note, by_name = excluded.by_name, at = excluded.at`, [code, s.step, b.note, o.user.name, now()]); else await q(`delete from pc_state_check where state_code = $1 and kind = 'step' and key = $2`, [code, s.step]);
      return { what: `${b.done ? 'Done' : 'Open again'}: ${s.title}`, after: b }; }); return { ok: true };
  });
  app.put<P>(`${ROOT}/:code/stops/:key`, async (request) => {
    const o = await may(request); const code = codeOf(request); const key = request.params.key as StopKey; if (!Object.hasOwn(STOPS, key)) throw notFound('Question'); const b = z.object({ answer: z.enum(['clear', 'stop'], 'Answer is required.'), note: words('How we know', 1000) }).parse(request.body); cleanText({ note: b.note });
    await onState(o, code, 'stop', async (k, q) => { notBase(k); await notWaiting(code); const was = k.checks.find((c) => c.kind === 'stop' && c.key === key); await q(`insert into pc_state_check (state_code, kind, key, answer, note, by_name, at) values ($1,'stop',$2,$3,$4,$5,$6) on conflict (state_code, kind, key) do update set answer = excluded.answer, note = excluded.note, by_name = excluded.by_name, at = excluded.at`, [code, key, b.answer, b.note, o.user.name, now()]);
      return { what: `${b.answer === 'stop' ? 'Yes, stop' : 'No'}: ${STOPS[key]}`, before: was ? { answer: was.answer, note: was.note } : null, after: b }; }); return { ok: true };
  });

  app.post<P>(`${ROOT}/:code/facts`, async (request, reply) => { const o = await may(request); const code = codeOf(request); const f = fact(request.body); await onState(o, code, 'fact', async (_k, q) => { await addFact(q, code, f, o.user.name); return { what: `Fact added: ${f.program}, ${f.label}`, after: f }; }); return reply.code(201).send({ ok: true }); });
  app.put<P>(`${ROOT}/:code/facts/:id`, async (request) => { const o = await may(request); const code = codeOf(request); const id = idOf(request, 'Fact'); const f = fact(request.body);
    await onState(o, code, 'fact', async (k, q) => { const was = k.facts.find((x) => x.id === id); if (!was) throw notFound('Fact'); await q(`update pc_state_fact set program = $2, label = $3, value = $4, certainty = $5, source_title = $6, source_link = $7, source_dated = $8, checked_on = $9, by_name = $10, updated_at = $11 where id = $1`, [id, f.program, f.label, f.value, f.certainty, f.source_title, f.source_link, f.source_dated, f.checked_on, o.user.name, now()]); return { what: `Fact changed: ${f.program}, ${f.label}`, before: was, after: f }; }); return { ok: true }; });
  app.delete<P>(`${ROOT}/:code/facts/:id`, async (request) => { const o = await may(request); const code = codeOf(request); const id = idOf(request, 'Fact'); await onState(o, code, 'fact', async (k, q) => { const was = k.facts.find((x) => x.id === id); if (!was) throw notFound('Fact'); await q(`update pc_state_fact set removed_at = $2 where id = $1`, [id, now()]); return { what: `Fact removed: ${was.program}, ${was.label}`, before: was }; }); return { ok: true }; });

  app.post<P>(`${ROOT}/:code/gaps`, async (request, reply) => { const o = await may(request); const code = codeOf(request); const g = GapBody.parse(request.body); cleanText({ title: g.title, note: g.note }); await onState(o, code, 'gap', async (_k, q) => { await q(`insert into pc_state_gap (state_code, position, kind, title, note, by_name, updated_at) select $1, coalesce(max(position), -1) + 1, $2, $3, $4, $5, $6 from pc_state_gap where state_code = $1`, [code, g.kind, g.title, g.note, o.user.name, now()]); return { what: `Compared with California: ${g.title}`, after: g }; }); return reply.code(201).send({ ok: true }); });
  type GapRow = { id: string; state_code: string; kind: string; title: string; note: string | null; base: boolean }; const gap = `select g.id, g.state_code, g.kind, g.title, g.note, s.base from pc_state_gap g join pc_state s on s.code = g.state_code where g.id = $1 and g.removed_at is null and g.base_id is null and (g.state_code = $2 or s.base)`;
  app.put<P>(`${ROOT}/:code/gaps/:id`, async (request) => { const o = await may(request); const code = codeOf(request); const id = idOf(request, 'Line'); const g = GapBody.parse(request.body); cleanText({ title: g.title, note: g.note });
    await onState(o, code, 'gap', async (_k, q) => { const [was] = await q<GapRow>(gap, [id, code]); if (!was) throw notFound('Line');
      // A line of California is not changed from another state: this state keeps its own answer beside it, under the same title.
      if (was.state_code === code) await q(`update pc_state_gap set kind = $2, title = $3, note = $4, by_name = $5, updated_at = $6 where id = $1`, [id, g.kind, g.title, g.note, o.user.name, now()]); else await q(`insert into pc_state_gap (state_code, base_id, position, kind, title, note, by_name, updated_at) values ($1,$2,0,$3,$4,$5,$6,$7) on conflict (state_code, base_id) do update set kind = excluded.kind, note = excluded.note, by_name = excluded.by_name, updated_at = excluded.updated_at, removed_at = null`, [code, id, g.kind, was.title, g.note, o.user.name, now()]);
      return { what: `Compared with California: ${was.state_code === code ? g.title : was.title}`, before: { kind: was.kind, note: was.note }, after: g }; }); return { ok: true }; });
  app.delete<P>(`${ROOT}/:code/gaps/:id`, async (request) => { const o = await may(request); const code = codeOf(request); const id = idOf(request, 'Line');
    await onState(o, code, 'gap', async (_k, q) => { const [was] = await q<GapRow>(gap, [id, code]); if (!was) throw notFound('Line'); const gone = await q(`update pc_state_gap set removed_at = $3 where removed_at is null and state_code = $2 and (id = $1 or base_id = $1) returning id`, [id, code, now()]); if (!gone.length) throw conflict('This line is the same as in California.'); return { what: `${was.state_code === code ? 'Line removed' : 'As in California again'}: ${was.title}`, before: was }; }); return { ok: true }; });

  app.post<P>(`${ROOT}/:code/questions`, async (request, reply) => { const o = await may(request); const code = codeOf(request); const b = QuestionBody.parse(request.body); cleanText({ question: b.question, answer: b.answer }); await onState(o, code, 'question', async (_k, q) => { await q(`insert into pc_state_question (state_code, whom, question, answer, answered_by_name, answered_at, created_at, position) values ($1,$2,$3,$4,$5,$6,$7,1000)`, [code, b.whom, b.question, b.answer, b.answer ? o.user.name : null, b.answer ? now() : null, now()]); return { what: `Question added: ${b.question}`, after: b }; }); return reply.code(201).send({ ok: true }); });
  app.put<P>(`${ROOT}/:code/questions/:id`, async (request) => { const o = await may(request); const code = codeOf(request); const id = idOf(request, 'Question'); const b = QuestionBody.parse(request.body); cleanText({ question: b.question, answer: b.answer });
    await onState(o, code, 'question', async (_k, q) => { const [was] = await q<{ whom: string; question: string; answer: string | null }>(`select whom, question, answer from pc_state_question where id = $1 and state_code = $2 and removed_at is null`, [id, code]); if (!was) throw notFound('Question'); const fresh = was.answer !== b.answer; await q(`update pc_state_question set whom = $2, question = $3, answer = $4, answered_by_name = case when $5 then $6 else answered_by_name end, answered_at = case when $5 then $7 else answered_at end where id = $1`, [id, b.whom, b.question, b.answer, fresh, b.answer ? o.user.name : null, b.answer ? now() : null]); return { what: `${fresh && b.answer ? 'Question answered' : 'Question changed'}: ${b.question}`, before: was, after: b }; }); return { ok: true }; });
  app.delete<P>(`${ROOT}/:code/questions/:id`, async (request) => { const o = await may(request); const code = codeOf(request); const id = idOf(request, 'Question'); await onState(o, code, 'question', async (_k, q) => { const [was] = await q<{ question: string }>(`update pc_state_question set removed_at = $3 where id = $1 and state_code = $2 and removed_at is null returning question`, [id, code, now()]); if (!was) throw notFound('Question'); return { what: `Question removed: ${was.question}` }; }); return { ok: true }; });
}
