// The member app's Consents page: what the member agreed to, until when, the signed copy, and taking it back. The state's
// form is taken back with the state's own form (DHCS 0310); any other consent ends the moment the member says so.
import { OWN_SUD_CONSENT } from '../documents/minor-rules.js';
import { verifyPassword } from 'better-auth/crypto';
import { randomUUID } from 'node:crypto';
import { query, queryAs } from '../../db/client.js';
import { badRequest, conflict, fieldError, notFound } from '../../lib/errors.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import { sys } from '../clinical/common.js';
import { consentInForce } from '../clinical/consents.js';
import { ascmiPermissionText, consentStatus, isAscmi, toDay } from '../clinical/rules.js';
import { sendRequest } from '../documents/esign.js';
import { allowed, followUp, logEvent, portalCtx, type View } from '../portal/service.js';
import { agreementOf, agreementText, recordAgreement, withdrawAgreement } from './agreement.js';
import { allForms, draftAllowed, formTexts, getForm, wordingProblem, type ConsentForm, type FormLanguage } from './forms.js';
import { makeRequest } from './send.js';
import { CONSENT_NAMES_ES } from './standard.js';

type Row = Record<string, unknown>;
export interface MyConsent { id: string; type: string; name: string; status: string; signed_on: string | null; ends_on: string | null; ended_on: string | null; signed_by: string | null; answers: Array<{ question: string; answer: string }>; recipient: string | null; copy_id: string | null; can_stop: 'now' | 'sign' | null; revocation_waiting: boolean; /** False when the form has no approved Spanish and is shown in English. */ translated: boolean }

const SIX_POINTS: Record<FormLanguage, { title: string; body: string }> = {
  english: { title: 'Signing on a screen instead of paper', body: [
    'You can have paper instead. You do not have to sign on a screen. You can ask for a paper copy to sign by hand.',
    'You can change your mind. You can take back this agreement later. Ask the agency whether any conditions or fees apply. Documents you already signed stay signed.',
    'What you are agreeing to. You agree to read and sign documents from this agency on a screen, until you take this back.',
    'How to take it back or update your details. Turn it off here, under Consents, or tell the agency. Also tell them if your email address or phone number changes.',
    'How to get a paper copy. Ask the agency for a paper copy of anything you sign here. Ask them whether there is a fee.',
    'What you need. A phone, tablet or computer with a current web browser and an internet connection. To keep a copy you need to be able to open or print a PDF file.',
  ].join('\n\n') },
  spanish: { title: 'Firmar en pantalla en lugar de papel', body: [
    'Puede usar papel. No tiene que firmar en pantalla. Puede pedir una copia en papel para firmar a mano.',
    'Puede cambiar de opinión. Puede retirar este acuerdo más adelante. Pregunte a la agencia si hay condiciones o cargos. Los documentos que ya firmó siguen firmados.',
    'Lo que usted acepta. Usted acepta leer y firmar en pantalla los documentos de esta agencia, hasta que retire este acuerdo.',
    'Cómo retirarlo o actualizar sus datos. Desactívelo aquí, en Consentimientos, o avise a la agencia. Avise también si cambia su correo electrónico o su número de teléfono.',
    'Cómo obtener una copia en papel. Pida a la agencia una copia en papel de lo que firme aquí. Pregunte si hay algún cargo.',
    'Lo que necesita. Un teléfono, tableta o computadora con un navegador actualizado y conexión a internet. Para guardar una copia debe poder abrir o imprimir un archivo PDF.',
  ].join('\n\n') },
};

const own = (view: View) => { if (!view.self) throw notFound('Consent'); };
const canSee = (view: View) => view.self && allowed(view, { scope: 'documents' }).allow;
const ctxOf = (view: View) => portalCtx(view.agency, 'Member (member website)', view.ip, view.member.care_manager_id, ['consent.view', 'consent.edit', 'consent.create', 'member.view', 'signature_request.view', 'signature_request.create', 'document.view', 'document.create']);
const log = (view: View, action: string, detail: Row) => logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action, detail });

export async function myConsents(view: View, language: FormLanguage) {
  if (!canSee(view)) throw notFound('Consent');
  const [rows, names, waiting, agreement, forms] = await Promise.all([
    query<Row>(`select c.*, d.id as copy_id from o_consent c left join o_document d on d.id = c.document_id and d.deleted_at is null where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null and c.signed_on is not null order by c.signed_on desc, c.created_at desc`, [view.agency.id, view.member.id]),
    import('../../platform/engine.js').then(({ picklistOptions }) => picklistOptions(view.agency.id, 'consent_type')).then((o) => new Map(o.map((x) => [x.value, x.label]))),
    query<{ id: string }>(`select payload->>'revokes' as id from o_signature_request where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('sent','viewed','partly_signed') and payload->>'revokes' is not null`, [view.agency.id, view.member.id]),
    agreementOf(view.agency, view.member.id), allForms(view.agency.id),
  ]);
  const draftOk = draftAllowed(view.agency, view.member as never);
  const consents: MyConsent[] = rows.filter((r) => r.type !== 'electronic_records').map((r) => {
    const status = consentStatus(r as never, view.today); const live = ['active', 'expiring'].includes(status);
    const choices = (r.choices ?? {}) as Record<string, string>; const type = String(r.type);
    const form = forms.find((f) => (isAscmi(type) ? f.key === type : f.template_id !== null && f.template_id === r.template_id));
    if (type === OWN_SUD_CONSENT) return { id: String(r.id), type, name: language === 'spanish' ? 'Su propio permiso sobre información de uso de sustancias' : 'Your own permission about substance use information', status: live ? 'active' : status, signed_on: toDay(r.signed_on), ends_on: toDay(r.expires_on), ended_on: toDay(r.revocation_effective_on ?? r.superseded_on ?? r.ended_on), signed_by: (r.signer_name as string | null) ?? null,
      answers: [{ question: ascmiPermissionText.SUD_PART2!, answer: choices.SUD_PART2 ?? '' }], translated: language === 'english', recipient: null, copy_id: (r.copy_id as string | null) ?? null, can_stop: live ? 'now' as const : null, revocation_waiting: false };
    const words = form && !wordingProblem(form, language, draftOk) ? formTexts(form, language) : null; const several = form?.questions.some((q) => q.consent_type);
    const spanishName = (!several && words?.texts.title) || CONSENT_NAMES_ES[type];
    return {
      id: String(r.id), type, name: (language === 'spanish' ? spanishName : null) || (several ? null : String(r.title ?? '')) || names.get(type) || type, status: live ? 'active' : status, signed_on: toDay(r.signed_on), ends_on: toDay(r.expires_on), ended_on: toDay(r.revocation_effective_on ?? r.superseded_on ?? r.ended_on), signed_by: (r.signer_name as string | null) ?? null,
      answers: Object.entries(choices).map(([k, answer]) => {
        const index = form?.questions.findIndex((q) => (isAscmi(type) ? q.key === k : q.text === k)) ?? -1; const said = words?.questions[index];
        return { question: said?.text ?? (isAscmi(type) ? ascmiPermissionText[k as keyof typeof ascmiPermissionText] ?? k : k), answer: said?.answers[form!.questions[index]!.answers.indexOf(answer)] ?? answer };
      }), translated: language === 'english' || Boolean(spanishName && (words || !Object.keys(choices).length)), recipient: (r.recipient_name as string | null) ?? null,
      copy_id: (r.copy_id as string | null) ?? null, can_stop: !live || type === 'privacy_notice' ? null : isAscmi(type) ? 'sign' : 'now', revocation_waiting: waiting.some((w) => w.id === r.id),
    };
  });
  // Somebody who took the agreement back must be able to give it again, so without the agency's own approved wording the product's six points are shown.
  const terms = await agreementText(view.agency, view.member as never, language) ?? (agreement.state === 'withdrawn' ? SIX_POINTS[language] : null);
  return { consents, electronic: { on: agreement.state === 'given', since: agreement.state === 'given' ? agreement.on : null, terms: terms && { title: terms.title, body: terms.body } } };
}

/** A form the member opens from the member app and signs there and then. */
async function startForMember(view: View, form: ConsentForm, words: FormLanguage, reads: FormLanguage, more: { revokes?: string } = {}) {
  const ctx = ctxOf(view); const member = await getRecord(ctx, 'member', view.member.id, { audit: false, system: true });
  const request = await makeRequest(ctx, member, form, words, [{ kind: 'member', name: String(member._name), member_id: view.member.id, email: (member.email as string | null) ?? null, phone: (member.phone as string | null) ?? null, language: reads === 'spanish' ? 'es' : 'en' }], { packet: randomUUID(), position: 1, fromMemberApp: true, ...more });
  await sendRequest(ctx, request.id, { quiet: true, inPerson: true }).catch(async (error: unknown) => {
    if ((error as { code?: string }).code !== 'paper_only') throw error;
    await sendRequest(ctx, request.id, { paper: true });
    await followUp(view, 'Give this member a paper form to sign', 'They started a form on the member website, and they take documents on paper.', 'follow_up', `consent_paper:${request.id}`);
    throw conflict('You asked for paper, so this cannot be signed on a screen. We will give you a paper copy to sign.');
  });
  return request;
}

export type VisitConsent = 'telehealth_video' | 'telehealth_audio' | 'text_messaging';
/** The form a member can sign before a video or phone visit, with the language it can be given in. Null when the consent is on
 *  file, or when the agency has no usable wording: staff then ask for it at the start of the visit. */
export async function visitConsentForm(view: View, type: VisitConsent, language: FormLanguage): Promise<{ form: ConsentForm; language: FormLanguage } | null> {
  if (!view.self || await consentInForce(view.agency.id, view.member.id, type, view.today)) return null;
  const draftOk = draftAllowed(view.agency, view.member as never);
  for (const form of await allForms(view.agency.id)) {
    if (form.state || !(form.questions.some((q) => q.consent_type) ? form.questions.some((q) => q.consent_type === type) : form.consent_type === type)) continue;
    const speaks = ([language, 'english'] as const).find((l) => !wordingProblem(form, l, draftOk));
    if (speaks) return { form, language: speaks };
  }
  return null;
}
/** Opens that form for the member: the one staff already sent, or a new one. */
export async function startVisitConsent(view: View, type: VisitConsent, language: FormLanguage): Promise<string> {
  own(view); if (view.preview) throw badRequest('The preview is read-only.');
  const found = await visitConsentForm(view, type, language);
  if (!found) throw conflict('This consent is already on file.');
  const [open] = await query<{ id: string }>(`select id from o_signature_request where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('sent','viewed','partly_signed') and payload->>'form_key' = $3 order by created_at desc limit 1`, [view.agency.id, view.member.id, found.form.key]);
  if (open) return open.id;
  const request = await startForMember(view, found.form, found.language, language);
  await log(view, 'visit_consent_started', { type });
  return request.id;
}

/** Stops a consent. The state's form comes back as the state's revocation to sign; anything else stops now. */
export async function stopConsent(view: View, id: string, language: FormLanguage): Promise<{ stopped: boolean; sign: boolean; request_id?: string }> {
  own(view); if (view.preview) throw badRequest('The preview is read-only.');
  const mine = (await myConsents(view, language)).consents.find((c) => c.id === id);
  if (!mine) throw notFound('Consent');
  if (!mine.can_stop) throw conflict('This consent has already ended.');
  const ctx = ctxOf(view);
  if (mine.can_stop === 'sign') {
    if (mine.revocation_waiting) {
      const [open] = await query<{ id: string }>(`select id from o_signature_request where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('sent','viewed','partly_signed') and payload->>'revokes' = $3 order by created_at desc limit 1`, [view.agency.id, view.member.id, id]);
      return { stopped: false, sign: true, request_id: open?.id };
    }
    const form = await getForm(view.agency.id, 'ascmi_revocation');
    const speaks = wordingProblem(form, language, draftAllowed(view.agency, view.member as never)) ? 'english' as const : language;
    const request = await startForMember(view, form, speaks, language, { revokes: id });
    await log(view, 'consent_revocation_started', { consent: id });
    return { stopped: false, sign: true, request_id: request.id };
  }
  await updateRecord(ctx, 'consent', id, sys({ revocation_signed_on: view.today, revocation_received_on: view.today, revocation_method: 'electronic', notes: 'Taken back by the member in the member website.' }), { system: true, reason: 'Taken back in the member website' });
  await log(view, 'consent_stopped', { consent: id });
  await followUp(view, 'Review the consent the member took back', `The member took back a consent on ${view.today}: ${mine.name}. Check what depends on it, such as visits, recordings or records already being shared.`, 'follow_up', `consent_change:${id}`);
  return { stopped: true, sign: false };
}

/** Turns electronic documents on or off for the member. Turning them off never cancels what was already signed. */
export async function setElectronic(view: View, on: boolean, language: FormLanguage, password?: string): Promise<{ on: boolean }> {
  own(view); if (view.preview) throw badRequest('The preview is read-only.');
  // Taking the agreement back asks for the password again, so that a phone left signed in cannot do it (PORT-119).
  if (!on) {
    const [account] = view.account ? await queryAs<{ password: string | null }>('member-website', `select password from account where user_id = $1 and password is not null limit 1`, [view.account.user_id]) : [];
    if (!password) throw fieldError('password', 'Enter your password to switch to paper.');
    if (!account?.password || !await verifyPassword({ hash: account.password, password })) throw fieldError('password', 'That password does not match.');
  }
  const ctx = ctxOf(view);
  if (on) await recordAgreement(ctx, { memberId: view.member.id, name: view.actorName, language, template: await agreementText(view.agency, view.member as never, language) });
  else if (await withdrawAgreement(ctx, view.member.id, 'Taken back by the member in the member website.')) await followUp(view, 'Send this member paper documents', 'The member turned off electronic documents. Print anything that still needs a signature.', 'follow_up', `consent_change:electronic:${view.member.id}`);
  await log(view, on ? 'electronic_documents_on' : 'electronic_documents_off', {});
  return { on };
}
