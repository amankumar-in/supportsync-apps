// Details of a member that a plan's file gives differently from the record. Nothing is overwritten: each difference waits beside our value,
// with where both come from, until a named person takes one of them. Precedent: the demographics update queue of athenahealth and Epic's
// patient information reconciliation (ours, theirs, source, accept one or all).
import { isDeepStrictEqual } from 'node:util';
import { sealedJson } from '../../platform/sealed-tables.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { count, phoneText, usDay } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord, picklistOptions, updateRecord, visibleIds } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask } from '../clinical/common.js';
import { planFilePeople } from './people.js';
import { rememberPlanValues } from './plan-data.js';
import { logEvent } from './settings.js';

registerDdl(
  `create table if not exists exchange_value_change (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, part text not null, ours jsonb not null, plan jsonb not null, ours_source text,
     file_id uuid not null, row_id uuid, row_index integer not null, state text not null default 'open', decided_by text, decided_by_name text, decided_at timestamptz, note text, created_at timestamptz not null
   )`,
  `create unique index if not exists exchange_value_change_open on exchange_value_change (agency_id, member_id, part) where state = 'open'`,
  `create index if not exists exchange_value_change_member on exchange_value_change (agency_id, member_id, created_at desc)`,
);

/** Fields that only make sense together: a street of one address with the city of another is wrong. */
const TOGETHER: Record<string, string[]> = { address: ['street', 'city', 'state', 'zip'], mailing_address: ['mailing_street', 'mailing_city', 'mailing_state', 'mailing_zip'] };
const PART_LABEL: Record<string, string> = {
  address: 'Home address', mailing_address: 'Mailing address', first_name: 'First name', last_name: 'Last name', date_of_birth: 'Date of birth', phone: 'Phone', email: 'Email', mrn: 'Medical record number', best_time: 'Best time to reach',
  preferred_contact: 'Preferred contact', cin: 'Medi-Cal ID (CIN)', plan_member_id: 'Plan member ID', spoken_language: 'Spoken language', written_language: 'Written language', sex_at_birth: 'Sex assigned at birth',
  plan_race_code: 'Race or ethnicity code from the plan', pcp_organization_id: 'Primary care provider',
};
export const partLabel = (part: string) => PART_LABEL[part] ?? part;
const partOf = (field: string) => Object.entries(TOGETHER).find(([, fields]) => fields.includes(field))?.[0] ?? field;
export const plain = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : /^\d{4}-\d{2}-\d{2}T/.test(String(v ?? '')) ? String(v).slice(0, 10) : String(v ?? '').trim());
const same = (a: unknown, b: unknown) => plain(a).toLowerCase() === plain(b).toLowerCase();

export interface Difference { part: string; ours: Record<string, string>; plan: Record<string, string> }
/** Splits what a file gives into what fills an empty place and what differs from the record. `free` names values nobody chose (a default), which count as empty. */
export function compareWithRecord(member: RecordRow, filled: Record<string, unknown>, free: (field: string, ours: string) => boolean): { fill: Record<string, unknown>; differ: Difference[]; /** Parts and values in which file and record say the same, now or after the empty places are filled. */ agreed: { parts: string[]; values: Record<string, unknown> } } {
  const parts = new Map<string, string[]>(); for (const f of Object.keys(filled)) parts.set(partOf(f), [...(parts.get(partOf(f)) ?? []), f]);
  const fill: Record<string, unknown> = {}; const differ: Difference[] = []; const agreed = { parts: [] as string[], values: {} as Record<string, unknown> }; const agree = (part: string, fields: string[]) => { agreed.parts.push(part); for (const f of fields) agreed.values[f] = filled[f]; };
  for (const [part, fields] of parts) {
    const has = (TOGETHER[part] ?? fields).filter((f) => plain(member[f]) && !free(f, plain(member[f])));
    if (!has.length) { for (const f of fields) if (!same(member[f], filled[f])) fill[f] = filled[f]; agree(part, fields); continue; }
    if (fields.every((f) => same(member[f], filled[f]))) { agree(part, fields); continue; }
    // The state follows from the ZIP code in a plan's file; alone it says nothing about the address.
    if (fields.filter((f) => !/state$/.test(f)).every((f) => same(member[f], filled[f]))) { for (const f of fields) if (!plain(member[f])) fill[f] = filled[f]; agree(part, fields); continue; }
    const of = TOGETHER[part] ?? fields; differ.push({ part, ours: Object.fromEntries(of.map((f) => [f, plain(member[f])])), plan: Object.fromEntries(fields.map((f) => [f, plain(filled[f])])) });
  }
  return { fill, differ, agreed };
}

/** The place of an earlier case in the list of differences. */
const EARLIER = 'earlier_case';
const keyOf = (memberId: string) => `plan-values:${memberId}`;
/** Puts the differences in front of a person. One the person already decided about, with the same values, is not asked again. */
export async function noteDifferences(ctx: Ctx, member: RecordRow, differ: Difference[], agreed: string[], from: { fileId: string; file: string; rowId: string; row: number; assignee: string | null }): Promise<number> {
  // The newer file no longer differs here, so the open question is answered.
  if (agreed.length) await query(`update exchange_value_change set state = 'settled', decided_at = $4, note = $5 where agency_id = $1 and member_id = $2 and state = 'open' and part = any($3)`, [ctx.agency.id, member.id, agreed, now(), `File ${from.file} gives our value`]);
  let open = 0;
  for (const d of differ) {
    const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v)); const kept = await query<{ ours: unknown; plan: unknown }>(`select ours, plan from exchange_value_change where agency_id = $1 and member_id = $2 and part = $3 and state = 'kept'`, [ctx.agency.id, member.id, d.part]);
    if (kept.some((k) => isDeepStrictEqual(k, { ours: plain(d.ours), plan: plain(d.plan) }))) continue;
    await query(`insert into exchange_value_change (agency_id, member_id, part, ours, plan, ours_source, file_id, row_id, row_index, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      on conflict (agency_id, member_id, part) where state = 'open' do update set ours = excluded.ours, plan = excluded.plan, ours_source = excluded.ours_source, file_id = excluded.file_id, row_id = excluded.row_id, row_index = excluded.row_index`,
      [ctx.agency.id, member.id, d.part, sealedJson(ctx.agency.id, d.ours), sealedJson(ctx.agency.id, d.plan), await sourceOf(ctx, member, d), from.fileId, from.rowId, from.row, now()]);
    open += 1;
  }
  if (open) await createTask(ctx, { subject: `Decide on ${count(open, 'detail')} that the plan’s file gives differently for ${String(member.first_name)} ${String(member.last_name)}`, short: 'Compare with the plan’s file', member_id: member.id, assignee_id: from.assignee ?? (await planFilePeople(ctx.agency.id)).owner?.id ?? null, due_date: null, type: 'review', source: 'Plan data files', source_key: keyOf(member.id) });
  else await closeWhenDone(ctx, member.id);
  return open;
}
async function closeWhenDone(ctx: Ctx, memberId: string): Promise<void> { if (!(await query(`select 1 from exchange_value_change where agency_id = $1 and member_id = $2 and state = 'open' and part <> $3 limit 1`, [ctx.agency.id, memberId, EARLIER])).length) await closeTask(ctx, keyOf(memberId)); if (!(await query(`select 1 from exchange_value_change where agency_id = $1 and member_id = $2 and state = 'open' and part = $3 limit 1`, [ctx.agency.id, memberId, EARLIER])).length) await closeTask(ctx, `plan-returned:${memberId}`); }

/** The plan calls a member Returned: the case they had before is offered to be linked to the new referral. Nothing is reopened. */
export async function noteReturned(ctx: Ctx, member: RecordRow, referralId: string, from: { fileId: string; rowId: string; row: number; assignee: string | null }): Promise<boolean> {
  const [last] = await query<{ id: string; number: string; closed_on: string | null; referral_id: string | null; program_id: string | null }>(`select id, number, to_char(closed_on, 'YYYY-MM-DD') as closed_on, referral_id, program_id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and stage = 'closed' order by closed_on desc nulls last, created_at desc limit 1`, [ctx.agency.id, member.id]); if (!last) return false;
  const made = await query(`insert into exchange_value_change (agency_id, member_id, part, ours, plan, ours_source, file_id, row_id, row_index, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict (agency_id, member_id, part) where state = 'open' do nothing returning 1`,
    [ctx.agency.id, member.id, EARLIER, sealedJson(ctx.agency.id, { episode_id: last.id, number: last.number, closed_on: last.closed_on ?? '', referral_id: last.referral_id ?? '' }), sealedJson(ctx.agency.id, { referral_id: referralId }), 'Case record', from.fileId, from.rowId, from.row, now()]); if (!made.length) return false;
  await createTask(ctx, { subject: `Link the earlier case of ${String(member.first_name)} ${String(member.last_name)}: the plan lists them as returned`, short: 'Link the earlier case', member_id: member.id, links: { referral_id: referralId }, assignee_id: from.assignee ?? (await planFilePeople(ctx.agency.id)).owner?.id ?? null, type: 'review', source: 'Plan data files', source_key: `plan-returned:${member.id}` }); return true;
}
/** Links the new referral, and its case when there is one, to what was closed before. */
async function linkEarlier(ctx: Ctx, r: { ours: Record<string, string>; plan: Record<string, string>; file: string; row_index: number }): Promise<void> {
  if (!ctx.can('referral.edit')) throw badRequest('Linking an earlier case needs the right to edit referrals.'); const reason = `Returned in plan file ${r.file}, row ${r.row_index + 1}`; const referral = await getRecord(ctx, 'referral', r.plan.referral_id!);
  if (r.ours.referral_id && r.ours.referral_id !== referral.id) await updateRecord(ctx, 'referral', referral.id, { re_referral_of_id: r.ours.referral_id }, { reason });
  if (referral.episode_id && referral.episode_id !== r.ours.episode_id) await updateRecord(ctx, 'episode', String(referral.episode_id), { prior_episode_id: r.ours.episode_id }, { reason });
}

/** Where our value comes from: an earlier file of the plan, or the person who last changed it. */
async function sourceOf(ctx: Ctx, member: RecordRow, d: Difference): Promise<string> {
  const fields = Object.keys(d.ours); const given = new Map((await query<{ field: string; value: string; number: string | null; on: string | null }>(`select v.field, v.value, f.number, to_char(f.created_at at time zone $3, 'YYYY-MM-DD') as "on" from exchange_plan_value v left join o_exchange_file f on f.id = v.file_id where v.agency_id = $1 and v.member_id = $2`, [ctx.agency.id, member.id, ctx.agency.timezone])).map((r) => [r.field, r]));
  const main = fields.find((f) => d.ours[f]) ?? fields[0]!; const plan = given.get(main); if (plan && same(plan.value, d.ours[main]) && plan.number) return `Plan file ${plan.number}, ${usDay(plan.on!)}`;
  const [last] = await query<{ who: string | null; on: string }>(`select user_name as who, to_char(at at time zone $4, 'YYYY-MM-DD') as "on" from audit_log where agency_id = $1 and object = 'member' and record_id = $2 and (action = 'create' or changes ?| $3::text[]) order by at desc limit 1`, [ctx.agency.id, member.id, fields, ctx.agency.timezone]);
  return last ? `${last.who ?? 'Imported'}, ${usDay(last.on)}` : 'Member record';
}

async function wording(ctx: Ctx): Promise<(part: string, v: Record<string, string>) => string> {
  const LIST: Record<string, string> = { spoken_language: 'language', written_language: 'language', preferred_contact: 'contact_method', sex_at_birth: 'sex_at_birth' };
  const words = new Map<string, string>(); for (const list of new Set(Object.values(LIST))) for (const o of await picklistOptions(ctx.agency.id, list)) words.set(`${list}:${o.value}`, o.label);
  const label = (list: string, value: string): string => words.get(`${list}:${value}`) ?? value;
  return (part, v) => {
    if (part in TOGETHER) { const [street, city, state, zip] = TOGETHER[part]!.map((f) => v[f] ?? ''); return [street, city, [state, zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') || 'Empty'; }
    const value = v[part] ?? ''; if (!value) return 'Empty'; if (part === 'date_of_birth') return usDay(value); if (part === 'phone') return phoneText(value); return LIST[part] ? label(LIST[part]!, value) : value;
  };
}

export interface OpenValue { id: string; part: string; label: string; ours: string; plan: string; ours_source: string; file_id: string; file: string; file_on: string; row: number; record_type: string | null; contact: boolean }
export interface MemberValues { member_id: string; name: string; values: OpenValue[] }
/** What waits for a decision, for the members this person may open. The rest is counted, never named. */
export async function openValues(ctx: Ctx, memberId?: string): Promise<{ members: MemberValues[]; hidden: number; may_decide: boolean }> {
  const rows = await query<{ id: string; member_id: string; part: string; ours: Record<string, string>; plan: Record<string, string>; ours_source: string; file_id: string; file: string; file_on: string; row_index: number; record_type: string | null }>(
    `select c.id, c.member_id, c.part, c.ours, c.plan, c.ours_source, c.file_id, f.number as file, to_char(f.created_at at time zone $2, 'YYYY-MM-DD') as file_on, c.row_index, r.record_type
       from exchange_value_change c join o_exchange_file f on f.id = c.file_id left join exchange_file_row r on r.id = c.row_id where c.agency_id = $1 and c.state = 'open' ${memberId ? 'and c.member_id = $3' : ''} order by c.created_at, c.part limit 2000`, [ctx.agency.id, ctx.agency.timezone, ...(memberId ? [memberId] : [])]);
  const ids = [...new Set(rows.map((r) => r.member_id))]; const seen = ctx.can('member.view') ? await visibleIds(ctx, 'member', ids) : new Set<string>(); const say = await wording(ctx); const members: MemberValues[] = [];
  const orgs = new Map((await query<{ id: string; name: string }>(`select id::text, name from o_organization where agency_id = $1 and id::text = any($2)`, [ctx.agency.id, rows.filter((r) => r.part === 'pcp_organization_id').flatMap((r) => [r.ours[r.part], r.plan[r.part]]).filter(Boolean)])).map((o) => [o.id, o.name]));
  for (const id of ids) {
    if (!seen.has(id)) continue; const m = await getRecord(ctx, 'member', id, { audit: false }); const mine = rows.filter((r) => r.member_id === id); const values: OpenValue[] = [];
    for (const r of mine) {
      if (r.part === EARLIER) { values.push({ id: r.id, part: r.part, label: 'Earlier case', ours: `${r.ours.number}${r.ours.closed_on ? `, closed ${usDay(r.ours.closed_on)}` : ', closed'}`, plan: 'Returned', ours_source: r.ours_source, file_id: r.file_id, file: r.file, file_on: r.file_on, row: r.row_index + 1, record_type: r.record_type || null, contact: false }); continue; }
      // Somebody corrected the record meanwhile: nothing is left to decide.
      if (Object.entries(r.plan).every(([f, v]) => same(m[f], v))) { await query(`update exchange_value_change set state = 'settled', decided_at = $2, note = 'The record shows the plan’s value' where id = $1`, [r.id, now()]); continue; }
      const words = (v: Record<string, string>) => (r.part === 'pcp_organization_id' ? orgs.get(v[r.part] ?? '') ?? 'Empty' : say(r.part, v)); const current = Object.fromEntries(Object.keys(r.ours).map((f) => [f, plain(m[f])]));
      values.push({ id: r.id, part: r.part, label: partLabel(r.part), ours: words(current), plan: words({ ...(r.part in TOGETHER ? current : {}), ...r.plan }), ours_source: r.ours_source, file_id: r.file_id, file: r.file, file_on: r.file_on, row: r.row_index + 1, record_type: r.record_type || null, contact: r.part in TOGETHER || r.part === 'phone' });
    }
    if (values.length) members.push({ member_id: id, name: `${String(m.last_name)}, ${String(m.first_name)}`, values }); else await closeWhenDone(ctx, id);
  }
  return { members, hidden: ids.filter((id) => !seen.has(id)).length, may_decide: ctx.can('member.edit') };
}

defineAction({ name: 'list_plan_file_values', title: 'List member details a plan’s file gives differently', effect: 'read', permission: ['member.view'], description: 'Member details in a health plan’s file that differ from the record, with where both values come from. A person decides on each.', input: z.object({ member_id: z.uuid().nullish().describe('Only this member.') }), run: (ctx, i) => openValues(ctx, i.member_id ?? undefined) });
defineAction({
  name: 'decide_plan_file_values', title: 'Decide on member details from a plan’s file', effect: 'change', permission: ['member.edit'], description: 'For member details that a health plan’s file gives differently: takes the plan’s value onto the member record, or keeps ours. The decision is kept with the person’s name and the file.',
  input: z.object({ take: z.array(z.uuid()).max(200).default([]).describe('Differences where the plan’s value is right.'), keep: z.array(z.uuid()).max(200).default([]).describe('Differences where our value is right.'), note: z.string().trim().max(500).nullish().describe('How it was checked, for example with the member.') }),
  run: async (ctx, i) => {
    if (!i.take.length && !i.keep.length) throw badRequest('Choose the plan’s value or ours for at least one detail.'); if (i.take.some((x) => i.keep.includes(x))) throw badRequest('Choose one value for each detail.');
    const rows = await query<{ id: string; member_id: string; part: string; ours: Record<string, string>; plan: Record<string, string>; file_id: string; row_id: string | null; row_index: number; file: string }>(`select c.id, c.member_id, c.part, c.ours, c.plan, c.file_id, c.row_id, c.row_index, f.number as file from exchange_value_change c join o_exchange_file f on f.id = c.file_id where c.agency_id = $1 and c.id = any($2::uuid[]) and c.state = 'open'`, [ctx.agency.id, [...i.take, ...i.keep]]);
    if (rows.length < i.take.length + i.keep.length) throw conflict('Someone already decided on one of these. Reload the list.');
    for (const memberId of new Set(rows.map((r) => r.member_id))) {
      const m = await getRecord(ctx, 'member', memberId); const mine = rows.filter((r) => r.member_id === memberId); const taken = mine.filter((r) => i.take.includes(r.id));
      for (const r of mine) if (r.part !== EARLIER && Object.entries(r.ours).some(([f, v]) => !same(m[f], v))) throw conflict(`${partLabel(r.part)} of ${String(m.first_name)} ${String(m.last_name)} was changed meanwhile. Reload the list and decide again.`);
      for (const r of taken) if (r.part === EARLIER) await linkEarlier(ctx, r);
      const values = taken.filter((r) => r.part !== EARLIER); if (values.length) await updateRecord(ctx, 'member', memberId, Object.assign({}, ...values.map((r) => r.plan)) as Record<string, unknown>, { reason: `Taken from ${[...new Set(values.map((r) => `plan file ${r.file}, row ${r.row_index + 1}`))].join('; ')}${i.note ? `. ${i.note}` : ''}` });
      for (const r of values) await rememberPlanValues(ctx.agency.id, memberId, { fileId: r.file_id, rowId: r.row_id, row: r.row_index }, r.plan);
      for (const r of mine) await query(`update exchange_value_change set state = $2, decided_by = $3, decided_by_name = $4, decided_at = $5, note = $6 where id = $1`, [r.id, taken.includes(r) ? 'taken' : 'kept', ctx.user.id, ctx.user.name, now(), i.note ?? null]);
      for (const file of new Set(mine.map((r) => r.file_id))) { const of = mine.filter((r) => r.file_id === file); await logEvent(ctx, file, 'values_decided', `Row ${of[0]!.row_index + 1}: ${of.map((r) => `${r.part === EARLIER ? 'Earlier case' : partLabel(r.part)} ${taken.includes(r) ? 'taken from the plan' : 'kept as ours'}`).join(', ')}.${i.note ? ` ${i.note}` : ''}`, { memberId }); }
      await closeWhenDone(ctx, memberId);
    }
    return { taken: i.take.length, kept: i.keep.length };
  },
});
