// The states SupportSync may enter: what is known of each, its score, its gaps against California and how far it is. It is a note for the owners. Nothing here is read by an agency's app, by a rule or by
// a setup pack, so a fact that nobody confirmed cannot reach an agency. Precedents: the country pages of Stripe's and Deel's expansion teams (one record, one owner, one next step) and Salesforce's opportunity stages.
import { createHash } from 'node:crypto';
import { query, transaction } from '../../../db/client.js';
import { addDays, dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { conflict, fieldError, notFound } from '../../../lib/errors.js';
import { registerDdl } from '../../../platform/ddl.js';
import { consoleAudit, type Operator } from '../access.js';
import { openApprovals } from './approvals.js';
import { noPerson } from './plain-text.js';
import { ensureChanges, people, watchList } from './rule-changes.js';
import { CHECKED_ON, SEED_BASE, SEED_LOOKOUT, SEED_STATES, type AskWhom, type Certainty, type GapKind } from './states-seed.js';
import { before, FACTORS, GATES, METHOD, MOST, MOVES, STAGES, STEPS, STOPS, type FactorKey, type Gate, type GateKey, type Stage, type StepKey, type StopKey } from './states-method.js';
import { US_STATES } from './us-states.js';

registerDdl(
  `create table if not exists pc_state (code text primary key, stage text not null, stage_since date not null, stage_before text, base boolean not null default false, owner_id text, next_step text, look_again_on date, not_now_reason text, created_by_name text not null, created_at timestamptz not null, updated_at timestamptz not null)`,
  `create table if not exists pc_state_score (state_code text not null references pc_state(code) on delete cascade, factor text not null, points integer check (points between 0 and 2), reason text not null, first boolean not null default false, by_name text not null, at timestamptz not null, primary key (state_code, factor))`,
  `create table if not exists pc_state_fact (id uuid primary key default gen_random_uuid(), state_code text not null references pc_state(code) on delete cascade, position integer not null, program text not null, label text not null, value text, certainty text not null check (certainty in ('read', 'excerpt', 'unconfirmed')), source_title text, source_link text, source_dated text, checked_on date, by_name text not null, updated_at timestamptz not null, removed_at timestamptz)`,
  `create index if not exists pc_state_fact_state on pc_state_fact (state_code, position)`,
  // A row with a base is what one state says differently about a line of California's list.
  `create table if not exists pc_state_gap (id uuid primary key default gen_random_uuid(), state_code text not null references pc_state(code) on delete cascade, base_id uuid references pc_state_gap(id) on delete cascade, position integer not null, kind text not null check (kind in ('carries', 'setting', 'rebuild')), title text not null, note text, by_name text not null, updated_at timestamptz not null, removed_at timestamptz, unique (state_code, base_id))`,
  // One row for each answer of the checklist: a step that was done, a stop that was answered, a gate that was passed.
  `create table if not exists pc_state_check (state_code text not null references pc_state(code) on delete cascade, kind text not null check (kind in ('step', 'stop', 'gate')), key text not null, answer text not null, note text, by_name text not null, asked_by_name text, at timestamptz not null, primary key (state_code, kind, key))`,
  `create table if not exists pc_state_question (id uuid primary key default gen_random_uuid(), state_code text not null references pc_state(code) on delete cascade, whom text not null, question text not null, answer text, answered_by_name text, answered_at timestamptz, created_at timestamptz not null, position integer not null default 0, removed_at timestamptz)`,
  `create table if not exists pc_state_event (id bigserial primary key, state_code text not null references pc_state(code) on delete cascade, at timestamptz not null, by_name text not null, what text not null)`,
);

export type Q = typeof query; export const today = (): string => dayIn(DEFAULT_ZONE, now());
export interface StateRow { code: string; stage: Stage; stage_since: string; stage_before: Stage | null; base: boolean; owner_id: string | null; next_step: string | null; look_again_on: string | null; not_now_reason: string | null }
interface Score { state_code: string; factor: FactorKey; points: number | null; reason: string; first: boolean; by_name: string; at: Date }
export interface Fact { id: string; state_code: string; program: string; label: string; value: string | null; certainty: Certainty; source_title: string | null; source_link: string | null; source_dated: string | null; checked_on: string | null; by_name: string }
interface Gap { id: string; state_code: string; base_id: string | null; kind: GapKind; title: string; note: string | null }
interface Check { state_code: string; kind: 'step' | 'stop' | 'gate'; key: string; answer: string; note: string | null; by_name: string; asked_by_name: string | null; at: Date }
interface Question { id: string; whom: AskWhom; question: string; answer: string | null; answered_by_name: string | null; answered_at: Date | null }
const STATE = `select code, stage, stage_since::text, stage_before, base, owner_id, next_step, look_again_on::text, not_now_reason from pc_state`;
const FACT = `select id, state_code, program, label, value, certainty, source_title, source_link, source_dated, checked_on::text, by_name from pc_state_fact where removed_at is null`;
export const nameOf = (code: string): string => US_STATES[code] ?? code;

// ---------- What it starts with ----------
/** Each shipped state comes in once, whole or not at all. One that is there is never touched again, so what an Operator changed, removed or answered stays. */
export async function ensureStates(): Promise<void> {
  await ensureChanges(); const have = new Set((await query<{ code: string }>(`select code from pc_state`)).map((r) => r.code)); const [seen] = await query<{ n: boolean }>(`select exists (select 1 from pc_watch where purpose = 'opportunity') as n`); if (seen!.n && SEED_STATES.every((s) => have.has(s.code))) return;
  await transaction(async (q) => {
    await q(`select pg_advisory_xact_lock(hashtext('pc_state'))`); const at = now(); const by = 'SupportSync, shipped'; const day = today(); const base = new Map<string, string>();
    for (const s of SEED_STATES) {
      const [made] = await q(`insert into pc_state (code, stage, stage_since, base, next_step, created_by_name, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$7) on conflict do nothing returning code`, [s.code, s.stage, day, Boolean(s.base), s.next, by, at]); if (!made) continue;
      if (s.base) for (const [n, g] of SEED_BASE.entries()) { const [row] = await q<{ id: string }>(`insert into pc_state_gap (state_code, position, kind, title, note, by_name, updated_at) values ($1,$2,$3,$4,$5,$6,$7) returning id`, [s.code, n, g.kind, g.title, g.note, by, at]); base.set(g.key, row!.id); }
      for (const [n, f] of s.facts.entries()) await q(`insert into pc_state_fact (state_code, position, program, label, value, certainty, source_title, source_link, source_dated, checked_on, by_name, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [s.code, n, f.program, f.label, f.value, f.certainty, f.source?.title ?? null, f.source?.link ?? null, f.source?.dated ?? null, CHECKED_ON, by, at]);
      for (const [factor, [points, reason]] of Object.entries(s.scores ?? {})) await q(`insert into pc_state_score (state_code, factor, points, reason, first, by_name, at) values ($1,$2,$3,$4,true,$5,$6)`, [s.code, factor, points, reason, by, at]);
      for (const [key, note] of Object.entries(s.gaps ?? {})) { const id = base.get(key); const g = SEED_BASE.find((x) => x.key === key); if (id && g) await q(`insert into pc_state_gap (state_code, base_id, position, kind, title, note, by_name, updated_at) values ($1,$2,0,$3,$4,$5,$6,$7)`, [s.code, id, g.kind, g.title, note, by, at]); }
      for (const [n, [whom, question]] of (s.questions ?? []).entries()) await q(`insert into pc_state_question (state_code, whom, question, created_at, position) values ($1,$2,$3,$4,$5)`, [s.code, whom, question, at, n]);
    }
    if (!(await q(`select 1 from pc_watch where purpose = 'opportunity' limit 1`)).length) for (const w of SEED_LOOKOUT) await q(`insert into pc_watch (publisher, title, link, every_days, created_on, purpose, us_state) values ($1,$2,$3,$4,$5,'opportunity',$6)`, [w.publisher, w.title, w.link, w.days, day, w.state]);
  });
}

// ---------- Reading ----------
export const GATE_KIND = 'state_gate'; export interface GateAsk { code: string; gate: GateKey; facts: string }
export const waitingGates = async (): Promise<Map<string, { id: string; by: string; gate: GateKey }>> => new Map((await openApprovals(GATE_KIND)).map((a) => { const p = a.payload as GateAsk; return [p.code, { id: a.id, by: a.asked_by_name, gate: p.gate }]; }));
/** Everything about some states at once, for the list and for one. */
export interface Known { row: StateRow; scores: Score[]; facts: Fact[]; checks: Check[] }
export async function known(codes: string[] | null, q: Q = query): Promise<Known[]> {
  const rows = await q<StateRow>(`${STATE} where $1::text[] is null or code = any($1)`, [codes]); const scores = await q<Score>(`select * from pc_state_score where $1::text[] is null or state_code = any($1)`, [codes]); const facts = await q<Fact>(`${FACT} and ($1::text[] is null or state_code = any($1)) order by position, id`, [codes]); const checks = await q<Check>(`select * from pc_state_check where $1::text[] is null or state_code = any($1)`, [codes]);
  return rows.map((row) => ({ row, scores: scores.filter((x) => x.state_code === row.code), facts: facts.filter((x) => x.state_code === row.code), checks: checks.filter((x) => x.state_code === row.code) }));
}
export async function knownOf(code: string, q: Q = query): Promise<Known> { const [k] = await known([code], q); if (!k) throw notFound('State'); return k; }
/** Null while nobody scored it: a state that is only watched has no score, which is not a score of 0. */
export const scoreOf = (k: Known): { points: number; of: number; unknown: number; first: boolean } | null => (k.scores.length ? { points: k.scores.reduce((n, s) => n + (s.points ?? 0), 0), of: MOST, unknown: FACTORS.length - k.scores.filter((s) => s.points !== null).length, first: k.scores.some((s) => s.first) } : null);

const has = (k: Known, kind: Check['kind'], key: string) => k.checks.find((c) => c.kind === kind && c.key === key) ?? null;
export const stepDone = (k: Known, key: StepKey): boolean => Boolean(has(k, 'step', key)); export const gatePassed = (k: Known, key: GateKey): boolean => Boolean(has(k, 'gate', key));
export interface Missing { kind: 'step' | 'stop' | 'gate'; key: string; text: string }
/** Why this gate cannot be asked for yet, one line for each thing. Empty: it can. */
export function missingFor(k: Known, gate: Gate): Missing[] {
  const first = before(gate.gate);
  return [...first.gates.filter((g) => !gatePassed(k, g.gate)).map((g): Missing => ({ kind: 'gate', key: g.gate, text: `Gate ${g.gate.toUpperCase()} is not passed` })), ...first.steps.filter((s) => !stepDone(k, s.step)).map((s): Missing => ({ kind: 'step', key: s.step, text: `Step not done: ${s.title}` })),
    ...gate.stops.flatMap((key): Missing[] => { const c = has(k, 'stop', key); return !c ? [{ kind: 'stop', key, text: `Not answered: ${STOPS[key]}` }] : c.answer === 'stop' ? [{ kind: 'stop', key, text: `This stops it: ${STOPS[key]}` }] : []; })];
}
/** The gate this state stands before, in the stage where it is asked. */
export const gateNow = (k: Known): Gate | null => { const g = GATES.find((x) => !gatePassed(k, x.gate)); return g && !k.row.base && g.at === k.row.stage ? g : null; };
export const movesNow = (k: Known) => (k.row.base ? [] : k.row.stage === 'not_now' ? [{ to: (k.row.stage_before === 'watching' ? 'watching' : 'researching') as Stage, label: 'Take it up again', back: false, missing: [] as string[] }] : (MOVES[k.row.stage] ?? []).map((m) => ({ to: m.to, label: m.label, back: Boolean(m.back),
  missing: [...(m.gates ?? []).filter((g) => !gatePassed(k, g)).map((g) => `Gate ${g.toUpperCase()} is not passed`), ...(m.step && !stepDone(k, m.step) ? [`Step not done: ${STEPS.find((s) => s.step === m.step)!.title}`] : [])] })));
/** What the person who decides goes by. When any of it changes meanwhile, their yes would be about something else. */
export const factsOf = (k: Known): string => createHash('sha256').update(JSON.stringify([k.row.stage, k.scores.map((s) => [s.factor, s.points, s.reason]).sort(), k.facts.map((f) => [f.id, f.program, f.label, f.value, f.certainty, f.source_title, f.source_link, f.source_dated, f.checked_on]).sort(), k.checks.map((c) => [c.kind, c.key, c.answer, c.note]).sort()])).digest('hex').slice(0, 24);

const nextOf = (k: Known, waits: { gate: GateKey } | undefined): string | null => {
  if (waits) return `Decision on gate ${waits.gate.toUpperCase()}`; if (k.row.next_step) return k.row.next_step; if (k.row.base || k.row.stage === 'open' || k.row.stage === 'not_now') return null; if (k.row.stage === 'watching') return 'Start research';
  const open = METHOD.find((m) => ('gate' in m ? !gatePassed(k, m.gate) : !stepDone(k, m.step))); return open ? ('gate' in open ? `Ask for the decision on gate ${open.gate.toUpperCase()}` : open.title) : null;
};
const ORDER: Stage[] = ['pilot', 'practice', 'building', 'decision', 'researching', 'watching', 'open', 'not_now'];
export async function listStates() {
  await ensureStates(); const [all, who, waits, watches, findings] = await Promise.all([known(null), people(), waitingGates(), watchList('opportunity'), openFindings()]); const names = new Map(who.map((p) => [p.value, p.label])); const day = today();
  const states = all.map((k) => ({ code: k.row.code, name: nameOf(k.row.code), stage: k.row.stage, base: k.row.base, score: scoreOf(k), next: nextOf(k, waits.get(k.row.code)), owner: k.row.owner_id ? names.get(k.row.owner_id) ?? null : null, again: k.row.look_again_on, againDue: Boolean(k.row.look_again_on && k.row.look_again_on <= day), waits: waits.has(k.row.code) }))
    .sort((a, b) => ORDER.indexOf(a.stage) - ORDER.indexOf(b.stage) || (b.score?.points ?? -1) - (a.score?.points ?? -1) || a.name.localeCompare(b.name));
  return { today: day, states, people: who, watches, findings, others: Object.entries(US_STATES).filter(([c]) => !states.some((s) => s.code === c)).map(([value, label]) => ({ value, label })) };
}
export interface Finding { id: string; title: string; what: string; publisher: string; source_title: string; source_link: string | null; found_on: string; certainty: 'document' | 'excerpt'; us_state: string | null; created_by_name: string }
export const openFindings = (q: Q = query): Promise<Finding[]> => q<Finding>(`select id, title, what, publisher, source_title, source_link, found_on::text, certainty, us_state, created_by_name from pc_change where kind = 'opportunity' and state = 'found' order by found_on, title`);

/** California's list, with what this state says differently about each line, and the state's own lines after it. */
async function gapsOf(code: string) {
  const rows = await query<Gap>(`select g.id, g.state_code, g.base_id, g.kind, g.title, g.note from pc_state_gap g join pc_state s on s.code = g.state_code where g.removed_at is null and (s.base or g.state_code = $1) order by s.base desc, g.position, g.updated_at, g.id`, [code]); const base = rows.filter((r) => r.state_code !== code); const own = rows.filter((r) => r.state_code === code);
  return [...base.map((b) => { const o = own.find((x) => x.base_id === b.id); return { id: b.id, own: o ? 'changed' as const : null, kind: o?.kind ?? b.kind, title: b.title, note: o ? o.note : b.note }; }), ...own.filter((o) => !o.base_id).map((o) => ({ id: o.id, own: 'added' as const, kind: o.kind, title: o.title, note: o.note }))];
}
export async function statePage(code: string) {
  await ensureStates(); const k = await knownOf(code); const [who, waits, gaps, questions, events, watches] = await Promise.all([people(), waitingGates(), gapsOf(code), query<Question>(`select id, whom, question, answer, answered_by_name, answered_at from pc_state_question where state_code = $1 and removed_at is null order by answered_at nulls first, position, created_at`, [code]), query<{ at: Date; by_name: string; what: string }>(`select at, by_name, what from pc_state_event where state_code = $1 order by id desc limit 100`, [code]), watchList('opportunity')]);
  const names = new Map(who.map((p) => [p.value, p.label])); const gate = gateNow(k); const r = k.row;
  // Each document once, with how it was read. The same page may stand behind many facts.
  const sources = new Map<string, { title: string; link: string | null; dated: string | null; checkedOn: string | null; certainty: Certainty; facts: number }>(); for (const f of k.facts) if (f.source_title || f.source_link) { const key = `${f.source_link ?? ''}|${f.source_title ?? ''}`; const s = sources.get(key); if (!s) sources.set(key, { title: f.source_title ?? f.source_link!, link: f.source_link, dated: f.source_dated, checkedOn: f.checked_on, certainty: f.certainty, facts: 1 }); else { s.facts++; if ((f.checked_on ?? '') > (s.checkedOn ?? '')) s.checkedOn = f.checked_on; if (f.certainty === 'excerpt') s.certainty = 'excerpt'; } }
  return { code, name: nameOf(code), stage: r.stage, stageSince: r.stage_since, base: r.base, ownerId: r.owner_id, owner: r.owner_id ? names.get(r.owner_id) ?? null : null, nextStep: r.next_step, next: nextOf(k, waits.get(code)), again: r.look_again_on, notNow: r.not_now_reason, today: today(), people: who, waiting: waits.get(code) ?? null, score: scoreOf(k),
    factors: FACTORS.map((f) => { const s = k.scores.find((x) => x.factor === f.key); return { key: f.key, label: f.label, scale: f.points, points: s?.points ?? null, reason: s?.reason ?? null, first: s?.first ?? false, by: s?.by_name ?? null, at: s?.at ?? null }; }),
    facts: k.facts.map((f) => ({ id: f.id, program: f.program, label: f.label, value: f.value, certainty: f.certainty, sourceTitle: f.source_title, sourceLink: f.source_link, sourceDated: f.source_dated, checkedOn: f.checked_on, by: f.by_name })), gaps, questions: questions.map((x) => ({ id: x.id, whom: x.whom, question: x.question, answer: x.answer, answeredBy: x.answered_by_name, answeredAt: x.answered_at })), sources: [...sources.values()], watches: watches.filter((w) => w.usState === code), events,
    gate: gate && { key: gate.gate, title: gate.title, question: gate.question, missing: missingFor(k, gate) }, moves: movesNow(k),
    method: METHOD.map((m) => { const c = has(k, 'gate' in m ? 'gate' : 'step', 'gate' in m ? m.gate : m.step); const done = c && { note: c.note, by: c.by_name, askedBy: c.asked_by_name, at: c.at }; return 'gate' in m ? { kind: 'gate' as const, key: m.gate, title: m.title, text: m.question, confirms: null, done, locked: false } : { kind: 'step' as const, key: m.step, title: m.title, text: m.how, confirms: m.confirms, done, locked: before(m.step).gates.some((g) => !gatePassed(k, g.gate)) }; }),
    stops: (Object.keys(STOPS) as StopKey[]).map((key) => { const c = has(k, 'stop', key); return { key, text: STOPS[key], from: GATES.find((g) => g.stops.includes(key))!.gate, answer: c ? c.answer as 'clear' | 'stop' : null, note: c?.note ?? null, by: c?.by_name ?? null, at: c?.at ?? null }; }) };
}

// ---------- Changing ----------
/** One change at a time on a state, with its row held, so that two people cannot move it two ways at once. The change, its line in the history and nothing in between. */
export async function onState(o: Operator, code: string, action: string, run: (k: Known, q: Q) => Promise<{ what: string; before?: unknown; after?: unknown; reason?: string | null }>): Promise<void> {
  await ensureStates(); const r = await transaction(async (q) => { const [held] = await q(`select code from pc_state where code = $1 for update`, [code]); if (!held) throw notFound('State'); const done = await run(await knownOf(code, q), q); await q(`update pc_state set updated_at = $2 where code = $1`, [code, now()]); await happened(q, code, o.user.name, done.what); return done; });
  await consoleAudit(o, { action: `state.${action}`, area: 'readiness', target: code, summary: `${nameOf(code)}: ${r.what}`, before: r.before, after: r.after, reason: r.reason ?? null });
}
export const happened = (q: Q, code: string, by: string, what: string) => q(`insert into pc_state_event (state_code, at, by_name, what) values ($1,$2,$3,$4)`, [code, now(), by, what]);
export const notBase = (k: Known) => { if (k.row.base) throw conflict(`${nameOf(k.row.code)} is where SupportSync works already. The other states are compared with it.`); };
/** While somebody decides, what they decide about stays as it is. */
export const notWaiting = async (code: string) => { if ((await waitingGates()).has(code)) throw conflict('This state waits for a decision. Take that request back first.'); };
/** The stage with its date. Going back to before a gate takes that decision back. */
export async function setStage(q: Q, k: Known, to: Stage, more: { reason?: string | null; again?: string | null } = {}): Promise<void> {
  const undone = to === 'not_now' ? [] : k.row.stage === 'not_now' ? GATES : GATES.filter((g) => g.undone.includes(to)); await q(`delete from pc_state_check where state_code = $1 and kind = 'gate' and key = any($2::text[])`, [k.row.code, undone.map((g) => g.gate)]);
  await q(`update pc_state set stage = $2, stage_since = $3, stage_before = $4, not_now_reason = $5, look_again_on = $6 where code = $1`, [k.row.code, to, today(), k.row.stage, to === 'not_now' ? more.reason ?? null : null, to === 'not_now' ? more.again : k.row.stage === 'not_now' ? null : k.row.look_again_on]);
}
const AMOUNT = /\$\s?\d|\b\d[\d,.]*\s?(?:dollars|usd)\b/i;
/** What people type here is read by others and may be copied on: no number that identifies a person, and no amount that would be out of date without anybody seeing it. */
export function cleanText(fields: Record<string, unknown>): void { for (const [field, v] of Object.entries(fields)) if (typeof v === 'string') { noPerson(field, v); if (AMOUNT.test(v)) throw fieldError(field, 'Leave the amount out. Write “Rate published” and name the source.'); } }
export interface FactInput { program: string; label: string; value: string | null; certainty: Certainty; source_title: string | null; source_link: string | null; source_dated: string | null; checked_on: string | null }
export async function addFact(q: Q, code: string, f: FactInput, by: string): Promise<string> {
  const [n] = await q<{ n: number }>(`select coalesce(max(position), -1)::int + 1 as n from pc_state_fact where state_code = $1`, [code]);
  const [made] = await q<{ id: string }>(`insert into pc_state_fact (state_code, position, program, label, value, certainty, source_title, source_link, source_dated, checked_on, by_name, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`, [code, n!.n, f.program, f.label, f.value, f.certainty, f.source_title, f.source_link, f.source_dated, f.checked_on, by, now()]); return made!.id;
}
/** A new state on the list. Null when it is there already, also when two people add it at the same moment. */
export const addState = async (q: Q, o: Operator, code: string, v: { owner_id: string | null; next_step: string | null }): Promise<string | null> => { const [made] = await q<{ code: string }>(`insert into pc_state (code, stage, stage_since, owner_id, next_step, created_by_name, created_at, updated_at) values ($1,'watching',$2,$3,$4,$5,$6,$6) on conflict do nothing returning code`, [code, today(), v.owner_id, v.next_step, o.user.name, now()]); if (!made) return null; await happened(q, code, o.user.name, 'Added'); return made.code; };
export const inAWeek = (): string => addDays(today(), 7);
