// The answer bank: one approved answer to each question that security questionnaires ask, with the proof behind it. One Operator writes, another approves, and after six months somebody
// looks again. Only what is approved can be copied. Precedents: Loopio and Vanta's questionnaire library (owner, review date, approved text).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { atOnce, query } from '../../../db/client.js';
import { addDays, dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { badRequest, conflict, fieldError, notFound } from '../../../lib/errors.js';
import { count } from '../../../lib/words.js';
import { registerDdl } from '../../../platform/ddl.js';
import { consoleAudit, type Operator } from '../access.js';
import { SHIPPED_ANSWERS, TOPICS, type Topic } from './answers-shipped.js';
import { approvalKind, askApproval } from './approvals.js';
import { noPerson } from './plain-text.js';
import { LIVE, LIVE_KEYS, type LiveKey } from './proof-live.js';
import { assertOperator } from './tell-operators.js';
import { addWaiting } from './waiting.js';

registerDdl(
  `create table if not exists pc_bank_answer (id uuid primary key default gen_random_uuid(), key text unique, topic text not null, question text not null, owner_id text, answer text, proofs uuid[] not null default '{}', live text[] not null default '{}', version integer not null default 0, approved_at timestamptz, approved_by_name text, checked_on date,
     draft text, draft_proofs uuid[] not null default '{}', draft_live text[] not null default '{}', draft_state text not null default 'none', draft_shipped boolean not null default false, draft_by_name text, draft_at timestamptz, archived_at timestamptz, created_at timestamptz not null)`,
  `create table if not exists pc_bank_answer_version (answer_id uuid not null references pc_bank_answer(id) on delete cascade, version integer not null, question text not null, answer text not null, written_by_name text, approved_by_name text not null, approved_at timestamptz not null, primary key (answer_id, version))`,
);
/** Half a year, as the work of answering a questionnaire goes. */
export const LOOK_AGAIN = 183;
interface Row { id: string; key: string | null; topic: Topic; question: string; owner_id: string | null; owner: string | null; answer: string | null; proofs: string[]; live: LiveKey[]; version: number; approved_at: Date | null; approved_by_name: string | null; checked_on: string | null; draft: string | null; draft_proofs: string[]; draft_live: LiveKey[]; draft_state: 'none' | 'draft' | 'waiting'; draft_shipped: boolean; draft_by_name: string | null; draft_at: Date | null }
const SELECT = `select w.*, w.checked_on::text as checked_on, u.name as owner from pc_bank_answer w left join "user" u on u.id = w.owner_id where w.archived_at is null`;
const today = () => dayIn(DEFAULT_ZONE); const againOn = (r: Row) => (r.answer && r.checked_on ? addDays(r.checked_on, LOOK_AGAIN) : null);
const due = (r: Row) => { const d = againOn(r); return d !== null && d <= today(); };
const load = async (id: string): Promise<Row> => { const [r] = await query<Row>(`${SELECT} and w.id = $1`, [id]); if (!r) throw notFound('Answer'); return r; };

/** Puts the questions that are shipped into the bank, once each. One that somebody took out stays out. */
export async function shipAnswers(): Promise<void> {
  const have = new Set((await query<{ key: string }>(`select key from pc_bank_answer where key is not null`)).map((r) => r.key));
  for (const a of SHIPPED_ANSWERS) if (!have.has(a.key)) await query(`insert into pc_bank_answer (key, topic, question, draft, draft_live, draft_state, draft_shipped, draft_at, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$8) on conflict (key) do nothing`, [a.key, a.topic, a.question, a.draft ?? null, a.live ?? [], a.draft || a.live ? 'draft' : 'none', Boolean(a.draft || a.live), now()]);
}

export async function answerBank() {
  await shipAnswers(); const rows = await query<Row>(`${SELECT} order by w.topic, w.created_at, w.question`);
  return { topics: Object.entries(TOPICS).map(([value, label]) => ({ value, label })), answers: rows.map((r) => ({ ...r, again_on: againOn(r), due: due(r) })) };
}
const words = z.string().trim();
const input = z.object({ topic: z.enum(Object.keys(TOPICS) as [Topic, ...Topic[]]), question: words.min(5, 'Question is required.').max(500), text: words.max(4000).nullish().transform((v) => v || null), owner_id: z.string().max(80).nullish().transform((v) => v || null), proofs: z.array(z.uuid()).max(20).default([]), live: z.array(z.enum(LIVE_KEYS)).default([]), ask: z.boolean().default(false) });
/** Nobody is told in an answer that something is certified or guaranteed by a law: a certificate is a document in the locker, with its date and who gave it. */
const CLAIMS = /\bhipaa[- ](?:compliant|certified|approved)\b|\bcompliant with hipaa\b|\bhipaa certification\b/i;

async function save(o: Operator, id: string | null, i: z.output<typeof input>): Promise<{ id: string; waiting: boolean }> {
  noPerson('question', i.question); noPerson('text', i.text); if (i.text && CLAIMS.test(i.text)) throw fieldError('text', 'Nobody certifies this. Say what SupportSync does instead.'); await assertOperator(i.owner_id);
  if (i.proofs.length !== (await query(`select 1 from pc_proof where id = any($1::uuid[]) and archived_at is null`, [i.proofs])).length) throw fieldError('proofs', 'Choose proof from the list.');
  const old = id ? await load(id) : null; if (old?.draft_state === 'waiting') throw conflict('This answer waits for approval. Take the request back to change it.'); if (i.ask && !i.text) throw fieldError('text', 'Answer is required.');
  const same = old?.answer && i.text === old.answer && i.question === old.question && [...i.proofs].sort().join() === [...old.proofs].sort().join() && [...i.live].sort().join() === [...old.live].sort().join();
  const draft = i.text !== null || i.live.length || i.proofs.length; const at = now(); const state = same || !draft ? 'none' : 'draft'; if (i.ask && same) throw badRequest('This answer is already approved. Nothing was changed.');
  // The question of an approved answer changes only together with the approval, because the answer was approved for the question as it stood.
  if (old?.answer && i.question !== old.question && !i.ask) throw fieldError('question', 'Send the changed question for approval.');
  const question = old?.answer ? old.question : i.question;
  const [r] = old ? await query<{ id: string }>(`update pc_bank_answer set topic=$2, question=$3, owner_id=$4, draft=$5, draft_proofs=$6, draft_live=$7, draft_state=$8, draft_shipped=false, draft_by_name=$9, draft_at=$10 where id=$1 and draft_state <> 'waiting' returning id`, [old.id, i.topic, question, i.owner_id, same ? null : i.text, same ? [] : i.proofs, same ? [] : i.live, state, o.user.name, at])
    : await query<{ id: string }>(`insert into pc_bank_answer (topic, question, owner_id, draft, draft_proofs, draft_live, draft_state, draft_by_name, draft_at, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) returning id`, [i.topic, question, i.owner_id, i.text, i.proofs, i.live, state, o.user.name, at]);
  if (!r) throw conflict('Somebody changed this answer meanwhile. Open it again.');
  await consoleAudit(o, { action: old ? 'answer.save' : 'answer.create', area: 'proof', target: r.id, summary: `${old ? 'Changed' : 'Added'} the answer to “${i.question}”.`, before: old ? { topic: old.topic, owner: old.owner_id, draft: old.draft } : null, after: { topic: i.topic, owner: i.owner_id, draft: i.text } });
  if (!i.ask) return { id: r.id, waiting: false };
  await query(`update pc_bank_answer set draft_state = 'waiting' where id = $1 and draft_state = 'draft'`, [r.id]);
  // The second person sees by name which documents and live proof stand behind the answer, now and before.
  const titles = new Map((await query<{ id: string; title: string }>(`select id, title from pc_proof where id = any($1::uuid[])`, [[...i.proofs, ...(old?.proofs ?? [])]])).map((p) => [p.id, p.title])); const named = (list: string[] | undefined, name: (k: string) => string | undefined) => (list ?? []).map(name).filter(Boolean).join(', ') || null;
  const behind = [{ what: 'Documents', before: named(old?.proofs, (k) => titles.get(k)), after: named(i.proofs, (k) => titles.get(k)) }, { what: 'Live proof', before: named(old?.live, (k) => LIVE[k as LiveKey]), after: named(i.live, (k) => LIVE[k as LiveKey]) }].filter((c) => c.before || c.after);
  try { await askApproval(o, { kind: 'answer', title: `Approve the answer to “${i.question}”`, summary: i.text!, payload: { id: r.id, question: i.question, text: i.text!, draft_at: at.toISOString() } satisfies Payload, changes: [...(old?.answer && old.question !== i.question ? [{ what: 'Question', before: old.question, after: i.question }] : []), { what: 'Answer', before: old?.answer ?? null, after: i.text }, ...behind] }); }
  catch (e) { await query(`update pc_bank_answer set draft_state = 'draft' where id = $1 and draft_state = 'waiting'`, [r.id]); throw e; }
  return { id: r.id, waiting: true };
}
interface Payload { id: string; question: string; text: string; draft_at: string }
approvalKind<Payload>('answer', { label: 'Questionnaire answer', needs: 'operations.manage',
  apply: async (p, approver, asked) => atOnce(async () => {
    const [r] = await query<Row>(`${SELECT} and w.id = $1 for update of w`, [p.id]); if (!r || r.draft_state !== 'waiting' || r.draft !== p.text || !r.draft_at || new Date(r.draft_at).toISOString() !== p.draft_at) throw conflict('The answer is not as it was when this was asked.'); const at = now();
    await query(`update pc_bank_answer set question = $2, answer = draft, proofs = draft_proofs, live = draft_live, version = version + 1, approved_at = $3, approved_by_name = $4, checked_on = $5, draft = null, draft_proofs = '{}', draft_live = '{}', draft_state = 'none', draft_by_name = null, draft_at = null where id = $1`, [p.id, p.question, at, approver.user.name, today()]);
    await query(`insert into pc_bank_answer_version (answer_id, version, question, answer, written_by_name, approved_by_name, approved_at) values ($1,$2,$3,$4,$5,$6,$7)`, [p.id, r.version + 1, p.question, p.text, asked.byName, approver.user.name, at]); return 'The answer can be given out.';
  }),
  dropped: async (p) => { await query(`update pc_bank_answer set draft_state = 'draft' where id = $1 and draft_state = 'waiting'`, [p.id]); } });

/** The chosen questions with their approved answers, as text for a questionnaire. What is not approved, or is due to be looked at again, is left out and named. */
async function copyOf(o: Operator, ids: string[]) {
  const rows = await query<Row>(`${SELECT} and w.id = any($1::uuid[])`, [ids]); const order = new Map(ids.map((id, n) => [id, n])); rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!); const good = rows.filter((r) => r.answer && !due(r)); if (!good.length) throw badRequest('None of these answers is approved and up to date.');
  // Only proof that may leave SupportSync is named to somebody outside.
  const titles = new Map((await query<{ id: string; title: string }>(`select id, title from pc_proof where id = any($1::uuid[]) and share <> 'internal' and archived_at is null`, [good.flatMap((r) => r.proofs)])).map((p) => [p.id, p.title]));
  const text = good.map((r) => { const proof = r.proofs.map((id) => titles.get(id)).filter(Boolean); return `${r.question}\n${r.answer}${proof.length ? `\nProof: ${proof.join(', ')}` : ''}`; }).join('\n\n');
  await consoleAudit(o, { action: 'answer.copy', area: 'proof', summary: `Copied ${count(good.length, 'approved answer')}.`, after: { answers: good.map((r) => `${r.question} (version ${r.version})`) } });
  return { text, copied: good.length, left_out: rows.filter((r) => !good.includes(r)).map((r) => r.question) };
}

addWaiting('answers', { label: 'Questionnaire answers', needs: 'operations.manage', read: async (o) => {
  if (o.scopeAgencyId) return []; const late = (await query<Row>(`${SELECT} and w.answer is not null`)).filter(due);
  // One line for each owner, however many answers are due.
  return [...new Set(late.map((r) => r.owner_id))].map((owner) => { const of = late.filter((r) => r.owner_id === owner); return { key: `answers:${owner ?? 'nobody'}`, group: 'week' as const, title: of.length === 1 ? `Check the answer to “${of[0]!.question}”` : `Check ${of.length} questionnaire answers again`, why: 'They cannot be copied until somebody has looked', to: '/console/proof?tab=answers&show=due', due: of.map((r) => againOn(r)!).sort()[0]!, owner: of[0]!.owner, ownerId: owner }; });
} });

type P = { Params: { id: string } };
/** `may` refuses who may not change the bank; the page itself asks before (proof.ts). */
export function answerRoutes(app: FastifyInstance, see: (r: FastifyRequest) => Promise<Operator>, may: (r: FastifyRequest) => Promise<Operator>): void {
  const id = (request: FastifyRequest<P>) => z.uuid().parse(request.params.id);
  app.get('/api/console/answers', async (request) => { await see(request); return answerBank(); });
  app.get<P>('/api/console/answers/:id/versions', async (request) => { await see(request); return { versions: await query(`select version, question, answer, written_by_name, approved_by_name, approved_at from pc_bank_answer_version where answer_id = $1 order by version desc`, [id(request)]) }; });
  app.post('/api/console/answers', async (request) => save(await may(request), null, input.parse(request.body)));
  app.put<P>('/api/console/answers/:id', async (request) => save(await may(request), id(request), input.parse(request.body)));
  app.post<P>('/api/console/answers/:id/checked', async (request) => {
    const o = await may(request); const r = await load(id(request)); if (!r.answer) throw conflict('This answer is not approved yet.'); await query(`update pc_bank_answer set checked_on = $2 where id = $1`, [r.id, today()]);
    await consoleAudit(o, { action: 'answer.check', area: 'proof', target: r.id, summary: `Checked that the answer to “${r.question}” is still right.` }); return { ok: true };
  });
  app.delete<P>('/api/console/answers/:id', async (request) => {
    const o = await may(request); const r = await load(id(request)); if (r.draft_state === 'waiting') throw conflict('This answer waits for approval. Take the request back first.'); await query(`update pc_bank_answer set archived_at = $2 where id = $1`, [r.id, now()]);
    await consoleAudit(o, { action: 'answer.remove', area: 'proof', target: r.id, summary: `Took the answer to “${r.question}” out of the bank.` }); return { ok: true };
  });
  app.post('/api/console/answers/copy', async (request) => copyOf(await see(request), z.object({ ids: z.array(z.uuid()).min(1, 'Choose an answer.').max(200) }).parse(request.body).ids));
}
