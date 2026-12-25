// What happens to a file after it was sent: the plan confirms it, accepts or rejects it, or says nothing; and the contacts it
// reports are compared with billing. Precedent: the acknowledgment follow-up of a claims clearinghouse (Waystar), where a file
// without an answer comes back to the person who sent it.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, ifMissing } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask, supervisorOf, sysUpdate, todayOf } from '../clinical/common.js';
import { reconcile } from './reconcile.js';
import { getSettings, logEvent } from './settings.js';

const name = async (ctx: Ctx, payerId: unknown) => (await query<{ name: string }>(`select coalesce(short_name, name) as name from o_payer where agency_id = $1 and id = $2`, [ctx.agency.id, payerId]))[0]?.name ?? 'the plan';
const owner = (f: RecordRow): string | null => ((f.delivered_by ?? f.prepared_by) as string | null) ?? null;

/** Sent files the plan has not confirmed in time go back to the sender, then to the sender's supervisor. A plan without a known window is asked for one. */
export async function followUpSentFiles(ctx: Ctx): Promise<number> {
  const today = todayOf(ctx); const settings = await getSettings(ctx.agency.id); let made = 0;
  const files = await query<{ id: string; number: string; payer_id: string; delivered_by: string | null; prepared_by: string | null; delivered_at: Date }>(`select id, number, payer_id, delivered_by, prepared_by, delivered_at from o_exchange_file where agency_id = $1 and deleted_at is null and direction = 'outbound' and status = 'sent' and delivered_at is not null`, [ctx.agency.id]);
  const task = async (key: string, t: { subject: string; short: string; file?: string; due: string; who: string | null; priority?: string }) => { const [had] = await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null limit 1`, [ctx.agency.id, key]); if (had) return; await createTask(ctx, { subject: t.subject, short: t.short, lines: t.file ? [['File', t.file]] : undefined, assignee_id: t.who, due_date: t.due, priority: t.priority, source: 'Plan data files', source_key: key }); made += 1; };
  for (const f of files) {
    const who = f.delivered_by ?? f.prepared_by; const plan = await name(ctx, f.payer_id); const days = settings.ackDays[f.payer_id];
    if (!days) { await task(`payer:${f.payer_id}:ack_window`, { subject: `Ask ${plan} how long it takes to confirm a file, and record it under File setup`, short: 'Ask how soon it confirms files', due: today, who }); continue; }
    const due = addDays(dayIn(ctx.agency.timezone, f.delivered_at), days); if (due >= today) continue;
    await task(`exchange_file:${f.id}:ack`, { subject: `Ask ${plan} whether the file arrived`, short: 'Ask if the file arrived', file: f.number, due, who, priority: 'high' });
    if (addDays(due, 3) < today && who) await task(`exchange_file:${f.id}:ack_late`, { subject: `Follow up with ${plan}: it has not confirmed the file`, short: 'Follow up on the file', file: f.number, due: addDays(due, 3), who: await supervisorOf(ctx, who), priority: 'high' });
  }
  return made;
}

/** After a return file or tracker was sent: one task for each care manager and one for billing, with how many contacts do not match the charges. */
export async function differenceTasks(ctx: Ctx, fileId: string): Promise<number> {
  const file = await getRecord(ctx, 'exchange_file', fileId, { system: true }); const r = await reconcile(ctx, fileId).catch(ifMissing(null)); if (!r?.canCompare || !r.totals.differences) return 0;
  const lead = new Map((await query<{ id: string; who: string | null }>(`select id, care_manager_id as who from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, r.members.map((m) => m.memberId)])).map((m) => [m.id, m.who]));
  const mine = new Map<string, number>(); let billing = 0; // An unsigned note is the care manager's to finish; the rest is billing's.
  for (const m of r.members) for (const d of m.differences) { const who = lead.get(m.memberId); if (['not_signed', 'billed_not_reported', 'billed_member_not_in_file'].includes(d.code) && who) mine.set(who, (mine.get(who) ?? 0) + 1); else billing += 1; }
  const due = addDays(todayOf(ctx), 7); const plan = await name(ctx, file.payer_id); const words = (n: number) => `${count(n, 'contact')} in the file for ${plan} that ${n === 1 ? 'does' : 'do'} not match billing`;
  for (const [who, n] of mine) await createTask(ctx, { subject: `Check ${words(n)}`, short: 'Compare contacts and billing', lines: [['File', String(file.number)]], assignee_id: who, due_date: due, source: 'Plan data files', source_key: `exchange_file:${fileId}:diff:${who}` });
  if (billing) { const { billingOwner } = await import('../billing/visit-link.js'); await createTask(ctx, { subject: `Check ${words(billing)}`, short: 'Compare contacts and billing', lines: [['File', String(file.number)]], assignee_id: await billingOwner(ctx), due_date: due, source: 'Plan data files', source_key: `exchange_file:${fileId}:diff:billing` }); }
  return mine.size + (billing ? 1 : 0);
}

defineAction({
  name: 'record_plan_file_answer', title: 'Record the plan’s answer to a file', effect: 'change', permission: ['exchange_file.edit'], description: 'Records whether the health plan accepted a sent file, rejected it or asked for a correction, with its report. A rejection or correction makes a task for the person who sent the file.',
  input: z.object({
    file_id: z.uuid('File is required.').describe('The sent file.'), answer: z.enum(['accepted', 'rejected', 'correction'], { error: 'Answer is required.' }).describe('What the plan said.'), on: z.iso.date('Date of the answer is required.').describe('Day of the answer.'),
    reference: z.string().trim().max(250).nullish().describe('The plan’s reference, or who said so.'), note: z.string().trim().max(1000).nullish().describe('What is wrong, in the plan’s words.'), document_id: z.uuid().nullish().describe('The plan’s report, uploaded as a document.'), due_on: z.iso.date().nullish().describe('When the corrected file is due. Needed for a rejection or a correction.'),
  }),
  run: async (ctx, i) => {
    const f = await getRecord(ctx, 'exchange_file', i.file_id); if (f.direction !== 'outbound' || !['sent', 'recorded', 'acknowledged', 'accepted', 'rejected'].includes(String(f.status))) throw conflict('Only a file that was sent can have an answer.');
    if (i.on > todayOf(ctx)) throw fieldError('on', 'Date of the answer can’t be in the future.'); const bad = i.answer !== 'accepted'; if (bad && !i.due_on) throw fieldError('due_on', 'Due date of the corrected file is required.'); if (bad && !i.note && !i.document_id) throw fieldError('note', 'Describe the problem or attach the plan’s report.');
    if (i.document_id) await getRecord(ctx, 'document', i.document_id);
    const replies = [{ answer: i.answer, on: i.on, reference: i.reference || null, note: i.note || null, document_id: i.document_id ?? null, by: ctx.user.name }, ...((f.plan_replies as unknown[]) ?? [])];
    const saved = await sysUpdate(ctx, 'exchange_file', f.id, { status: i.answer === 'accepted' ? 'accepted' : 'rejected', plan_replies: replies, /* An answer proves that the plan has the file. */ ...(f.ack_on ? {} : { ack_on: i.on, ack_reference: i.reference || f.delivery_reference || null, ack_recorded_by: ctx.user.id }) });
    for (const k of ['ack', 'ack_late']) await closeTask(ctx, `exchange_file:${f.id}:${k}`);
    await logEvent(ctx, f.id, i.answer === 'accepted' ? 'plan_accepted' : 'plan_rejected', `${i.answer === 'accepted' ? 'The plan accepted the file' : i.answer === 'rejected' ? 'The plan rejected the file' : 'The plan asked for a correction'}${i.reference ? ` (${i.reference})` : ''}.${i.note ? ` ${i.note}` : ''}`, { on: i.on, documentId: i.document_id ?? null });
    if (bad) await createTask(ctx, { subject: `Correct the plan file for ${await name(ctx, f.payer_id)}`, short: 'Correct the plan file', lines: [['File', String(f.number)]], assignee_id: owner(f), due_date: i.due_on!, priority: 'high', source: 'Plan data files', source_key: `exchange_file:${f.id}:correct` }); else await closeTask(ctx, `exchange_file:${f.id}:correct`);
    return { status: saved.status };
  },
});
