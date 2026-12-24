// Editions of the state's and federal numbers (NFR-227): entered with the day each takes effect and its document, shown beside the value in force,
// and used only after a second Operator approved them. Precedent: the plan form library (one person maps, another approves).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query, queryAs } from '../../db/client.js';
import { dayIn, DEFAULT_ZONE } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { every, once } from '../../lib/jobs.js';
import { setEditions, STATE_RULES, stateValue, type StateRule } from '../../lib/state-values.js';
import { registerDdl } from '../../platform/ddl.js';
import { consoleAudit, requireOperator, type Operator } from './access.js';
import { requireConfirmed } from './confirm.js';

registerDdl(
  `create table if not exists pc_rule_edition (id uuid primary key default gen_random_uuid(), rule_key text not null, effective_from date not null, value jsonb not null, source text not null,
     proposed_by text not null, proposed_by_name text not null, proposed_at timestamptz not null, approved_by_name text, approved_at timestamptz, removed_at timestamptz)`,
);

export async function loadEditions(): Promise<void> {
  const rows = await queryAs<{ rule_key: string; from: string; value: number | string[] }>('controls', `select rule_key, effective_from::text as from, value from pc_rule_edition where approved_at is not null and removed_at is null order by effective_from, approved_at`);
  setEditions(rows.map((r) => ({ key: r.rule_key, from: r.from, value: r.value })));
}
// Every server takes up an approval made on another one within a minute.
once(loadEditions, 0); every(loadEditions, 60_000);

/** A typed value in the shape of the rule: a whole number, or codes separated by commas. */
export function readValue(key: StateRule, typed: string): number | string[] {
  if (typeof STATE_RULES[key].value === 'number') { const n = Number(typed.trim()); if (!typed.trim() || !Number.isInteger(n) || n < 0) throw badRequest('Enter a whole number.'); return n; }
  const codes = typed.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean); if (!codes.length || codes.some((c) => !/^[A-Z0-9]{5}$/.test(c))) throw badRequest('Enter billing codes of 5 characters, separated by commas.'); return codes;
}

export interface EditionInput { key: StateRule; effective_from: string; value: string; source: string }
export async function proposeEdition(o: Operator, input: EditionInput): Promise<string> {
  const value = readValue(input.key, input.value); const source = input.source.trim(); if (source.length < 3) throw badRequest('Document is required.');
  const [row] = await query<{ id: string }>(`insert into pc_rule_edition (rule_key, effective_from, value, source, proposed_by, proposed_by_name, proposed_at) values ($1,$2,$3,$4,$5,$6,$7) returning id`, [input.key, input.effective_from, JSON.stringify(value), source, o.user.id, o.user.name, now()]);
  await consoleAudit(o, { action: 'state_rule.propose', area: 'flags', target: input.key, summary: `Entered a new edition of “${STATE_RULES[input.key].label}” from ${input.effective_from}.`, after: { value, source } });
  return row!.id;
}
export async function approveEdition(o: Operator, id: string): Promise<void> {
  const [e] = await query<{ rule_key: StateRule; proposed_by: string; from: string }>(`select rule_key, proposed_by, effective_from::text as from from pc_rule_edition where id = $1 and approved_at is null and removed_at is null`, [id]);
  if (!e) throw notFound('Edition'); if (e.proposed_by === o.user.id) throw badRequest('Another Operator must approve what you entered.');
  await query(`update pc_rule_edition set approved_by_name = $2, approved_at = $3 where id = $1`, [id, o.user.name, now()]); await loadEditions();
  await consoleAudit(o, { action: 'state_rule.approve', area: 'flags', target: e.rule_key, summary: `Approved the edition of “${STATE_RULES[e.rule_key].label}” from ${e.from}.` });
}
export async function removeEdition(o: Operator, id: string): Promise<void> {
  const [e] = await query<{ rule_key: StateRule }>(`update pc_rule_edition set removed_at = $2 where id = $1 and approved_at is null and removed_at is null returning rule_key`, [id, now()]); if (!e) throw notFound('Edition');
  await consoleAudit(o, { action: 'state_rule.remove', area: 'flags', target: e.rule_key, summary: `Removed an edition of “${STATE_RULES[e.rule_key].label}” that was not approved.` });
}
const shown = (v: number | string[]) => (Array.isArray(v) ? v.join(', ') : String(v));
export async function listStateRules() {
  const editions = await query<{ id: string; rule_key: string; from: string; value: number | string[]; source: string; proposed_by: string; proposed_by_name: string; approved_by_name: string | null }>(`select id, rule_key, effective_from::text as from, value, source, proposed_by, proposed_by_name, approved_by_name from pc_rule_edition where removed_at is null order by effective_from desc, proposed_at desc`);
  const today = dayIn(DEFAULT_ZONE, now());
  return (Object.keys(STATE_RULES) as StateRule[]).map((key) => { const mine = editions.filter((e) => e.rule_key === key).map((e) => ({ ...e, value: shown(e.value) })); const current = mine.find((e) => e.approved_by_name && e.from <= today);
    return { key, group: STATE_RULES[key].group, label: STATE_RULES[key].label, value: shown(stateValue(key)), from: current?.from ?? null, source: current?.source ?? STATE_RULES[key].source, waiting: mine.filter((e) => !e.approved_by_name), editions: mine }; });
}

const body = z.object({ key: z.enum(Object.keys(STATE_RULES) as [StateRule, ...StateRule[]]), effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.'), value: z.string().max(400), source: z.string().max(300) });
export async function stateRuleRoutes(app: FastifyInstance) {
  app.get('/api/console/state-rules', async (request) => { const o = await requireOperator(request); await loadEditions(); return { rules: await listStateRules(), me: o.user.id }; });
  app.post('/api/console/state-rules', async (request) => { const o = await requireOperator(request, 'flags.change'); return { id: await proposeEdition(o, body.parse(request.body)) }; });
  app.post<{ Params: { id: string } }>('/api/console/state-rules/:id/approve', async (request) => { const o = await requireOperator(request, 'flags.change'); await requireConfirmed(request, o); await approveEdition(o, z.uuid().parse(request.params.id)); return { ok: true }; });
  app.delete<{ Params: { id: string } }>('/api/console/state-rules/:id', async (request) => { const o = await requireOperator(request, 'flags.change'); await removeEdition(o, z.uuid().parse(request.params.id)); return { ok: true }; });
}
