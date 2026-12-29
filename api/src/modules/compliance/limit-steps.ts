// A request to limit sharing, worked like every records request: whom it is about, the answer with its letter, and the day it ends. What an agreed limit then stops is in limits.ts.
// Precedent: the request for restrictions in Epic's release of information, and “Ask us to limit what we use or share” in the model privacy notice of HHS.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { longDay } from '../../lib/words.js';
import { area, bool, date, multi, pick, ref, text } from '../../objects/helpers.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getRecord, listRecords } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { sysUpdate } from '../clinical/common.js';
import { giveTask, type Ask, type Step, type StepLine } from './flow.js';
import { complaintText, letterAsks, rightsContact, sendLetter } from './letters.js';
import { limitsOf, setAside, type LimitWho } from './limits.js';
import { finish, O, open, who, works } from './request-base.js';
import { officerFor } from './settings.js';

const limit = (r: RecordRow) => r.kind === 'limit';
/** Paid in full and only the health plan is not to be told: the one request an agency cannot simply decline, 45 CFR 164.522(a)(1)(vi). */
const must = (r: RecordRow) => r.limit_who === 'health_plan' && r.limit_paid === true;
const TARGET: Record<LimitWho, string> = { organization: 'limit_organization_id', contact: 'limit_contact_id', person: 'limit_name', health_plan: 'limit_payer_id' };
const known = (r: Record<string, unknown>) => Boolean(r.limit_who && r[TARGET[r.limit_who as LimitWho]]);
/** The recipient by name, for the letter and the lines of the request. */
export async function limitedName(ctx: Ctx, r: Record<string, unknown>): Promise<string> {
  if (r.limit_who === 'person') return String(r.limit_name ?? '');
  const [table, id] = r.limit_who === 'organization' ? ['o_organization', r.limit_organization_id] : r.limit_who === 'health_plan' ? ['o_payer', r.limit_payer_id] : ['o_member_contact', r.limit_contact_id];
  const [row] = await query<{ name: string }>(`select ${table === 'o_member_contact' ? `concat_ws(' ', first_name, last_name)` : 'name'} as name from ${table} where agency_id = $1 and id = $2`, [ctx.agency.id, id]); return row?.name ?? '';
}
/** The member's own words, over each step: whoever decides does not look for them. */
const said = (r: RecordRow, more?: string | null) => [r.request_note && `The member said: “${String(r.request_note).trim()}”`, more].filter(Boolean).join(' ') || null;
const short = (words: unknown): string | null => { const s = String(words ?? '').replace(/\s+/g, ' ').trim(); return !s ? null : s.length <= 90 ? s : `${s.slice(0, 90).replace(/\s+\S*$/, '')}…`; };
const only = (value: LimitWho) => ({ visibleWhen: { field: 'limit_who', in: [value] } });

async function letters(ctx: Ctx, r: RecordRow): Promise<Record<string, string>> {
  const name = await limitedName(ctx, r); const contact = await rightsContact(ctx); const plan = r.limit_who === 'health_plan';
  const start = `Dear ${await who(ctx, r)},\n\nYou asked us on ${longDay(r.received_on)} not to share your information with ${name} (${String(r.number)}).`;
  const days = r.limit_care_from || r.limit_care_to ? ` about the care ${[r.limit_care_from && `from ${longDay(r.limit_care_from)}`, r.limit_care_to && `to ${longDay(r.limit_care_to)}`].filter(Boolean).join(' ')}` : '';
  const end = `## Questions and complaints\n${complaintText(contact, ctx.agency.name)}`;
  return {
    agreed: `${start}\n\n## Our answer\nWe agree. From today we will not share ${plan ? `information${days}` : (r.limit_kinds as string[] | null)?.length ? 'the information you named' : 'your information'} with ${name}.\n\n## When we may still share\n- In an emergency, when someone who treats you needs it. We will ask them not to share it further.\n- When a law requires it.\n\n## If you change your mind\nTell us at any time: ${contact}, ${ctx.agency.name}.\n\n${end}`,
    declined: `${start}\n\n## Our answer\nWe cannot agree to this. [The reason, in plain words.]\n\nWe share your information only as our privacy notice and the law allow.\n\n${end}`,
    law: `${start}\n\n## Our answer\nWe cannot agree to this, because a law requires us to share it. [Which law, in plain words.]\n\n${end}`,
  };
}

export const limitSteps: Step[] = [
  {
    key: 'limit_who', label: 'Enter limit details', ok: 'Save', primary: (r) => !known(r), intro: (r) => said(r), open: (r, ctx) => limit(r) && open(r) && works(r, ctx),
    asks: (r) => [
      { ...pick('limit_who', 'Do not share with', 'limit_who', { required: true }), initial: r.limit_who }, { ...ref('limit_organization_id', 'Organization', 'organization', { required: true, ...only('organization') }), initial: r.limit_organization_id },
      { ...ref('limit_contact_id', 'Family or helper', 'member_contact', { required: true, ...only('contact') }), initial: r.limit_contact_id }, { ...text('limit_name', 'Name', { required: true, ...only('person') }), initial: r.limit_name }, { ...ref('limit_payer_id', 'Health plan', 'payer', { required: true, ...only('health_plan') }), initial: r.limit_payer_id },
      { ...multi('limit_kinds', 'What not to share', 'disclosure_category', { help: 'Leave empty for everything.', visibleWhen: { field: 'limit_who', in: ['organization', 'contact', 'person'] } }), initial: r.limit_kinds },
      { ...bool('limit_paid', 'The member paid for this care in full', { help: 'Then we must agree, unless a law requires us to tell the plan.', ...only('health_plan') }), initial: r.limit_paid },
      { ...date('limit_care_from', 'Care from', { help: 'Leave the dates empty for all care.', ...only('health_plan') }), initial: r.limit_care_from }, { ...date('limit_care_to', 'Care to', only('health_plan')), initial: r.limit_care_to },
    ],
    run: async (ctx, r, v) => {
      if (v.limit_care_from && v.limit_care_to && String(v.limit_care_to) < String(v.limit_care_from)) throw badRequest('Care to cannot be before Care from.');
      if (v.limit_contact_id && !(await query(`select 1 from o_member_contact where agency_id = $1 and id = $2 and member_id = $3 and deleted_at is null`, [ctx.agency.id, v.limit_contact_id, r.member_id])).length) throw badRequest('This person is not among the member’s family and helpers.');
      return { patch: v, note: await limitedName(ctx, v) };
    },
  },
  {
    key: 'limit_answer', label: 'Answer request', ok: 'Save', primary: true, open: (r, ctx) => limit(r) && open(r) && works(r, ctx) && known(r),
    intro: (r) => said(r, must(r) ? 'The member paid for this care in full, so we must agree unless a law requires us to tell the plan (45 CFR 164.522(a)(1)(vi)).' : null),
    asks: async (r, ctx) => {
      const drafts = await letters(ctx, r);
      return [
        { ...text('answer', 'Answer', { required: true }), options: [{ value: 'agreed', label: 'Agree' }, must(r) ? { value: 'law', label: 'Decline: a law requires it' } : { value: 'declined', label: 'Decline' }] },
        // Only an answer that says no needs its reason kept.
        { ...area('limit_reason', 'Reason, for the file', { required: true, visibleWhen: { field: 'answer', in: ['declined', 'law'] } }), rows: 2 },
        ...(await letterAsks(ctx, r, 'Letter', '')).map((a): Ask => (a.key === 'letter' ? { ...a, drafts: { by: 'answer', text: drafts } } : a)),
      ];
    },
    run: async (ctx, r, v) => {
      const agreed = v.answer === 'agreed'; const name = await limitedName(ctx, r); if (!name) throw badRequest('The person or organization is no longer on file. Say who it is again.');
      if (!agreed && !v.limit_reason) throw badRequest('Reason is required when the request is declined.');
      const sent = await sendLetter(ctx, O, r, 'Your request to limit sharing', v);
      return { patch: { ...(await finish(ctx, r, String(v.letter_on), agreed ? {} : { status: 'denied' })), limit_decision: agreed ? 'agreed' : 'declined', limit_reason: v.limit_reason, limit_since: agreed ? agencyToday(ctx) : null, letters: sent.letters }, note: agreed ? `Not shared with ${name} from today` : 'Declined' };
    },
  },
  {
    // The member ends it in writing or by saying so, which is written down here, 45 CFR 164.522(a)(2)(i) and (ii). An end by the agency's own notice leaves everything known before that day under the limit, so it is not offered.
    key: 'limit_end', label: 'End limit', open: (r, ctx) => limit(r) && r.limit_decision === 'agreed' && !r.limit_ended_on && works(r, ctx), warning: 'Sharing is allowed again from today.',
    asks: () => [pick('limit_end_how', 'How the member asked', 'limit_end', { required: true }), { ...area('limit_end_note', 'What the member said', { required: true }), rows: 3 }],
    run: async (ctx, _r, v) => ({ patch: { ...v, limit_ended_on: agencyToday(ctx), limit_lifted_until: null }, note: String(v.limit_end_note) }),
  },
];

/** What staff see on the member's documents: the limits in force, and the requests that wait for an answer. */
export async function limitPanel(ctx: Ctx, memberId: string) {
  // The kinds are named to everybody who shares, as those of a release are: whoever does not know them cannot keep to them.
  const inForce = (await limitsOf(ctx.agency.id, memberId)).map((l) => ({ id: l.id, number: l.number, state: 'agreed' as const, who: l.who as LimitWho | null, name: l.names[0] ?? null, since: l.since, kinds: l.kinds, care_from: l.care_from, care_to: l.care_to, aside_until: setAside(l) ? l.lifted_until : null, open: false, asked: null as string | null }));
  const waiting = await query<RecordRow & { number: string; received_on: string }>(`select *, received_on::text as received_on, limit_care_from::text as limit_care_from, limit_care_to::text as limit_care_to from o_records_request r where agency_id = $1 and member_id = $2 and kind = 'limit' and deleted_at is null and status not in ('completed', 'denied', 'withdrawn') order by r.received_on, r.created_at`, [ctx.agency.id, memberId]);
  const out: Array<{ id: string; number: string; state: 'agreed' | 'waiting'; who: LimitWho | null; name: string | null; since: string; kinds: string[]; care_from: string | null; care_to: string | null; aside_until: Date | null; open: boolean; asked: string | null }> = [...inForce];
  for (const r of waiting) { const kinds = (r.limit_kinds as string[] | null) ?? []; out.push({ id: r.id, number: r.number, state: 'waiting', who: (r.limit_who as LimitWho | null) ?? null, name: known(r) ? await limitedName(ctx, r) : null, since: r.received_on, kinds, care_from: r.limit_care_from as string | null, care_to: r.limit_care_to as string | null, aside_until: null, open: false, asked: null }); }
  // The request itself belongs to whoever took it and to the people who answer it, and so do the member's own words. The others are told only that it was asked.
  if (out.length && ctx.can('records_request.view')) { const mine = new Set((await listRecords(ctx, O, { filters: [{ field: 'id', op: 'in', value: out.map((l) => l.id) }], page: 1, pageSize: 200 })).records.map((r) => r.id)); for (const l of out) { l.open = mine.has(l.id); if (l.open && l.state === 'waiting' && !l.name) l.asked = short(waiting.find((r) => r.id === l.id)?.request_note); } }
  return { list: out };
}

const ASIDE_HOURS = 24;
defineAction({
  name: 'set_limit_aside', title: 'Set a sharing limit aside for an emergency', effect: 'final', duty: true, permission: ['disclosure.create'],
  description: 'For emergency treatment only: sets one limit on sharing with a provider aside for 24 hours, with the reason. The privacy officer gets a task to look at it.',
  input: z.object({ limit_id: z.uuid('Limit is required.').describe('The request to limit sharing that was agreed.'), reason: z.string().trim().min(5, 'What the emergency is and who treats the member is required.').max(500).describe('What the emergency is and who treats the member.') }),
  run: async (ctx, i) => {
    const r = await getRecord(ctx, O, i.limit_id, { system: true }); await getRecord(ctx, 'member', String(r.member_id));
    if (r.kind !== 'limit' || r.limit_decision !== 'agreed' || r.limit_ended_on) throw notFound('Limit');
    if (!['organization', 'person'].includes(String(r.limit_who))) throw fieldError('limit_id', 'Only a limit about someone who treats the member can be set aside for an emergency.');
    const until = new Date(now().getTime() + ASIDE_HOURS * 3_600_000); const line: StepLine = { at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, step: 'aside', label: 'Set aside for an emergency', note: i.reason };
    await sysUpdate(ctx, O, r.id, { limit_lifted_until: until.toISOString(), limit_lifted_reason: i.reason, steps: [...((r.steps as StepLine[] | null) ?? []), line] }, `Set aside for an emergency: ${i.reason}`);
    await giveTask(ctx, O, r, 'aside', 'Check the emergency use of limit', (await officerFor(ctx.agency.id)) ?? (r.assigned_to as string | null), agencyToday(ctx), 'high');
    return { id: r.id, until: until.toISOString() };
  },
});
