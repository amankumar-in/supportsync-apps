// The same thing twice, or two that contradict each other, noticed while it is saved, whichever way it is saved: a form, the assistant or the agency's API.
// What can never be right (a second program, payer or service code) is refused with the one on file. What can be right for a while (two coverages or two authorizations
// for the same days) is asked about: the person sees the other one, and the reason for going on stays in the audit trail.
// Precedent: the coverage and authorization overlap warnings of Epic, and Salesforce's duplicate rules (block or allow with an alert).
import { payerKind } from '../modules/eligibility/order.js';
import { query } from '../db/client.js';
import type { Ctx } from '../lib/context.js';
import { HttpError, needs } from '../lib/errors.js';
import { readableDay } from '../modules/workforce/logic.js';
import { audit } from './audit.js';
import { registerSaveCheck, visibleIds } from './engine.js';

interface Other { id: string; text: string }
// These checks run before the form's values are looked over: what is no date is left to that check, which names the field. Asked of the database it would end as a server error.
const day = (v: unknown): string | null => { const text = v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : ''; return /^\d{4}-\d{2}-\d{2}$/.test(text) && new Date(`${text}T00:00:00Z`).toJSON()?.startsWith(text) ? text : null; };
const span = (from: string | null, to: string | null) => (from && to ? `${readableDay(from)} to ${readableDay(to)}` : from ? `from ${readableDay(from)}` : to ? `until ${readableDay(to)}` : 'without dates');
/** Days in common, where an empty date is open. */
const meets = (from: string, to: string, a: string, b: string) => `coalesce(${from}, '-infinity'::date) <= coalesce(${b}::date, 'infinity'::date) and coalesce(${to}, 'infinity'::date) >= coalesce(${a}::date, '-infinity'::date)`;

/** Asks before it is saved. With a reason the save goes on, and the reason is kept with the record. */
export function askAbout(ctx: Ctx, object: string, found: Other[], kept = 'Saved beside another one for the same days'): { after?: (saved: { id: string }) => Promise<string | undefined> } | undefined {
  if (!found.length) return undefined;
  if (!ctx.goAhead) throw Object.assign(new HttpError(409, 'already_on_file', `${found.map((f) => f.text).join(' ')} Enter a reason for continuing.`), { details: { warnings: found.map((f) => ({ text: f.text, to: `/o/${object}/${f.id}` })) } });
  const reason = ctx.goAhead;
  return { after: async (saved) => { await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object, recordId: saved.id, summary: kept, reason, ip: ctx.ip, userAgent: ctx.userAgent }); return undefined; } };
}
/** What this person may not open is not told of. */
async function onlySeen<T extends { id: string }>(ctx: Ctx, object: string, rows: T[]): Promise<T[]> { if (!rows.length) return rows; const seen = await visibleIds(ctx, object, rows.map((r) => r.id)); return rows.filter((r) => seen.has(r.id)); }
async function before(ctx: Ctx, table: string, id: string | null): Promise<Record<string, unknown>> { return id ? (await query<Record<string, unknown>>(`select * from ${table} where agency_id = $1 and id = $2`, [ctx.agency.id, id]))[0] ?? {} : {}; }
const changed = (input: Record<string, unknown>, was: Record<string, unknown>, keys: string[], id: string | null) => !id || keys.some((k) => k in input && String(day(input[k]) ?? input[k] ?? '') !== String(day(was[k]) ?? was[k] ?? ''));

export function installOnFile(): void {
  registerSaveCheck('coverage', async (ctx, input, id) => {
    const was = await before(ctx, 'o_coverage', id); const c = { ...was, ...input }; const from = day(c.effective_date); const to = day(c.end_date);
    if (!c.member_id || (c.status ?? 'active') !== 'active' || !changed(input, was, ['payer_id', 'rank', 'effective_date', 'end_date', 'status'], id)) return undefined;
    const [mine] = await query<{ type: string | null }>(`select type from o_payer where agency_id = $1 and id = $2`, [ctx.agency.id, c.payer_id ?? null]);
    const found = await query<{ id: string; payer_id: string; payer: string; type: string | null; rank: string | null; from: string | null; to: string | null }>(
      `select c.id, c.payer_id, p.type, coalesce(p.short_name, p.name) as payer, c.rank::text as rank, c.effective_date::text as from, c.end_date::text as to from o_coverage c left join o_payer p on p.id = c.payer_id
        where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null and coalesce(c.status, 'active') = 'active' and ($3::uuid is null or c.id <> $3) and ${meets('c.effective_date', 'c.end_date', '$4', '$5')}`, [ctx.agency.id, c.member_id, id, from, to]);
    // The same kind in the same place of the order is refused by the record itself (objects/care.ts): nothing is asked first.
    if (found.some((o) => Number(o.rank ?? 1) === Number(c.rank ?? 1) && payerKind(o.type ?? '') === payerKind(mine?.type ?? ''))) return undefined;
    const others = await onlySeen(ctx, 'coverage', found);
    return askAbout(ctx, 'coverage', others.flatMap((o) => (o.payer_id === c.payer_id ? [{ id: o.id, text: `This member already has coverage with ${o.payer} for these days (${span(o.from, o.to)}).` }]
      : c.rank && Number(o.rank) === Number(c.rank) ? [{ id: o.id, text: `${o.payer} is already the ${Number(c.rank) === 1 ? 'primary' : Number(c.rank) === 2 ? 'secondary' : 'same'} coverage for these days (${span(o.from, o.to)}).` }] : [])));
  });
  registerSaveCheck('authorization', async (ctx, input, id) => {
    const was = await before(ctx, 'o_authorization', id); const a = { ...was, ...input }; const from = day(a.start_date); const to = day(a.end_date);
    if (!a.member_id || !['approved', 'partial'].includes(String(a.status)) || !changed(input, was, ['payer_id', 'service_code', 'start_date', 'end_date', 'status', 'type'], id)) return undefined;
    // An approval of outreach stands beside the one for the service.
    const others = await onlySeen(ctx, 'authorization', await query<{ id: string; number: string; from: string | null; to: string | null }>(
      `select id, number, start_date::text as from, end_date::text as to from o_authorization where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('approved', 'partial') and withdrawn_on is null and ($3::uuid is null or id <> $3)
        and payer_id is not distinct from $4::uuid and coalesce(service_code, '') = coalesce($5, '') and (coalesce(type, 'initial') = 'outreach') = $6 and ${meets('start_date', 'end_date', '$7', '$8')}`, [ctx.agency.id, a.member_id, id, a.payer_id ?? null, a.service_code ?? null, a.type === 'outreach', from, to]));
    return askAbout(ctx, 'authorization', others.map((o) => ({ id: o.id, text: `${o.number} is already approved for this service on these days (${span(o.from, o.to)}).` })));
  });
  registerSaveCheck('diagnosis', async (ctx, input, id) => {
    const was = await before(ctx, 'o_diagnosis', id); const d = { ...was, ...input };
    if (!d.member_id || !d.code || (d.status ?? 'active') !== 'active' || !changed(input, was, ['code', 'status'], id)) return undefined;
    const others = await onlySeen(ctx, 'diagnosis', await query<{ id: string }>(`select id from o_diagnosis where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(status, 'active') = 'active' and upper(code) = upper($3) and ($4::uuid is null or id <> $4)`, [ctx.agency.id, d.member_id, d.code, id]));
    return askAbout(ctx, 'diagnosis', others.slice(0, 1).map((o) => ({ id: o.id, text: `${String(d.code).toUpperCase()} is already on this member’s list.` })));
  });
  // Two of these would split everything that hangs on them: cases, coverage, contracts, rates and claims.
  const once = (object: 'program' | 'payer' | 'site', word: string) => registerSaveCheck(object, async (ctx, input, id) => {
    const was = await before(ctx, `o_${object}`, id); const name = String(input.name ?? '').trim(); if (!name || !changed(input, was, ['name'], id)) return undefined;
    const [other] = await query<{ id: string; name: string }>(`select id, name from o_${object} where agency_id = $1 and deleted_at is null and lower(btrim(name)) = lower($2) and ($3::uuid is null or id <> $3) limit 1`, [ctx.agency.id, name, id]);
    if (other) throw needs(`${other.name} is already on file as a ${word}.`, { to: `/o/${object}/${other.id}`, label: `Open ${word}` }); return undefined;
  });
  once('program', 'program'); once('payer', 'payer'); once('site', 'site');
  // A person or an organization twice: the form warns, and whatever else saves one (the assistant, the API) is asked here.
  registerSaveCheck('member', async (ctx, input, id) => {
    const was = await before(ctx, 'o_member', id); const m = { ...was, ...input }; const born = day(m.date_of_birth); const first = String(m.first_name ?? '').trim(); const last = String(m.last_name ?? '').trim();
    if (!first || !last || !born || !changed(input, was, ['first_name', 'last_name', 'date_of_birth'], id)) return undefined;
    const others = await query<{ id: string; number: string }>(`select id, number from o_member where agency_id = $1 and deleted_at is null and lower(btrim(first_name)) = lower($2) and lower(btrim(last_name)) = lower($3) and date_of_birth = $4::date and ($5::uuid is null or id <> $5) limit 3`, [ctx.agency.id, first, last, born, id]);
    const seen = await visibleIds(ctx, 'member', others.map((o) => o.id));
    return askAbout(ctx, 'member', others.map((o) => ({ id: o.id, text: `${first} ${last}, born ${readableDay(born)}, is already on file${seen.has(o.id) ? ` as ${o.number}` : ''}.` })), 'Saved beside a member with the same name and date of birth');
  });
  registerSaveCheck('organization', async (ctx, input, id) => {
    const was = await before(ctx, 'o_organization', id); const o = { ...was, ...input }; const name = String(o.name ?? '').trim();
    if (!name || !changed(input, was, ['name'], id)) return undefined;
    // The parent and the branches of an organization often carry its name.
    const others = await onlySeen(ctx, 'organization', await query<{ id: string; name: string }>(`select id, name from o_organization where agency_id = $1 and deleted_at is null and lower(btrim(name)) = lower($2) and ($3::uuid is null or id <> $3)
      and ($4::uuid is null or (id <> $4 and parent_id is distinct from $4)) and ($3::uuid is null or parent_id is distinct from $3) limit 3`, [ctx.agency.id, name, id, o.parent_id ?? null]));
    return askAbout(ctx, 'organization', others.map((x) => ({ id: x.id, text: `${x.name} is already on file.` })), 'Saved beside an organization with the same name');
  });
  registerSaveCheck('service_code', async (ctx, input, id) => {
    const keys = ['code', 'revenue_code', 'modifier_1', 'modifier_2', 'program_type', 'staff_classification', 'telehealth', 'outreach', 'variation_payer_id', 'effective_from', 'effective_to', 'status'];
    const was = await before(ctx, 'o_service_code', id); const c = { ...was, ...input }; if (!c.code || (c.status ?? 'active') !== 'active' || !changed(input, was, keys, id)) return undefined;
    const [other] = await query<{ id: string }>(`select id from o_service_code where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' and ($2::uuid is null or id <> $2) and upper(btrim(code)) = upper(btrim($3)) and coalesce(revenue_code, '') = coalesce($4, '')
      and coalesce(modifier_1, '') = coalesce($5, '') and coalesce(modifier_2, '') = coalesce($6, '') and coalesce(program_type, '') = coalesce($7, '') and coalesce(staff_classification, '') = coalesce($8, '') and coalesce(telehealth::text, '') = coalesce($9, '') and coalesce(outreach, false) = coalesce($10::boolean, false)
      and variation_payer_id is not distinct from $11::uuid and ${meets('effective_from', 'effective_to', '$12', '$13')} limit 1`,
      [ctx.agency.id, id, c.code, c.revenue_code ?? null, c.modifier_1 ?? null, c.modifier_2 ?? null, c.program_type ?? null, c.staff_classification ?? null, c.telehealth === undefined || c.telehealth === null ? null : String(c.telehealth), c.outreach ?? null, c.variation_payer_id ?? null, day(c.effective_from), day(c.effective_to)]);
    if (other) throw needs(`${[c.code, c.modifier_1, c.modifier_2].filter(Boolean).join(' ')} is already on file for these days. Set the end date of that one, or change it.`, { to: `/o/service_code/${other.id}`, label: 'Open service code' }); return undefined;
  });
}
