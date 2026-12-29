// What is done in a staff file: a worker adds a paper, HR accepts it or sends it back with a reason, and HR gives one person the right to be a clinical supervisor.
// Precedent: the document request of Rippling (upload, review, accept or return). Notices and tasks say whose file, never what it is.
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { atOnce, query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, deleteRecord, updateRecord } from '../../platform/engine.js';
import { getPicklist } from '../../platform/registry.js';
import { closeTask, createTask, notify } from '../clinical/common.js';
import { createDocument } from '../documents/files.js';
import { keepUpload } from '../documents/storage.js';
import { receivePages } from './exclusions/files.js';
import { hrFor } from './hr.js';
import { HELD_SQL } from './lookups/held.js';
import { HEALTH_TYPES, INTERNAL } from './objects-people.js';
import { HR_RECORDS } from './staff-file-rules.js';
import { loadStaff } from './service.js';

const own = (values: Record<string, unknown>) => ({ ...values, [INTERNAL]: true }); const SYS = { system: true } as const;
const taskKey = (kind: string, id: string) => `staff_file:${kind}:${id}`;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.'); const text = (max: number) => z.string().trim().max(max);

/** Whoever is not cleared yet opens no documents of the agency, and a new hire is just the person who has to bring papers: their own they may always add. */
const ownPaper = (ctx: Ctx): Ctx => ({ ...ctx, can: (permission: string) => permission === 'document.view' || ctx.can(permission) });

/** A paper or a date a worker adds to their own file. It waits for HR and replaces nothing: what is on file counts until HR accepted the new one. */
export async function addToMyFile(ctx: Ctx, request: FastifyRequest): Promise<{ id: string; kind: 'credential' | 'document' }> {
  const { pages, fields } = await receivePages(ctx, request); const file = pages[0]; if (pages.length > 1) throw badRequest('Add one file at a time.');
  const v = z.object({ kind: z.enum(['credential', 'document'], 'Choose what it is.'), type: text(60).min(1, 'Choose what it is.'), title: text(200).optional(), number: text(60).optional(), expires_on: day.optional(), done_on: day.optional() }).parse(fields); const today = agencyToday(ctx);
  const known = getPicklist(v.kind === 'credential' ? 'wf_credential_type' : 'wf_document_category')?.options.find((o) => o.value === v.type); if (!known || (v.kind === 'credential' && HR_RECORDS.includes(v.type))) throw fieldError('type', 'Choose what it is.');
  const health = v.kind === 'credential' && HEALTH_TYPES.includes(v.type); const title = v.title || (v.kind === 'credential' ? known.label : ''); if (!title) throw fieldError('title', 'Name is required.');
  if (health) { if (file) throw badRequest('Health records are not kept here. Give only the dates.'); if (!v.done_on) throw fieldError('done_on', 'Date is required.'); if (v.done_on > today) throw fieldError('done_on', 'That date hasn’t happened yet.'); } else if (!file) throw badRequest('Add the file first.');
  if (v.expires_on && v.expires_on < today) throw fieldError('expires_on', 'This one has expired already. Add the new one.'); if (v.type === 'professional_license' && !v.expires_on) throw fieldError('expires_on', 'Expiration date is required.');
  const id = await atOnce(async () => {
    const record = v.kind === 'credential'
      ? await createRecord(ctx, 'staff_credential', own({ subject: 'staff', user_id: ctx.user.id, type: v.type, name: title, identifier: v.number || null, expiry_date: v.expires_on ?? null, completed_on: v.done_on ?? null, essential: v.type === 'professional_license', verification_status: 'pending' }), SYS)
      : await createRecord(ctx, 'staff_document', { user_id: ctx.user.id, category: v.type, title, expires_on: v.expires_on ?? null, hr_only: true, status: 'waiting' }, SYS);
    const object = v.kind === 'credential' ? 'staff_credential' : 'staff_document';
    if (file) { const kept = await keepUpload(ctx.agency.id, file.bytes, file.mime, file.name); const d = await createDocument(ownPaper(ctx), { ...kept, name: file.name, mime: file.mime, kind: 'evidence', links: [{ object, recordId: record.id }] }); await updateRecord(ctx, object, record.id, own({ document_id: d.id }), SYS); }
    return record.id as string;
  });
  // One that was sent back and is answered by this one is work no more.
  const object = v.kind === 'credential' ? 'staff_credential' : 'staff_document'; const answered = await query<{ id: string }>(v.kind === 'document' ? `select id from o_staff_document where agency_id = $1 and user_id = $2 and status = 'returned' and category = $3 and lower(trim(title)) = lower(trim($4)) and deleted_at is null`
    : `select id from o_staff_credential where agency_id = $1 and user_id = $2 and type = $3 and return_reason is not null and verification_status <> 'verified' and deleted_at is null and (type = 'professional_license' or lower(trim(name)) = lower(trim($4)))`, [ctx.agency.id, ctx.user.id, v.type, title]);
  for (const r of answered) await deleteRecord(ctx, object, r.id, SYS);
  const who = await hrFor(ctx.agency.id, ctx.user.id); if (who) await createTask(ctx, { subject: `Look at a new item in the staff file of ${ctx.user.name}`, assignee_id: who, due_date: today, source: 'system', source_key: taskKey(v.kind, id), lines: [{ open: 'Open the staff file', to: `/workforce/staff/${ctx.user.id}?tab=file` }] });
  return { id, kind: v.kind };
}

interface Paper { id: string; user_id: string; status: string | null; held: string | null; type: string | null }
async function paper(ctx: Ctx, kind: 'credential' | 'document', id: string): Promise<Paper> {
  const [row] = await query<Paper>(kind === 'document' ? `select id, user_id, status, null as held, category as type from o_staff_document where agency_id = $1 and id = $2 and deleted_at is null` : `select c.id, c.user_id, c.verification_status as status, ${HELD_SQL} as held, c.type from o_staff_credential c where c.agency_id = $1 and c.id = $2 and c.deleted_at is null and c.user_id is not null`, [ctx.agency.id, id]);
  if (!row) throw notFound('Item'); if (row.user_id === ctx.user.id) throw badRequest('You can’t decide about your own file. Someone else in HR or the director does it.'); return row;
}
const KIND = z.enum(['credential', 'document']); const which = { kind: KIND.describe('credential: a license, certificate or dated item. document: another paper.'), id: z.uuid().describe('The item, from the staff file.') };

defineAction({
  name: 'accept_file_document', title: 'Accept a document in a staff file', effect: 'change', permission: ['workforce.hr'], description: 'HR accepts a document that a worker added to their staff file. A license or certificate is accepted by verifying it.',
  input: z.object({ id: which.id }),
  run: async (ctx, i) => {
    const p = await paper(ctx, 'document', i.id); if (p.status !== 'waiting') throw badRequest('This document is not waiting for HR.');
    await updateRecord(ctx, 'staff_document', p.id, { status: 'accepted', return_reason: null, decided_by: ctx.user.id, decided_at: now().toISOString() }, SYS); await closeTask(ctx, taskKey('document', p.id)); return { accepted: true };
  },
});
defineAction({
  name: 'send_back_file_item', title: 'Send an item of a staff file back', effect: 'change', permission: ['workforce.hr'], description: 'HR sends back what a worker added to their staff file, with the reason. The worker is told that something was sent back, not what.',
  input: z.object({ ...which, reason: z.string({ error: 'Reason is required.' }).trim().min(1, 'Reason is required.').max(300).describe('What is wrong and what to send instead. The worker reads it in their file.') }),
  run: async (ctx, i) => {
    const p = await paper(ctx, i.kind, i.id); if (p.held) throw badRequest('This license is on hold for HR. Decide the hold first.'); if (p.status === (i.kind === 'document' ? 'returned' : 'verified')) throw badRequest('This item is not waiting for HR.');
    await updateRecord(ctx, i.kind === 'document' ? 'staff_document' : 'staff_credential', p.id, own(i.kind === 'document' ? { status: 'returned', return_reason: i.reason, decided_by: ctx.user.id, decided_at: now().toISOString() } : { verification_status: 'not_verified', verified_on: null, verified_by: null, return_reason: i.reason }), SYS);
    await closeTask(ctx, taskKey(i.kind, p.id)); await notify(ctx, p.user_id, 'HR sent back an item in your staff file', 'Open your file to see why and what to add.', '/workforce/my-file'); return { returned: true };
  },
});
defineAction({
  name: 'set_clinical_supervisor_right', title: 'Make someone a clinical supervisor', effect: 'change', permission: ['workforce.hr'], description: 'Gives one person the right to be a clinical supervisor, or takes it back. It belongs to the person and comes with no role. Nobody gives it to themselves.',
  input: z.object({ user_id: z.string().min(1, 'Staff member is required.').max(80).describe('The person, from find_staff.'), on: z.boolean().describe('true gives the right, false takes it back.'), license: z.string().trim().max(120).nullish().describe('The license they supervise under. Needed to give the right.') }),
  run: async (ctx, i) => {
    if (i.user_id === ctx.user.id) throw badRequest('You can’t make yourself a clinical supervisor. Someone else in HR or the director does it.');
    const person = (await loadStaff(ctx.agency.id)).find((s) => s.user_id === i.user_id); if (!person?.profile_id) throw notFound('Person'); if (i.on && !i.license) throw fieldError('license', 'License is required.');
    if (!i.on) {
      const still = await query<{ name: string; end_date: unknown }>(`select distinct u.name from o_supervision_assignment s join "user" u on u.id = s.supervisee_id where s.agency_id = $1 and s.supervisor_id = $2 and s.deleted_at is null and (s.end_date is null or s.end_date >= $3::date) order by 1`, [ctx.agency.id, i.user_id, agencyToday(ctx)]);
      if (still.length) throw badRequest(`Name another clinical supervisor first for ${still.map((s) => s.name).join(', ')}.`);
    }
    await updateRecord(ctx, 'staff_profile', person.profile_id, { can_supervise: i.on, supervising_license: i.on ? i.license : null }, SYS); return { on: i.on };
  },
});
/** A credential that HR verified, or that is gone, waits for nobody. */
export const settleFileTask = (ctx: Ctx, kind: 'credential' | 'document', id: string) => closeTask(ctx, taskKey(kind, id));
