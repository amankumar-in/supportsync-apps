// Boxes that are more than typed words (FORM-196): a drawing the signer makes in a box, and a payment made while signing.
// Precedent: drawing and payment fields of DocuSign. A payment is an ordinary member payment (billing/processor.ts): the signing page
// never sees a card number, and the box is done only when the processor says that it was paid.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { ctxForUser } from '../reports/store.js';

import { signingPayment, signingPaymentProblem } from '../billing/processor.js';
import { loadFields, pngFrom, publicContext, record, type FieldRow, type RequestRow, type SignerRow } from './esign.js';

export const MOST_DRAWINGS = 5;
/** The pictures a signer drew, checked. Only for their own drawing boxes. */
export async function drawingsFrom(fields: FieldRow[], given: Record<string, string> | undefined): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  for (const f of fields) if (f.type === 'drawing' && given?.[f.id]) out.set(f.id, await pngFrom(given[f.id], `Draw ${f.label ? `“${f.label}”` : 'in the box'} to continue.`));
  return out;
}

/** Why the payment boxes of this request cannot work, said before it is sent. */
export async function paymentProblem(ctx: Ctx, request: RequestRow, signers: SignerRow[], fields: FieldRow[]): Promise<string | null> {
  for (const f of fields.filter((x) => x.type === 'payment')) {
    const who = signers.find((s) => s.id === f.signer_id);
    if (!request.member_id || !who || (who.kind !== 'member' && who.kind !== 'helper')) return 'A payment box works only for a member, or for the person who signs for them.';
    const why = await signingPaymentProblem(ctx, request.member_id, Number(f.props?.amount)); if (why) return why;
  }
  return null;
}

const paidRow = async (agencyId: string, id: string | null | undefined) => (id ? (await query<{ status: string; amount: string; link_token: string; link_expires_at: Date | null }>(`select status, amount, link_token, link_expires_at from o_processor_transaction where id = $1 and agency_id = $2`, [id, agencyId]))[0] : undefined);
/** What the box says once it is paid. Never taken from the signer's page. */
export async function paidWords(agencyId: string, f: FieldRow): Promise<string | null> {
  const row = await paidRow(agencyId, f.payment_id);
  return row?.status === 'succeeded' ? `Paid ${new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(row.amount))}` : null;
}

/** Opens the payment page for one box, or the page that is open already. */
export async function publicPay(token: string, fieldId: string, ip: string): Promise<{ url: string | null; paid: boolean }> {
  const { signer, request, agency } = await publicContext(token);
  const field = (await loadFields(agency.id, request.id)).find((f) => f.id === fieldId && f.signer_id === signer.id && f.type === 'payment');
  if (!field || !request.member_id || !signer.consent_at) throw badRequest('This payment is not open to you.');
  if (await paidWords(agency.id, field)) return { url: null, paid: true };
  const old = await paidRow(agency.id, field.payment_id);
  const [had] = old?.status === 'pending' ? await query<{ url: string | null }>(`select pay_url as url from sig_field where id = $1`, [field.id]) : [];
  if (had?.url && old!.link_expires_at && new Date(old!.link_expires_at).getTime() > now().getTime()) return { url: had.url, paid: false };
  const sender = await ctxForUser(agency.id, String(request.owner_id ?? request.created_by));
  if (!sender) throw badRequest('This payment cannot be taken now. Call the person who sent you this document.');
  const { id, url } = await signingPayment(sender, request.member_id, Number(field.props?.amount));
  await query(`update sig_field set payment_id = $2, pay_url = $3 where id = $1`, [field.id, id, url]);
  await record(agency.id, request.id, signer.id, 'payment_started', { ip, amount: Number(field.props?.amount) });
  return { url, paid: false };
}
export async function publicPaid(token: string, fieldId: string): Promise<{ paid: boolean }> {
  const { signer, request, agency } = await publicContext(token);
  const field = (await loadFields(agency.id, request.id)).find((f) => f.id === fieldId && f.signer_id === signer.id && f.type === 'payment');
  return { paid: Boolean(field && await paidWords(agency.id, field)) };
}
