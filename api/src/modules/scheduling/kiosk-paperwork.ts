// What the member completes themselves at check-in (SCHD-227): the forms their appointment asks for, on a private link
// for this device, and the consents, on the signing page. Nothing is filled in or signed for them. What cannot be opened
// this way (wording not approved, a form only staff fill in) is left to the front desk.
import type { Ctx } from '../../lib/context.js';
import { ifRefused } from '../../lib/errors.js';
import type { Need } from './visit-rules.js';

export interface OwnPaperwork { forms_path: string | null; sign_path: string | null; desk: boolean }

export async function ownPaperwork(ctx: Ctx, memberId: string, needs: Need[]): Promise<OwnPaperwork> {
  const open = needs.filter((n) => !n.done);
  const out: OwnPaperwork = { forms_path: null, sign_path: null, desk: false };
  const forms = open.filter((n) => n.kind === 'form');
  if (forms.length) {
    const { assign } = await import('../forms/assign.js');
    const made = await assign(ctx, { memberId, send: 'kiosk', name: 'Forms for today’s appointment', sourceKey: `check_in:${memberId}:${forms.map((f) => f.key).sort().join('.')}`,
      needs: forms.map((f) => ({ kind: 'form' as const, form_id: f.key, name: f.label, required: true })) }).catch(ifRefused(null));
    // A second check-in for the same forms: the assignment stands, and gets a new link for this device.
    out.forms_path = made?.link?.path || (made ? (await (await import('../forms/assign.js')).assignmentLink(ctx, made.assignment.id, 0).catch(ifRefused(null)))?.path ?? null : null);
    if (!out.forms_path) out.desk = true;
  }
  const consents = open.filter((n) => n.kind === 'consent');
  if (consents.length) {
    const { consentOptions, sendConsents, signInPerson } = await import('../consents/send.js');
    const options = await consentOptions(ctx, memberId).catch(ifRefused(null));
    const chosen = consents.flatMap((c) => { const form = options?.forms.find((f) => f.types.includes(c.key)); return form ? [form] : []; });
    if (chosen.length < consents.length) out.desk = true;
    const keys = [...new Set(chosen.map((f) => f.key))];
    const waiting = options?.waiting.find((w) => keys.includes(w.form_key));
    if (waiting) out.sign_path = (await signInPerson(ctx, waiting.id).catch(ifRefused(null)))?.sign_path ?? null;
    else if (keys.length) out.sign_path = (await sendConsents(ctx, { member_id: memberId, forms: keys, delivery: 'in_person' }).catch(ifRefused(null)))?.sign_path ?? null;
    if (keys.length && !out.sign_path) out.desk = true;
  }
  return out;
}
