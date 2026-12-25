// The list of records that may be the same, and what a person decided about each pair (SCRM-160, MEMB-108, MEMB-114),
// after the duplicate queues of Salesforce and HubSpot. Nothing is merged from here by itself or in bulk.
import { z } from 'zod';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { query } from '../../db/client.js';
import { registerDdl, tableOf } from '../../platform/ddl.js';
import { defineAction } from '../../platform/actions.js';
import { listRecords, visibleIds } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import { now } from '../../lib/clock.js';
import { audit } from '../../platform/audit.js';

registerDdl(
  `create table if not exists duplicate_decision (
     agency_id uuid not null references agency(id) on delete cascade, object text not null, a_id uuid not null, b_id uuid not null,
     answer text not null, decided_by text, decided_at timestamptz not null, primary key (agency_id, object, a_id, b_id))`,
);

export const PAIR_OBJECTS = ['member', 'lead', 'contact', 'organization'] as const;
type PairObject = (typeof PAIR_OBJECTS)[number];

const name = (alias: string, object: PairObject) => (object === 'organization' ? `${alias}.name` : `concat_ws(', ', ${alias}.last_name, ${alias}.first_name)`);
/** What tells two records with the same name apart. */
const detail = (alias: string, object: PairObject) => (object === 'member' ? `concat_ws(' · ', ${alias}.number, to_char(${alias}.date_of_birth, 'Mon FMDD, YYYY'))` : object === 'organization' ? `${alias}.city` : `${alias}.email`);
/** An encrypted number is compared by its key. */
const sameKey = (column: string) => `(a.${column}__match is not null and a.${column}__match = b.${column}__match)`;
const same = (column: string) => `(a.${column} is not null and a.${column} <> '' and upper(a.${column}) = upper(b.${column}))`;

/** What makes two records a pair: each rule joins on equal values, so the list stays quick with many records. */
const PAIR_RULES: Record<PairObject, Array<{ on: string; reason: string; score: number }>> = {
  member: [
    { on: sameKey('cin'), reason: 'Same Medi-Cal ID', score: 95 }, { on: sameKey('mbi'), reason: 'Same Medicare ID', score: 95 }, { on: sameKey('plan_member_id'), reason: 'Same health plan member ID', score: 90 },
    { on: `a.date_of_birth = b.date_of_birth and lower(a.last_name) = lower(b.last_name) and similarity(lower(a.first_name), lower(b.first_name)) > 0.4`, reason: 'Same or similar name and same date of birth', score: 85 },
    { on: `a.date_of_birth = b.date_of_birth and ${same('phone')}`, reason: 'Same phone number and date of birth', score: 70 },
  ],
  lead: [
    { on: sameKey('cin'), reason: 'Same Medi-Cal ID', score: 95 }, { on: sameKey('plan_member_id'), reason: 'Same health plan member ID', score: 90 }, { on: same('email'), reason: 'Same email', score: 60 },
    { on: `a.date_of_birth = b.date_of_birth and lower(a.last_name) = lower(b.last_name)`, reason: 'Same last name and date of birth', score: 75 },
  ],
  contact: [
    { on: same('email'), reason: 'Same email', score: 80 },
    { on: `lower(a.first_name) = lower(b.first_name) and lower(a.last_name) = lower(b.last_name) and (a.organization_id is not distinct from b.organization_id or ${same('phone')})`, reason: 'Same name', score: 70 },
  ],
  organization: [{ on: same('npi'), reason: 'Same NPI', score: 95 }, { on: same('tax_id'), reason: 'Same tax ID', score: 90 }, { on: `lower(a.name) = lower(b.name)`, reason: 'Same name', score: 70 }],
};

export interface Pair { a: { id: string; name: string; detail: string | null }; b: { id: string; name: string; detail: string | null }; reasons: string[]; score: number; not_sure_since: string | null; age_days: number }

export async function duplicatePairs(ctx: Ctx, object: PairObject): Promise<Pair[]> {
  assertCan(ctx, `${object}.edit`);
  const table = tableOf(getObject(object)!);
  const found = new Map<string, Pair & { since: Date }>();
  for (const rule of PAIR_RULES[object]) {
    const rows = await query<{ a: string; a_name: string; a_detail: string | null; b: string; b_detail: string | null; b_name: string; since: Date; answer: string | null; decided_at: Date | null }>(
      `select a.id as a, ${name('a', object)} as a_name, ${detail('a', object)} as a_detail, b.id as b, ${name('b', object)} as b_name, ${detail('b', object)} as b_detail, greatest(a.created_at, b.created_at) as since, d.answer, d.decided_at
         from ${table} a join ${table} b on b.agency_id = a.agency_id and a.id < b.id and ${rule.on}
         left join duplicate_decision d on d.agency_id = a.agency_id and d.object = $2 and d.a_id = a.id and d.b_id = b.id
        where a.agency_id = $1 and a.deleted_at is null and b.deleted_at is null and coalesce(d.answer, '') <> 'different'
          ${object === 'organization' ? 'and a.parent_id is distinct from b.id and b.parent_id is distinct from a.id and (a.parent_id is null or a.parent_id is distinct from b.parent_id)' : ''}
          ${object === 'lead' ? `and a.status <> 'converted' and b.status <> 'converted'` : ''}
        order by since desc limit 500`, [ctx.agency.id, object]);
    for (const row of rows) {
      const key = `${row.a}:${row.b}`;
      const pair = found.get(key) ?? { a: { id: row.a, name: row.a_name, detail: row.a_detail }, b: { id: row.b, name: row.b_name, detail: row.b_detail }, reasons: [], score: 0, since: row.since, age_days: 0, not_sure_since: row.answer === 'not_sure' && row.decided_at ? row.decided_at.toISOString() : null };
      if (!pair.reasons.includes(rule.reason)) pair.reasons.push(rule.reason);
      pair.score = Math.max(pair.score, rule.score);
      found.set(key, pair);
    }
  }
  // Both records must be open to the person; a pair with a hidden record is not listed at all.
  const seen = await visibleIds(ctx, object, [...new Set([...found.values()].flatMap((p) => [p.a.id, p.b.id]))]);
  return [...found.values()].filter((p) => seen.has(p.a.id) && seen.has(p.b.id))
    .map(({ since, ...p }) => ({ ...p, age_days: Math.max(0, Math.floor((now().getTime() - new Date(since).getTime()) / 86_400_000)) }))
    .sort((x, y) => y.score - x.score || y.age_days - x.age_days);
}

/** Pairs a person said are different, for one record: the record's own notice leaves them out. */
export async function notSameAs(agencyId: string, object: string, id: string): Promise<Set<string>> {
  const rows = await query<{ other: string }>(`select case when a_id = $3 then b_id else a_id end as other from duplicate_decision where agency_id = $1 and object = $2 and (a_id = $3 or b_id = $3) and answer = 'different'`, [agencyId, object, id]);
  // Intake decides it on the referral too: “not the same person” there answers for the member made from it.
  const onReferrals = object === 'member' ? await query<{ other: string }>(`select case when r.member_id = $2::uuid then x else r.member_id::text end as other from o_referral r, jsonb_array_elements_text(case when jsonb_typeof(r.not_same_ids) = 'array' then r.not_same_ids else '[]'::jsonb end) x
     where r.agency_id = $1 and r.deleted_at is null and r.member_id is not null and (r.member_id = $2::uuid or x = $2::text)`, [agencyId, id]) : [];
  return new Set([...rows, ...onReferrals].map((r) => r.other));
}

defineAction({
  name: 'list_duplicate_pairs', title: 'See possible duplicates', effect: 'read', permission: [],
  description: 'The pairs of records of one type that may be the same, with why and how sure.',
  input: z.object({ object: z.enum(PAIR_OBJECTS).describe('The type of record.') }),
  run: async (ctx, i) => ({ pairs: await duplicatePairs(ctx, i.object) }),
});

/** What tells two members apart beyond their own fields: their health plan and their open cases, as far as this person may see them.
 *  A restricted case the person may not open is not counted and not mentioned. */
async function memberFacts(ctx: Ctx, id: string) {
  const none = { records: [] as Array<Record<string, unknown>> };
  const of = async (object: 'coverage' | 'episode') => (ctx.can(`${object}.view`) ? listRecords(ctx, object, { filters: [{ field: 'member_id', op: 'eq', value: id }], sort: [{ field: 'created_at', dir: 'asc' }], pageSize: 50 }) : none);
  const [coverage, episodes] = await Promise.all([of('coverage'), of('episode')]);
  const label = (row: Record<string, unknown>, key: string) => (row._labels as Record<string, string> | undefined)?.[key];
  const plans = [...new Set([...coverage.records].sort((a, b) => Number(a.rank ?? 1) - Number(b.rank ?? 1)).map((r) => label(r, 'payer_id')).filter(Boolean))];
  return {
    plan: ctx.can('coverage.view') ? plans.join(', ') : null,
    open_cases: ctx.can('episode.view') ? episodes.records.filter((r) => r.stage !== 'closed').map((r) => [label(r, 'program_id'), r.number].filter(Boolean).join(' ')).join(', ') : null,
  };
}

defineAction({
  name: 'compare_duplicates', title: 'Compare records that may be the same', effect: 'read', permission: [],
  description: 'What tells two or three records apart before they are merged: for members, the health plan and the open cases of each.',
  input: z.object({ object: z.enum(PAIR_OBJECTS).describe('The type of record.'), ids: z.array(z.uuid()).min(2).max(3).describe('The records to compare.') }),
  run: async (ctx, i) => {
    assertCan(ctx, `${i.object}.edit`);
    const seen = await visibleIds(ctx, i.object, i.ids);
    const records = await Promise.all(i.ids.filter((id) => seen.has(id)).map(async (id) => ({ id, ...(i.object === 'member' ? await memberFacts(ctx, id) : {}) })));
    return { records };
  },
});

defineAction({
  name: 'answer_duplicate_pairs', title: 'Mark pairs as not duplicates', effect: 'change', permission: [],
  description: 'Records that the two records of each pair are different, so they are not offered again, or that nobody is sure yet. Merges nothing.',
  input: z.object({
    object: z.enum(PAIR_OBJECTS).describe('The type of record.'),
    pairs: z.array(z.object({ a: z.uuid().describe('One record.'), b: z.uuid().describe('The other.') })).min(1).max(200).describe('The pairs.'),
    answer: z.enum(['different', 'not_sure']).describe('Your answer.'),
  }),
  run: async (ctx, i) => {
    assertCan(ctx, `${i.object}.edit`);
    const seen = await visibleIds(ctx, i.object, i.pairs.flatMap((p) => [p.a, p.b]));
    let done = 0;
    for (const pair of i.pairs) {
      if (pair.a === pair.b || !seen.has(pair.a) || !seen.has(pair.b)) continue;
      const [a, b] = pair.a.toLowerCase() < pair.b.toLowerCase() ? [pair.a, pair.b] : [pair.b, pair.a];
      await query(`insert into duplicate_decision (agency_id, object, a_id, b_id, answer, decided_by, decided_at) values ($1,$2,$3,$4,$5,$6,$7)
        on conflict (agency_id, object, a_id, b_id) do update set answer = excluded.answer, decided_by = excluded.decided_by, decided_at = excluded.decided_at`, [ctx.agency.id, i.object, a, b, i.answer, ctx.user.id, now()]);
      done += 1;
    }
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: i.object, recordId: null, recordLabel: '', summary: `${i.answer === 'different' ? 'Marked as different' : 'Marked as not sure'}: ${done} possible duplicate ${done === 1 ? 'pair' : 'pairs'}` });
    return { answered: done };
  },
});
