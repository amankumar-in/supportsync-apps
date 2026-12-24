// Files that go to a payer with a claim (medical records, an explanation of benefits, a consent form). The claim names each one with its control number
// (PWK in an electronic claim), and a person sends the file the payer's way and records it with proof. The electronic attachment (X12 275) is not connected.
import { z } from 'zod';
import { defineAction, fieldError } from './access.js';
import { registerDdl } from '../../platform/ddl.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { get, logBilling, today, type Row } from './store.js';

registerDdl(
  `create table if not exists billing_claim_attachment (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, claim_id uuid not null, document_id uuid not null, control text not null, kind text not null, sent_by_way text not null,
     sent_on date, sent_by text, reference text, proof_document_id uuid, created_by text, by_name text, created_at timestamptz not null, removed_at timestamptz, removed_by text)`,
  `create index if not exists billing_claim_attachment_claim on billing_claim_attachment (agency_id, claim_id)`,
  `create unique index if not exists billing_claim_attachment_control on billing_claim_attachment (agency_id, control)`,
);
/** PWK01 report type codes in use for community care claims. */
export const ATTACHMENT_KINDS = { '03': 'Report justifying treatment', '04': 'Drugs administered', '05': 'Treatment diagnosis', '06': 'Initial assessment', '08': 'Plan of treatment', '09': 'Progress report', '11': 'Chemical analysis', AS: 'Admission summary', B4: 'Referral form', CT: 'Certification', DG: 'Diagnostic report', DS: 'Discharge summary', EB: 'Explanation of benefits', M1: 'Medical record attachment', OZ: 'Support data for claim', PN: 'Physical therapy notes', RB: 'Radiology films', RR: 'Radiology reports' } as const;
/** PWK02: how the file reaches the payer. */
export const ATTACHMENT_WAYS = { BM: 'By mail', FX: 'By fax', EM: 'By email', EL: 'On the payer’s website', AA: 'Available on request' } as const;
type Kind = keyof typeof ATTACHMENT_KINDS; type Way = keyof typeof ATTACHMENT_WAYS;

export interface ClaimAttachment { id: string; document_id: string; name: string | null; control: string; kind: Kind; way: Way; sent_on: string | null; sent_by_name: string | null; reference: string | null; proof_document_id: string | null; by_name: string | null }
export async function attachmentsOf(ctx: Ctx, claimId: string): Promise<ClaimAttachment[]> {
  return query<ClaimAttachment>(`select a.id, a.document_id, d.name, a.control, a.kind, a.sent_by_way as way, to_char(a.sent_on, 'YYYY-MM-DD') as sent_on, u.name as sent_by_name, a.reference, a.proof_document_id, a.by_name from billing_claim_attachment a left join o_document d on d.id = a.document_id left join "user" u on u.id::text = a.sent_by where a.agency_id = $1 and a.claim_id = $2 and a.removed_at is null order by a.created_at`, [ctx.agency.id, claimId]);
}
async function onClaim(ctx: Ctx, claimId: string, documentId: string): Promise<void> {
  const { getDocument } = await import('../documents/files.js'); await getDocument(ctx, documentId, { viaRecord: true });
  if (!(await query(`select 1 from doc_link where document_id = $1 and object = 'claim' and record_id = $2`, [documentId, claimId])).length) throw badRequest('Upload the file on this claim.');
}
const one = async (ctx: Ctx, id: string): Promise<Row> => { const [a] = await query<Row>(`select * from billing_claim_attachment where agency_id = $1 and id = $2 and removed_at is null`, [ctx.agency.id, id]); if (!a) throw badRequest('This attachment is no longer on the claim.'); return a; };

defineAction({
  name: 'attach_to_claim', title: 'Add an attachment for the payer', effect: 'change', permission: ['claim.edit'], description: 'Marks a file uploaded on the claim as an attachment for the payer, with what it is and how it is sent. A draft claim names it in the claim itself; a sent claim gets it afterwards.',
  input: z.object({ claim_id: z.uuid().describe('The claim.'), document_id: z.uuid().describe('The file, uploaded on the claim.'), kind: z.enum(Object.keys(ATTACHMENT_KINDS) as [Kind, ...Kind[]]).describe('What the file is.'), way: z.enum(Object.keys(ATTACHMENT_WAYS) as [Way, ...Way[]]).describe('How it reaches the payer.') }),
  run: async (ctx, i) => {
    const claim = await get(ctx, 'claim', i.claim_id); if (['voided', 'superseded'].includes(String(claim.status))) throw badRequest('This claim was replaced or voided. Add the file to the claim in force.');
    if (claim.status === 'approved') throw conflict('This claim is approved. Return it to draft to add an attachment so the claim can reference it.');
    await onClaim(ctx, claim.id, i.document_id); const have = await attachmentsOf(ctx, claim.id); if (have.some((a) => a.document_id === i.document_id)) throw conflict('This file is already an attachment of the claim.'); if (have.length >= 10) throw badRequest('A claim holds at most 10 attachments.');
    const [{ last }] = await query<{ last: number }>(`select count(*)::int as last from billing_claim_attachment where agency_id = $1 and claim_id = $2`, [ctx.agency.id, claim.id]) as [{ last: number }];
    await query(`insert into billing_claim_attachment (agency_id, claim_id, document_id, control, kind, sent_by_way, created_by, by_name, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [ctx.agency.id, claim.id, i.document_id, `${String(claim.number)}-A${last + 1}`, i.kind, i.way, ctx.user.id, ctx.user.name, now()]);
    await logBilling(ctx, `Attachment added: ${ATTACHMENT_KINDS[i.kind]}`, 'claim', claim.id); return { attachments: await attachmentsOf(ctx, claim.id) };
  },
});
defineAction({
  name: 'remove_claim_attachment', title: 'Take an attachment off a claim', effect: 'change', permission: ['claim.edit'], description: 'Takes a file off the list for the payer. The file stays on the claim. Refused once it was sent.', input: z.object({ attachment_id: z.uuid().describe('The attachment.') }),
  run: async (ctx, i) => {
    const a = await one(ctx, i.attachment_id); if (a.sent_on) throw conflict('This attachment was sent to the payer.'); const claim = await get(ctx, 'claim', a.claim_id);
    if (claim.snapshot && ((claim.snapshot as Row).attachments as Row[] | undefined)?.some((x) => x.control === a.control)) throw conflict('The claim references this attachment. Return the claim to draft first, or send the file.');
    await query(`update billing_claim_attachment set removed_at = $3, removed_by = $4 where agency_id = $1 and id = $2`, [ctx.agency.id, a.id, now(), ctx.user.id]); return { attachments: await attachmentsOf(ctx, a.claim_id) };
  },
});
defineAction({
  name: 'record_attachment_sent', title: 'Record that an attachment was sent', effect: 'final', permission: ['billing.submit'], description: 'Records that a person sent the file to the payer, with the day and proof (a fax confirmation, tracking number, website receipt or a file).',
  input: z.object({ attachment_id: z.uuid().describe('The attachment.'), on: z.iso.date('Enter a date.').describe('The day it was sent.'), reference: z.string().trim().max(200).nullish().describe('Fax confirmation, tracking or receipt number.'), proof_document_id: z.uuid().nullish().describe('Proof, uploaded on the claim.') }),
  run: async (ctx, i) => {
    const a = await one(ctx, i.attachment_id); if (a.sent_on) throw conflict('This attachment is already recorded as sent.'); if (i.on > today(ctx)) throw fieldError('on', 'The date cannot be in the future.');
    if (!i.reference && !i.proof_document_id) throw fieldError('reference', 'Proof is required: a confirmation number from the payer or carrier, or a file.'); if (i.proof_document_id) await onClaim(ctx, a.claim_id, i.proof_document_id);
    await query(`update billing_claim_attachment set sent_on = $3, sent_by = $4, reference = $5, proof_document_id = $6 where agency_id = $1 and id = $2`, [ctx.agency.id, a.id, i.on, ctx.user.id, i.reference || null, i.proof_document_id ?? null]);
    await logBilling(ctx, `Attachment ${a.control} sent to the payer`, 'claim', a.claim_id); return { attachments: await attachmentsOf(ctx, a.claim_id) };
  },
});
