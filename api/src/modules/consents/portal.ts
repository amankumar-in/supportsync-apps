// The member app's Consents page: what the member agreed to, until when, the signed copy, and taking it back. The state's
// form is taken back with the state's own form (DHCS 0310); any other consent ends the moment the member says so.
import { randomUUID } from 'node:crypto';
import { query } from '../../db/client.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import { sys } from '../clinical/common.js';
import { ascmiPermissionText, consentStatus, isAscmi, toDay } from '../clinical/rules.js';
import { sendRequest } from '../documents/esign.js';
import { allowed, followUp, logEvent, portalCtx, type View } from '../portal/service.js';
import { agreementOf, agreementText, recordAgreement, withdrawAgreement } from './agreement.js';
import { draftAllowed, getForm, wordingProblem, type FormLanguage } from './forms.js';
import { makeRequest } from './send.js';

type Row = Record<string, unknown>;
export interface MyConsent { id: string; type: string; name: string; status: string; signed_on: string | null; ends_on: string | null; ended_on: string | null; signed_by: string | null; answers: Array<{ question: string; answer: string }>; recipient: string | null; copy_id: string | null; can_stop: 'now' | 'sign' | null; revocation_waiting: boolean }

const own = (view: View) => { if (!view.self) throw notFound('Consent'); };
const canSee = (view: View) => view.self && allowed(view, { scope: 'documents' }).allow;
const ctxOf = (view: View) => portalCtx(view.agency, 'Member (member app)', view.ip, view.member.care_manager_id, ['consent.view', 'consent.edit', 'consent.create', 'member.view', 'signature_request.view', 'signature_request.create', 'document.view', 'document.create']);
const log = (view: View, action: string, detail: Row) => logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action, detail });

export async function myConsents(view: View, language: FormLanguage) {
  if (!canSee(view)) throw notFound('Consent');
  const [rows, names, waiting, agreement] = await Promise.all([
    query<Row>(`select c.*, d.id as copy_id from o_consent c left join o_document d on d.id = c.document_id and d.deleted_at is null where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null and c.signed_on is not null order by c.signed_on desc, c.created_at desc`, [view.agency.id, view.member.id]),
    import('../../platform/engine.js').then(({ picklistOptions }) => picklistOptions(view.agency.id, 'consent_type')).then((o) => new Map(o.map((x) => [x.value, x.label]))),
    query<{ id: string }>(`select payload->>'revokes' as id from o_signature_request where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('sent','viewed','partly_signed') and payload->>'revokes' is not null`, [view.agency.id, view.member.id]),
    agreementOf(view.agency, view.member.id),
  ]);
  const consents: MyConsent[] = rows.filter((r) => r.type !== 'electronic_records').map((r) => {
    const status = consentStatus(r as never, view.today); const live = ['active', 'expiring'].includes(status);
    const choices = (r.choices ?? {}) as Record<string, string>; const type = String(r.type);
    return {
      id: String(r.id), type, name: String(r.title ?? '') || names.get(type) || type, status: live ? 'active' : status, signed_on: toDay(r.signed_on), ends_on: toDay(r.expires_on), ended_on: toDay(r.revocation_effective_on ?? r.superseded_on ?? r.ended_on), signed_by: (r.signer_name as string | null) ?? null,
      answers: Object.entries(choices).map(([k, answer]) => ({ question: isAscmi(type) ? ascmiPermissionText[k as keyof typeof ascmiPermissionText] ?? k : k, answer })), recipient: (r.recipient_name as string | null) ?? null,
      copy_id: (r.copy_id as string | null) ?? null, can_stop: !live || type === 'privacy_notice' ? null : isAscmi(type) ? 'sign' : 'now', revocation_waiting: waiting.some((w) => w.id === r.id),
    };
  });
  const terms = await agreementText(view.agency, view.member as never, language);
  return { consents, electronic: { on: agreement.state === 'given', since: agreement.state === 'given' ? agreement.on : null, terms: terms && { title: terms.title, body: terms.body } } };
}

/** Stops a consent. The state's form comes back as the state's revocation to sign; anything else stops now. */
export async function stopConsent(view: View, id: string, language: FormLanguage): Promise<{ stopped: boolean; sign: boolean }> {
  own(view); if (view.preview) throw badRequest('The preview is read-only.');
  const mine = (await myConsents(view, language)).consents.find((c) => c.id === id);
  if (!mine) throw notFound('Consent');
  if (!mine.can_stop) throw conflict('This consent has already ended.');
  const ctx = ctxOf(view);
  if (mine.can_stop === 'sign') {
    if (mine.revocation_waiting) return { stopped: false, sign: true };
    const form = await getForm(view.agency.id, 'ascmi_revocation');
    const speaks = wordingProblem(form, language, draftAllowed(view.agency, view.member as never)) ? 'english' as const : language;
    const member = await getRecord(ctx, 'member', view.member.id, { audit: false, system: true });
    const request = await makeRequest(ctx, member, form, speaks, [{ kind: 'member', name: String(member._name), member_id: view.member.id, email: (member.email as string | null) ?? null, phone: (member.phone as string | null) ?? null, language: language === 'spanish' ? 'es' : 'en' }], { packet: randomUUID(), position: 1, revokes: id, fromMemberApp: true });
    await sendRequest(ctx, request.id, { quiet: true, inPerson: true });
    await log(view, 'consent_revocation_started', { consent: id });
    return { stopped: false, sign: true };
  }
  await updateRecord(ctx, 'consent', id, sys({ revocation_signed_on: view.today, revocation_received_on: view.today, revocation_method: 'electronic', notes: 'Taken back by the member in the member app.' }), { system: true, reason: 'Taken back in the member app' });
  await log(view, 'consent_stopped', { consent: id });
  await followUp(view, 'Review the consent the member took back', `The member took back a consent on ${view.today}: ${mine.name}. Check what depends on it, such as visits, recordings or records already being shared.`, 'follow_up', `consent_change:${id}`);
  return { stopped: true, sign: false };
}

/** Turns electronic documents on or off for the member. Turning them off never cancels what was already signed. */
export async function setElectronic(view: View, on: boolean, language: FormLanguage): Promise<{ on: boolean }> {
  own(view); if (view.preview) throw badRequest('The preview is read-only.');
  const ctx = ctxOf(view);
  if (on) await recordAgreement(ctx, { memberId: view.member.id, name: view.actorName, language, template: await agreementText(view.agency, view.member as never, language) });
  else if (await withdrawAgreement(ctx, view.member.id, 'Taken back by the member in the member app.')) await followUp(view, 'Send this member paper documents', 'The member turned off electronic documents. Print anything that still needs a signature.', 'follow_up', `consent_change:electronic:${view.member.id}`);
  await log(view, on ? 'electronic_documents_on' : 'electronic_documents_off', {});
  return { on };
}
