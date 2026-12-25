// A request to correct the record, 45 CFR 164.526 (read on 2026-12-23 at ecfr.gov): the records concerned, the decision with its letter, the member's
// statement when they disagree, our answer to it, and what goes along whenever a disputed record is shared again.
// Precedent: "Request a change to your record" in MyChart, worked in Epic's amendment queue.
import { query } from '../../db/client.js';
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { count, longDay } from '../../lib/words.js';
import { area, bool, date, multi, text } from '../../objects/helpers.js';
import type { RecordRow } from '../../platform/types.js';
import { createDocumentFromBuffer } from '../documents/files.js';
import { endTask, giveTask, type Ask, type Step } from './flow.js';
import { complaintText, letterAsks, rightsContact, sendLetter } from './letters.js';
import { AMENDMENT_GROUNDS, amendmentPdf, amendmentText, concerned } from './amendment-text.js';
import { listCandidates } from './packet.js';
import { finish, O, open, who, works } from './request-base.js';

interface Told { name: string; on: string; how: string | null; by_name: string; at: string }
const amendment = (r: RecordRow) => r.kind === 'amendment';

async function letters(ctx: Ctx, r: RecordRow): Promise<Record<string, string>> {
  const name = await who(ctx, r); const contact = await rightsContact(ctx); const list = concerned(r).map((c) => `- ${c.label}`).join('\n');
  const start = `Dear ${name},\n\nYou asked us on ${longDay(r.received_on)} to correct your records (${String(r.number)}).\n\n## The records\n${list}`;
  const how = r.portal_account_id ? 'on the member website, or in a letter to us' : 'in a letter to us';
  return {
    accepted: `${start}\n\n## Our decision\nWe agree. We added the correction to these records.\n\n[What we corrected.]\n\n## Who else should know\nTell us who has this information and needs the correction. If you agree, we will send it to them. We will also tell those who we know have the wrong information and may rely on it.\n\nCall or write to ${contact}, ${ctx.agency.name}.`,
    ...Object.fromEntries(Object.entries(AMENDMENT_GROUNDS).map(([key, ground]) => [`denied:${key}`,
      `${start}\n\n## Our decision\nWe cannot make this correction. ${ground}\n\n[What we found, in plain words.]\n\n## If you disagree\nYou can write a statement that says why you disagree. Send it ${how}: ${contact}, ${ctx.agency.name}. We keep it with these records and send it along whenever we share them.\n\nIf you do not send a statement, you can ask us to send your request and this letter along whenever we share these records.\n\n## Questions and complaints\n${complaintText(contact, ctx.agency.name)}`])),
  };
}
/** Files the correction with the member and links it to each record it is about. An earlier copy is replaced, so the chart holds the whole matter once. */
async function fileAmendment(ctx: Ctx, r: RecordRow): Promise<string | null> {
  const body = amendmentText(r); if (!body) return null;
  const doc = await createDocumentFromBuffer(ctx, await amendmentPdf(ctx, { number: String(r.number), text: body }), { name: `Correction ${String(r.number)}.pdf`, mime: 'application/pdf', kind: 'generated', source: 'records_request', documentDate: agencyToday(ctx), memberId: String(r.member_id), text: body, locked: true, sensitive: concerned(r).some((c) => c.sensitive), lockReason: `Records request ${String(r.number)}`, links: concerned(r).map((c) => ({ object: c.object, recordId: c.record_id })) });
  if (r.amend_document_id) await query(`update o_document set deleted_at = $3 where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, r.amend_document_id, now()]);
  return doc.id;
}
/** Who received information about this member before, from the disclosure log: the people who may rely on what was wrong. */
async function recipients(ctx: Ctx, r: RecordRow): Promise<Array<{ value: string; label: string }>> {
  const rows = await query<{ name: string; last: Date }>(`select recipient_name as name, max(disclosed_at) as last from o_disclosure where agency_id = $1 and member_id = $2 and deleted_at is null and purpose <> 'member_request' and recipient_name is not null group by recipient_name order by max(disclosed_at) desc limit 60`, [ctx.agency.id, r.member_id]);
  return rows.map((x) => ({ value: x.name, label: `${x.name}, last sent ${longDay(dayIn(ctx.agency.timezone, x.last))}` }));
}
/** The member's statement of disagreement, 164.526(d)(2): every later packet, fax, summary and connected system takes it along. */
export async function takeStatement(ctx: Ctx, r: RecordRow, words: string, on: string): Promise<Record<string, unknown>> {
  const patch = { disagreement: words, disagreement_on: on }; return { ...patch, amend_document_id: await fileAmendment(ctx, { ...r, ...patch } as RecordRow) };
}
/** Without a statement the member can still ask that the request and our denial go along, 164.526(d)(1)(iii). */
export async function sendAlong(ctx: Ctx, r: RecordRow): Promise<Record<string, unknown>> {
  return { amend_attach: true, amend_document_id: await fileAmendment(ctx, { ...r, amend_attach: true } as RecordRow) };
}
const decided = (r: RecordRow, how: string) => amendment(r) && r.amendment_decision === how;

export const amendmentSteps: Step[] = [
  {
    key: 'concern', label: 'Choose records', primary: (r) => !concerned(r).length, open: (r, ctx) => amendment(r) && open(r) && works(r, ctx),
    asks: async (r, ctx) => [{ ...multi('records', 'Records to correct', 'records_section', { required: true }), options: (await listCandidates(ctx, r)).map((c) => ({ value: `${c.object}:${c.record_id}`, label: c.label })), initial: concerned(r).map((c) => `${c.object}:${c.record_id}`) }, { ...area('amend_to', 'What it should say'), initial: r.amend_to, rows: 4 }],
    run: async (ctx, r, v) => {
      const all = await listCandidates(ctx, r); const chosen = (v.records as string[]).map((k) => all.find((c) => `${c.object}:${c.record_id}` === k)!);
      return { patch: { amend_records: chosen, amend_to: v.amend_to }, note: chosen.map((c) => c.label).join('; ') };
    },
  },
  {
    key: 'amend', label: 'Decide correction', primary: true, open: (r, ctx) => amendment(r) && open(r) && works(r, ctx) && concerned(r).length > 0,
    asks: async (r, ctx) => {
      const drafts = await letters(ctx, r);
      return [
        { ...text('answer', 'Decision', { required: true }), options: [{ value: 'accepted', label: 'Accept' }, ...Object.keys(AMENDMENT_GROUNDS).map((k) => ({ value: `denied:${k}`, label: GROUND_LABEL[k]! }))] },
        { ...area('amendment_reason', 'What was found', { required: true, help: 'Appears with the record, after the letter.' }), rows: 4 },
        ...(await letterAsks(ctx, r, 'Decision letter', '')).map((a): Ask => (a.key === 'letter' ? { ...a, drafts: { by: 'answer', text: drafts } } : a)),
      ];
    },
    run: async (ctx, r, v) => {
      const [decision, ground = null] = String(v.answer).split(':'); const on = String(v.letter_on); const refused = decision === 'denied';
      const sent = await sendLetter(ctx, 'records_request', r, 'Decision on your request for a correction', v);
      const patch: Record<string, unknown> = { ...(await finish(ctx, r, on, refused ? { status: 'denied' } : {})), amendment_decision: decision, amendment_ground: ground, amendment_reason: v.amendment_reason, letters: sent.letters };
      const doc = await fileAmendment(ctx, { ...r, ...patch } as RecordRow);
      if (!refused) await giveTask(ctx, O, r, 'told', ['Send the correction to those who need it', 'Send the correction'], (r.assigned_to as string | null) ?? ctx.user.id, null);
      return { patch: { ...patch, amend_document_id: doc }, note: refused ? GROUND_LABEL[ground!] ?? null : `${count(concerned(r).length, 'record')} corrected` };
    },
  },
  {
    key: 'told', label: 'Record who was told', primary: (r) => !((r.amend_told as Told[] | null) ?? []).length, open: (r, ctx) => decided(r, 'accepted') && works(r, ctx),
    asks: async (r, ctx) => [
      { ...multi('recipients', 'Received information before', 'records_section'), options: await recipients(ctx, r) }, area('others', 'Others the member named', { help: 'One person or organization on each line.' }), text('how', 'Notification method'),
      { ...date('on', 'Date told', { required: true, max: 0 }), initial: agencyToday(ctx) }, bool('done', 'Everyone who needs the correction was told'),
    ],
    run: async (ctx, r, v) => {
      const names = [...((v.recipients as string[] | null) ?? []), ...String(v.others ?? '').split('\n').map((x) => x.trim()).filter(Boolean)];
      if (!names.length && v.done !== true) throw badRequest('Choose or enter who was told, or confirm that no one else needs the correction.');
      if (names.length && !v.how) throw badRequest('Notification method is required.');
      if (v.done === true) await endTask(ctx, O, r.id, 'told');
      const made: Told[] = names.map((name) => ({ name, on: String(v.on), how: v.how as string, by_name: ctx.user.name, at: now().toISOString() }));
      return { patch: { amend_told: [...((r.amend_told as Told[] | null) ?? []), ...made] }, note: names.length ? names.join('; ') : 'No one else needs the correction' };
    },
  },
  {
    key: 'disagree', label: 'Add statement of disagreement', open: (r, ctx) => decided(r, 'denied') && !r.disagreement && works(r, ctx), asks: (_r, ctx) => [{ ...area('disagreement', 'Statement, in the member’s words', { required: true }), rows: 6 }, { ...date('disagreement_on', 'Date received', { required: true, max: 0 }), initial: agencyToday(ctx) }],
    run: async (ctx, r, v) => ({ patch: await takeStatement(ctx, r, String(v.disagreement), String(v.disagreement_on)) }),
  },
  {
    key: 'attach', label: 'Send request and denial with the record', open: (r, ctx) => decided(r, 'denied') && !r.disagreement && r.amend_attach !== true && works(r, ctx), asks: () => [{ ...area('asked', 'What the member asked', { required: true }), rows: 2 }],
    run: async (ctx, r, v) => ({ patch: await sendAlong(ctx, r), note: String(v.asked) }),
  },
  {
    key: 'rebut', label: 'Answer the statement', open: (r, ctx) => decided(r, 'denied') && Boolean(r.disagreement) && !r.rebuttal && works(r, ctx), warning: 'Our answer goes with the record, and the member gets a copy.',
    asks: async (r, ctx) => (await letterAsks(ctx, r, 'Our answer', `Dear ${await who(ctx, r)},\n\nWe read the statement you sent us about your request ${String(r.number)}.\n\n[Our answer.]`)),
    run: async (ctx, r, v) => {
      const sent = await sendLetter(ctx, 'records_request', r, 'Our answer to your statement', v); const patch = { rebuttal: String(v.letter).replace(/^Dear [^\n]*\n+/, '') };
      return { patch: { ...patch, letters: sent.letters, amend_document_id: await fileAmendment(ctx, { ...r, ...patch } as RecordRow) } };
    },
  },
];
const GROUND_LABEL: Record<string, string> = { not_ours: 'Deny: not created by the agency', not_in_record: 'Deny: not part of the record', not_available: 'Deny: the member may not see this record', accurate: 'Deny: accurate and complete' };
