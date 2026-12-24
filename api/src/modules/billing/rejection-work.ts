// Rejected claims, worked by reason: every claim the same payer turned back for the same reasons stands in one group, with one place to put it right.
// Follows the rejection worklists of the leading clearinghouses. A claim keeps its number and every submission; what is corrected here is a draft that a person approves.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { HttpError } from '../../lib/errors.js';
import { defineAction, fieldError, mine } from './access.js';
import { assertCan } from '../../lib/context.js';
import { correctLine, loadClaimLines, returnToDraft } from './claims.js';
import type { FixPlace } from './claim-record.js';
import type { RejectionPlace, RejectionReason } from './rejection-words.js';
import { get, n, ofCategory, round2, type Row } from './store.js';

/** The fields of a charge that can hold the same value on many claims. What belongs to one member (an ID, a birth date) is never entered for several. */
export const ALIKE = { place_of_service: 'Place of service', service_code: 'Service code', modifier_1: 'First modifier', diagnosis_1: 'First diagnosis', revenue_code: 'Revenue code' } as const;
type Alike = keyof typeof ALIKE;
/** Records that many claims share: put right once, on the record. */
const SHARED = ['billing_provider', 'payer'];
const isAlike = (field: string): field is Alike => Object.hasOwn(ALIKE, field);

export interface RejectedClaim {
  id: string; number: string; member_id: string; member: string; amount: number; first_sent_at: string | null; sent_at: string | null; sent_by: string | null; batch_id: string | null; filing_deadline: string | null;
  item: { id: string; number: string; assignee: string | null } | null; fixes: FixPlace[];
}
export interface RejectionGroup {
  key: string; payer_id: string; payer: string; reasons: Array<{ text: string; detail: string }>; /** One record to put right for all of them. */ record: FixPlace | null; /** One value to enter on all of them. */ field: { key: Alike; label: string } | null;
  claims: RejectedClaim[]; amount: number; deadline: string | null;
}

const general = (text: string) => text.replace(/^Service line \d+: /, '');
/** The field of a charge that a reason speaks of; the place of service of a claim is that of its charges, and so is its diagnosis. */
const alikeField = (p: RejectionPlace | null): Alike | null => (!p ? null : p.object === 'service_line' && isAlike(p.field) ? p.field : p.object === 'claim' && p.field === 'place_of_service' ? 'place_of_service' : p.object === 'claim' && p.field === 'diagnosis_codes' ? 'diagnosis_1' : null);

/** Rejections kept before the reasons were read field by field hold only the file's own words: those go to the details. */
const unread = (errors: string): RejectionReason => (/\bsegments?\b/i.test(errors) ? { text: 'The payer could not read a part of the claim.', place: null, detail: errors } : { text: errors || 'The payer gave no reason.', place: null, detail: '' });

interface Found extends Row { rejection: RejectionReason[] | null; errors: string | null; line_ids: string[] | null }
/** A claim stands in one group only, that of all its reasons together, so no claim and no amount is counted twice. */
export function groupRejections(found: Found[]): RejectionGroup[] {
  const groups = new Map<string, RejectionGroup & { places: Array<RejectionPlace | null> }>();
  for (const c of found) {
    const reasons = c.rejection?.length ? c.rejection : [unread(String(c.errors ?? '').trim())];
    const words = [...new Set(reasons.map((r) => general(r.text)))].sort(); const key = `${c.payer_id}|${words.join('|').toLowerCase()}`;
    const owner: Record<string, unknown> = { billing_provider: c.billing_provider_id, coverage: c.coverage_id, member: c.member_id, payer: c.payer_id, claim: c.id, original_claim: c.original_claim_id };
    const fixes = reasons.flatMap((r): FixPlace[] => {
      const p = r.place; if (!p) return []; const id = p.object === 'service_line' ? c.line_ids?.[(p.line ?? 1) - 1] : owner[p.object];
      return id ? [{ object: p.object === 'original_claim' ? 'claim' : p.object, id: String(id), field: p.field, ...(p.line ? { line: p.line } : {}) }] : [];
    });
    const g = groups.get(key) ?? { key, payer_id: String(c.payer_id), payer: String(c.payer ?? ''), reasons: words.map((text) => ({ text, detail: reasons.find((r) => general(r.text) === text)!.detail })), record: null, field: null, claims: [], amount: 0, deadline: null, places: reasons.map((r) => r.place) };
    g.claims.push({
      id: String(c.id), number: String(c.number), member_id: String(c.member_id), member: String(c.member ?? ''), amount: n(c.total_charge), first_sent_at: c.first_sent_at as string | null, sent_at: c.sent_at as string | null, sent_by: c.sent_by_name as string | null,
      batch_id: c.batch as string | null, filing_deadline: c.filing_deadline as string | null, item: c.item_id ? { id: String(c.item_id), number: String(c.item_number), assignee: c.assignee as string | null } : null, fixes,
    });
    g.amount = round2(g.amount + n(c.total_charge)); if (c.filing_deadline && (!g.deadline || String(c.filing_deadline) < g.deadline)) g.deadline = String(c.filing_deadline);
    groups.set(key, g);
  }
  return [...groups.values()].map(({ places, ...g }) => {
    // One step for all only when there is one thing to put right and it is the same thing on every claim.
    const fields = new Set(places.map((p) => alikeField(p))); const one = fields.size === 1 ? [...fields][0]! : null;
    const first = g.claims[0]!.fixes[0]; const same = first && SHARED.includes(first.object) && g.claims.every((c) => c.fixes.length > 0 && c.fixes.every((f) => f.object === first.object && f.id === first.id));
    return { ...g, record: same ? first : null, field: one ? { key: one, label: ALIKE[one] } : null };
  }).sort((a, b) => b.claims.length - a.claims.length || b.amount - a.amount);
}

defineAction({
  name: 'list_rejections', title: 'List rejected claims by reason', effect: 'read', permission: ['claim.view'],
  description: 'Claims a payer turned back before processing, grouped by payer and reason, with when each was first and last sent, who sent it, its filing deadline and where the fault is put right.',
  input: z.object({ payer_id: z.uuid().nullish().describe('Only this payer.'), payer_category: z.string().max(60).nullish().describe('Only payers of this category (payer_category).'), q: z.string().trim().max(100).nullish().describe('Part of a claim number or member name.') }),
  run: async (ctx, i) => {
    const params: unknown[] = [ctx.agency.id]; const add = (v: unknown) => `$${params.push(v)}`; const where = [mine(ctx, 'claim', 'c.id', params)];
    if (i.payer_id) where.push(`c.payer_id = ${add(i.payer_id)}::uuid`);
    if (i.payer_category) where.push(ofCategory('c.payer_id', add(i.payer_category)));
    if (i.q) { const p = add(`%${i.q.replace(/[\\%_]/g, '\\$&')}%`); where.push(`(c.number ilike ${p} or concat_ws(' ', m.first_name, m.last_name) ilike ${p} or concat_ws(', ', m.last_name, m.first_name) ilike ${p})`); }
    const found = await query<Found>(
      `select c.id, c.number, c.member_id, concat_ws(', ', m.last_name, m.first_name) as member, c.payer_id, p.name as payer, c.billing_provider_id, c.coverage_id, c.original_claim_id, c.total_charge, to_char(c.filing_deadline, 'YYYY-MM-DD') as filing_deadline,
              s.rejection, s.errors, s.batch_id as batch, s.sent_at, u.name as sent_by_name, (select min(f.sent_at) from o_claim_submission f where f.claim_id = c.id and f.deleted_at is null) as first_sent_at,
              (select array_agg(l.id::text order by l.service_date, l.number) from o_service_line l where l.claim_id = c.id and l.deleted_at is null) as line_ids, w.id as item_id, w.number as item_number, a.name as assignee
         from o_claim c join o_member m on m.id = c.member_id left join o_payer p on p.id = c.payer_id
         left join lateral (select * from o_claim_submission x where x.claim_id = c.id and x.deleted_at is null and x.status = 'rejected' order by x.sent_at desc nulls last, x.created_at desc limit 1) s on true
         left join "user" u on u.id = s.sent_by
         left join lateral (select * from o_work_item y where y.claim_id = c.id and y.deleted_at is null and y.type = 'rejection' and y.status not in ('resolved', 'written_off') order by y.created_at desc limit 1) w on true
         left join "user" a on a.id = w.assignee_id
        where c.agency_id = $1 and c.deleted_at is null and c.status = 'rejected' and ${where.join(' and ')} order by c.filing_deadline nulls last, c.number limit 2000`, params);
    const groups = groupRejections(found);
    return { groups, claims: found.length, amount: round2(groups.reduce((s, g) => s + g.amount, 0)) };
  },
});

export interface CorrectedClaim { id: string; number: string; ok: boolean; errors: number; warnings: number; message: string }
defineAction({
  name: 'correct_rejected_claims', title: 'Correct rejected claims', effect: 'final', permission: ['billing.correct'],
  description: 'Returns rejected claims to draft for one reason, enters the same value on their charges when one is given, and checks them again. Each claim keeps its number and its earlier submissions. Nothing is sent: a person approves the drafts.',
  input: z.object({
    claim_ids: z.array(z.uuid()).min(1, 'Choose at least one claim.').max(200).describe('Rejected claims that need the same correction.'), reason: z.string().trim().min(3, 'Reason is required.').max(500).describe('What was wrong.'),
    field: z.enum(Object.keys(ALIKE) as [Alike, ...Alike[]]).nullish().describe('The field of the charges to correct, when it is the same on all.'), value: z.string().trim().max(10).nullish().describe('The right value for that field.'),
  }),
  run: async (ctx, i) => {
    if (i.field) {
      assertCan(ctx, 'service_line.edit'); if (!i.value) throw fieldError('value', `${ALIKE[i.field]} is required.`);
      const form: Record<Alike, RegExp> = { place_of_service: /^\d{2}$/, service_code: /^[A-Z0-9]\d{3}[A-Z0-9]$/i, modifier_1: /^[A-Z0-9]{2}$/i, diagnosis_1: /^[A-Z]\d[A-Z0-9]\.?[A-Z0-9]{0,4}$/i, revenue_code: /^\d{3,4}$/ };
      if (!form[i.field].test(i.value)) throw fieldError('value', `This is not a valid ${ALIKE[i.field].replace(/^First /, '').toLowerCase()}.`);
    }
    const value = i.field === 'diagnosis_1' ? i.value!.toUpperCase().replace('.', '') : i.value?.toUpperCase() ?? null; const results: CorrectedClaim[] = [];
    for (const id of new Set(i.claim_ids)) {
      const claim = await get(ctx, 'claim', id); const number = String(claim.number); let draft = false;
      try {
        if (claim.status !== 'rejected') throw new HttpError(400, 'bad_request', 'This claim is no longer rejected.');
        const [last] = i.field ? await query<{ rejection: RejectionReason[] | null }>(`select rejection from o_claim_submission where agency_id = $1 and claim_id = $2 and deleted_at is null and status = 'rejected' order by sent_at desc nulls last, created_at desc limit 1`, [ctx.agency.id, id]) : [];
        await returnToDraft(ctx, id, i.reason); draft = true;
        if (i.field) {
          // The lines the payer named; when it spoke of the claim as a whole, every charge.
          const named = new Set((last?.rejection ?? []).filter((r) => alikeField(r.place) === i.field && r.place?.line).map((r) => r.place!.line!)); const lines = await loadClaimLines(ctx, claim);
          for (const l of named.size ? lines.filter((_, at) => named.has(at + 1)) : lines) if (String(l[i.field] ?? '') !== value) await correctLine(ctx, String(l.id), { [i.field]: value }, i.reason);
        }
        const found = ((await get(ctx, 'claim', id)).scrub_results ?? {}) as { errors?: Array<{ message: string }>; warnings?: unknown[] }; const errors = found.errors ?? [];
        results.push({ id, number, ok: errors.length === 0, errors: errors.length, warnings: found.warnings?.length ?? 0, message: errors[0]?.message ?? 'Passed the checks' });
      } catch (e) { if (!(e instanceof HttpError)) throw e; results.push({ id, number, ok: false, errors: 1, warnings: 0, message: draft ? `Returned to draft without corrections: ${e.message}` : e.message }); }
    }
    return { results };
  },
});
