// The way a request takes between its people (FORM-194, FORM-195): somebody is asked only when an earlier answer says so, somebody waits
// some days before they are asked, and a colleague may change the document before the signers get it. Precedents: conditional and
// delayed routing and "Allow to edit" of DocuSign.
import { query, transaction } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { isShown } from './sign-fields.js';
import { atTurn, type RequestStatus } from './signing.js';
import { afterSignature, givesOwnConsent, getRequest, loadFields, loadSigners, notifySigner, record, signs, turns, type FieldRow, type RequestRow, type SignerRow } from './esign.js';

const OPEN: RequestStatus[] = ['sent', 'viewed', 'partly_signed'];

/** Why the way through the recipients cannot work, said before anything is sent. */
export function checkPath(request: RequestRow, signers: SignerRow[], fields: FieldRow[]): void {
  for (const s of signers) {
    if (s.role === 'copy') continue;
    if (s.role === 'editor') {
      if (request.order_mode === 'parallel' || signers.some((o) => signs(o.role) && o.position <= s.position)) throw badRequest(`${s.name} edits the document, so they must come before everyone who signs. Give them a lower order number.`);
    }
    if (!s.only_when) continue;
    // A person's own consent never hangs on what somebody else ticked.
    if (givesOwnConsent(request, s)) throw badRequest(`${s.name} gives consent here, so they are always asked. Remove the condition.`);
    const from = fields.find((f) => f.name === s.only_when!.field);
    if (!from) throw badRequest(`${s.name} is asked only for a certain answer, but no field is named “${s.only_when.field}”.`);
    const asker = signers.find((o) => o.id === from.signer_id);
    if (request.order_mode === 'parallel' || !asker || asker.position >= s.position) throw badRequest(`${s.name} depends on an answer from ${asker?.name ?? 'somebody else'}, who must sign before them.`);
  }
  for (const s of signers) if (s.wait_days && request.expires_at && new Date(request.expires_at).getTime() <= now().getTime() + s.wait_days * 86_400_000) throw badRequest(`${s.name} would be asked after the request expires. Choose a later expiry date or fewer days.`);
  if (!signers.some((s) => signs(s.role) || s.role === 'approver' ? !s.only_when : false)) throw badRequest('At least one signer must always be asked.');
}

/** Whether the answers given so far ask for this person. */
const isAsked = (s: SignerRow, fields: FieldRow[]) => !s.only_when || isShown({ id: '', type: 'text', required: false, label: null, name: null, choice: null, value: null, props: { showWhen: s.only_when } },
  Object.fromEntries(fields.filter((f) => f.name).map((f) => [f.name!, f.value ?? ''])));

/** Looks at whoever stands at the front of the line: passes over those an answer made unnecessary and starts the days of those who wait. True when somebody was passed over. */
export async function openTurns(agency: Pick<AgencyRow, 'id'>, request: RequestRow, signers: SignerRow[]): Promise<boolean> {
  const front = new Set(atTurn(turns(signers), request.order_mode).map((s) => s.id));
  let passed = false; let fields: FieldRow[] | null = null;
  for (const s of signers) {
    if (!front.has(s.id)) continue;
    if (s.only_when) {
      fields ??= await loadFields(agency.id, request.id);
      if (!isAsked(s, fields)) {
        const took = await query(`update sig_signer set status = 'skipped', token_hash = null where id = $1 and agency_id = $2 and status = 'waiting' returning 1`, [s.id, agency.id]);
        if (took.length) { passed = true; await record(agency.id, request.id, s.id, 'skipped', { by_name: 'SupportSync', field: s.only_when.field }); }
        continue;
      }
    }
    if (s.wait_days && !s.not_before) {
      const until = new Date(now().getTime() + s.wait_days * 86_400_000);
      const took = await query(`update sig_signer set not_before = $3 where id = $1 and agency_id = $2 and not_before is null returning 1`, [s.id, agency.id, until]);
      if (took.length) await record(agency.id, request.id, s.id, 'wait_started', { by_name: 'SupportSync', until: until.toISOString() });
    }
  }
  return passed;
}

/** Asks everybody whose days have passed. Run with the hourly sweep. */
export async function releaseWaiting(at: Date): Promise<number> {
  const due = await query<{ id: string; request_id: string; agency_id: string }>(`select s.id, s.request_id, s.agency_id from sig_signer s join o_signature_request r on r.id = s.request_id and r.agency_id = s.agency_id
    where s.status = 'waiting' and s.not_before <= $1 and s.last_notified_at is null and s.not_sent is null and r.deleted_at is null and r.status = any($2)`, [at, OPEN]);
  let asked = 0;
  for (const row of due) await inAgency(row.agency_id, async () => {
    const [request] = await query<RequestRow>(`select * from o_signature_request where id = $1 and agency_id = $2`, [row.request_id, row.agency_id]);
    const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [row.agency_id]);
    const signers = request ? await loadSigners(row.agency_id, row.request_id) : []; const signer = signers.find((s) => s.id === row.id);
    if (!request || !agency || !signer || !atTurn(turns(signers), request.order_mode).some((s) => s.id === signer.id)) return;
    await notifySigner({ agency }, request, signer); asked++;
  });
  return asked;
}

/** The sender does not want to wait for the days to pass. */
export async function askNow(ctx: Ctx, id: string, signerId: string): Promise<void> {
  if (!ctx.can('signature_request.edit') && !ctx.can('signature_request.create')) throw forbidden();
  const request = await getRequest(ctx, id); const signers = await loadSigners(ctx.agency.id, id); const signer = signers.find((s) => s.id === signerId);
  if (!signer || !OPEN.includes(request.status) || !atTurn(turns(signers), request.order_mode).some((s) => s.id === signerId && s.held)) throw badRequest('This recipient is not waiting.');
  await query(`update sig_signer set not_before = $2 where id = $1`, [signerId, now()]);
  await record(ctx.agency.id, id, signerId, 'asked_early', { by: ctx.user.id, by_name: ctx.user.name });
  await notifySigner(ctx, request, { ...signer, not_before: now() });
}

/** Whether this person may change the boxes and recipients now because the request waits for them as its editor. */
export async function isEditorNow(ctx: Ctx, request: RequestRow): Promise<boolean> {
  const signers = await loadSigners(ctx.agency.id, request.id); const me = signers.find((s) => s.role === 'editor' && s.user_id === ctx.user.id && s.status !== 'signed');
  return Boolean(me && OPEN.includes(request.status) && atTurn(turns(signers), request.order_mode).some((s) => s.id === me.id && !s.held));
}

/** The editor is done: from here on the people after them are asked. */
export async function finishEditing(ctx: Ctx, id: string): Promise<void> {
  const request = await getRequest(ctx, id);
  const signers = await loadSigners(ctx.agency.id, id);
  const me = signers.find((s) => s.role === 'editor' && s.user_id === ctx.user.id && s.status !== 'signed');
  if (!me) throw forbidden('You are not the editor of this request.');
  if (!OPEN.includes(request.status) || !atTurn(turns(signers), request.order_mode).some((s) => s.id === me.id && !s.held)) throw badRequest('This request is not waiting for your changes.');
  const fields = await loadFields(ctx.agency.id, id);
  for (const s of signers) if (signs(s.role) && s.status !== 'signed' && !fields.some((f) => f.signer_id === s.id && f.type === 'signature')) throw badRequest(`Place a signature box for ${s.name}.`);
  await transaction(async (q) => {
    const took = await q(`update sig_signer set status = 'signed', signed_at = $2, method = 'edit', ip = $3 where id = $1 and status <> 'signed' returning 1`, [me.id, now(), ctx.ip]);
    if (!took.length) throw badRequest('You already passed this request on.');
  });
  await record(ctx.agency.id, id, me.id, 'edited', { by: ctx.user.id, by_name: ctx.user.name, ip: ctx.ip });
  await afterSignature(ctx.agency.id, id, me.id);
}
