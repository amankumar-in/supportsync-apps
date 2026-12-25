// What happens once a form is in: the signature it asks for goes to the one e-signature engine, the people the form names are told, and a named
// approver gets it in their queue. Nothing here signs: a member's or staff signature is always that person's own act.
import { mailIn } from '../messaging/mail.js';
import { holdersOf } from '../../platform/by-role.js';
import { isTrainee } from '../../platform/staff-roles.js';
import { badRequest } from '../../lib/errors.js';
import { onRequestCompleted, onRequestDeclined } from '../documents/sign-events.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { ifRefused, logFailure } from '../../lib/errors.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { allFields, asLang, buildPrintPayload, formWords, evaluateForm, isSignature, testCondition, tr, type FormDefinition, type FormEvaluation, type Lang, isEmpty } from '../clinical/forms-eval.js';
import { createTask, openReview, sysUpdate, todayOf } from '../clinical/common.js';
import { createRequest, placeHelp, requestDetail, saveSetup, sendRequest, startInPerson, suggestSigners, type SignerInput } from '../documents/esign.js';
import { createDocumentFromBuffer } from '../documents/files.js';
import { notifyUsers } from '../scheduling/notify.js';
import { systemCtx } from '../workflow/store.js';
import { filledPdf, signaturePlaces } from './own-pdf.js';
import { rulesOf } from './rules.js';
import { sendToPerson } from '../messaging/send.js';
import { refreshAssignments } from './assign.js';

const signedBy = (def: FormDefinition, evaluation: FormEvaluation) => [...new Set(allFields(def).filter((f) => isSignature(f) && evaluation.visible[f.key] && f.signer !== 'staff').map((f) => f.signer ?? 'member'))];

/** Questions asked for initials, by someone other than staff: each gets its own box on the page to be signed. */
const initialled = (def: FormDefinition, evaluation: FormEvaluation) => allFields(def).filter((f) => f.type === 'initials' && evaluation.visible[f.key] && f.signer !== 'staff');
/** What stands on the page beside that box. The box is found by these words, so they are one short line of their own. */
const INITIALS = { en: 'Initials', es: 'Iniciales' } as const;
const mark = (lang: Lang, n: number) => `${INITIALS[lang === 'es' ? 'es' : 'en']} (${n}):`;

/** The page the signer reads and signs: every question shown with its answer. */
function signingText(def: FormDefinition, response: RecordRow, evaluation: FormEvaluation): string {
  const lang = asLang(response.language);
  const p = buildPrintPayload(def, evaluation, { lang });
  const marks = initialled(def, evaluation).map((f) => f.key);
  return p.pages.flatMap((page) => [...(page.title ? [`## ${page.title}`] : []), ...page.sections.flatMap((s) => [...(s.title ? [`**${s.title}**`] : []), ...(s.description ? [s.description] : []), ...s.rows.filter((r) => marks.includes(r.key) || !['signature', 'initials', 'image', 'divider'].includes(r.kind)).map((r) => (marks.includes(r.key) ? `${r.label}\n\n${mark(lang, marks.indexOf(r.key) + 1)}\n` : ['heading', 'instructions'].includes(r.kind) ? r.label : `${r.label}: ${r.value || formWords(def, lang).notAnswered}`))])]).join('\n\n');
}

/** Initials are asked as initials: a box of that kind beside each such question, for the person who is to give them, next to the signature lines. */
async function placeInitials(ctx: Ctx, requestId: string, response: RecordRow, def: FormDefinition, evaluation: FormEvaluation): Promise<void> {
  const questions = initialled(def, evaluation);
  if (!questions.length) return;
  const lang = asLang(response.language);
  const { signers, fields } = await requestDetail(ctx, requestId);
  const boxes = await Promise.all(questions.map(async (field, i) => {
    const at = (await placeHelp(ctx, requestId, mark(lang, i + 1))).boxes[0];
    const who = signers.find((s) => s.kind === (field.signer ?? 'member'));
    return at && who ? { signer: who.id, type: 'initials' as const, page: at.page, x: at.x, y: Math.max(0, at.y - 0.008), w: 0.14, h: 0.028, required: true } : null;
  }));
  await saveSetup(ctx, requestId, { fields: [...fields.map((f) => ({ signer: f.signer_id, type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, required: f.required, label: f.label, choice: f.choice, name: f.name, props: f.props })), ...boxes.filter((b) => b !== null)] });
}

async function onOwnPdf(ctx: Ctx, response: RecordRow, def: FormDefinition, evaluation: FormEvaluation, signers: SignerInput[]) {
  const asked = allFields(def).filter((f) => isSignature(f) && evaluation.visible[f.key] && f.signer !== 'staff');
  const map = rulesOf(await getRecord(ctx, 'form_definition', String(response.form_id), { system: true })).pdf;
  const places = signaturePlaces(map, asked); if (!places) return null;
  // Made as the system: whoever completes the form may not read every answer, and the signer must see what they sign.
  const filled = await filledPdf(await systemCtx(ctx.agency.id), response.id); if (!filled) return null;
  const title = tr(def.title, asLang(response.language)) || String(response.form_name);
  const episode = (response.episode_id as string | null) ?? null;
  const document = await createDocumentFromBuffer(ctx, filled.bytes, { name: `${title} ${response.number}.pdf`, mime: 'application/pdf', category: 'consent', kind: 'generated', source: 'system', memberId: String(response.member_id), links: [{ object: 'form_response', recordId: response.id }, ...(episode ? [{ object: 'episode', recordId: episode }] : [])], documentDate: String(response.administered_on ?? todayOf(ctx)).slice(0, 10), sensitive: filled.sensitive });
  const made = await createRequest(ctx, { title, documentId: document.id, memberId: String(response.member_id), episodeId: episode, object: 'form_response', recordId: response.id, signers, payload: { kind: 'form_response' } }).catch((e) => ifRefused(null)(e));
  if (!made) return null;
  const people = (await requestDetail(ctx, made.id)).signers;
  await saveSetup(ctx, made.id, { fields: places.map((p) => ({ signer: people.find((s) => s.kind === p.signer)!.id, type: p.type, page: p.page!, x: p.x ?? 0, y: p.y ?? 0, w: p.w ?? 0.3, h: p.h ?? 0.04, required: true })) });
  return made;
}

async function askSignature(ctx: Ctx, response: RecordRow, def: FormDefinition, evaluation: FormEvaluation): Promise<RecordRow> {
  const wanted = signedBy(def, evaluation);
  if (!wanted.length || response.signature_request_id) return response;
  const may = (await suggestSigners(ctx, String(response.member_id))).signers.filter((s) => !s.blocked);
  const signers = wanted.map((kind) => may.find((s) => s.kind === kind)).filter(Boolean) as unknown as SignerInput[];
  // On the agency's own PDF, when every signature has its place there: the signer reads and signs that page, and the signed copy is that PDF.
  const own = signers.length === wanted.length ? await onOwnPdf(ctx, response, def, evaluation, signers) : null;
  const made = own ?? (signers.length !== wanted.length ? null : await createRequest(ctx, {
    // The signer reads this among their to-dos, in the language of the page they sign.
    title: tr(def.title, asLang(response.language)) || String(response.form_name), memberId: String(response.member_id), episodeId: (response.episode_id as string | null) ?? null, object: 'form_response', recordId: response.id, signers, payload: { kind: 'form_response' },
    text: { title: tr(def.title, asLang(response.language)) || String(response.form_name), body: signingText(def, response, evaluation), footer: `${response.number}, version ${response.version}`, category: 'consent', language: response.language === 'es' ? 'es' : 'en' },
  }).catch((e) => ifRefused(null)(e)));
  if (made && !own) await placeInitials(ctx, made.id, response, def, evaluation);
  // The page to be signed holds every answer. One marked restricted makes the file restricted, and the signed copy takes that from it.
  if (made && allFields(def).some((f) => f.sensitive && !isEmpty(evaluation.values[f.key]))) await query(`update o_document set sensitive = true where id = $1 and agency_id = $2`, [made.document_id, ctx.agency.id]);
  // A signature that cannot be asked for is work for a person, never a form that quietly counts as signed.
  if (!made) await createTask(ctx, { subject: 'Get the form signed', short: 'Get the form signed', lines: [['Form', String(response.number)]], assignee_id: String(response.created_by), member_id: String(response.member_id), episode_id: (response.episode_id as string | null) ?? null, type: 'follow_up', priority: 'high', due_date: todayOf(ctx), source: 'Form signature', source_key: `form_response:${response.id}:sign` });
  return sysUpdate(ctx, 'form_response', response.id, { signature_status: 'waiting', signature_request_id: made?.id ?? null });
}

export async function afterComplete(ctx: Ctx, response: RecordRow, def: FormDefinition, evaluation: FormEvaluation): Promise<RecordRow> {
  let saved = await askSignature(ctx, response, def, evaluation);
  const form = await getRecord(ctx, 'form_definition', String(response.form_id), { system: true });
  const rules = rulesOf(form);
  const usersOf = async (w: { user_id?: string; role?: string }) => (w.user_id ? [w.user_id] : (await holdersOf(ctx.agency.id, w.role ?? '')).map((r) => r.user_id));
  const scope = { answers: evaluation.values, scores: evaluation.scores, ctx: {}, today: todayOf(ctx) };
  const told: string[] = [];
  for (const rule of rules.notify ?? []) if (testCondition(rule.when, scope)) told.push(...(await usersOf(rule)));
  // Notices carry no name and no answer: the form is opened after signing in.
  await notifyUsers(ctx.agency.id, [...new Set(told)].filter((u) => u !== ctx.user.id), { kind: 'action', title: 'Form submitted', body: 'Open it to see the answers.', link: `/forms/responses/${response.id}` });
  // Every form a trainee completes waits for the supervisor of record, whoever approves this form otherwise.
  const trainee = isTrainee(ctx);
  if (rules.approver || trainee) {
    const reviewer = trainee ? null : (await usersOf(rules.approver ?? {})).find((u) => u !== ctx.user.id);
    if (reviewer || trainee) {
      await openReview(ctx, { type: response.category === 'assessment' ? 'assessment' : 'other', object: 'form_response', record_id: response.id, summary: `${response.form_name} ${response.number}`, member_id: String(response.member_id), episode_id: response.episode_id as string | null, reviewer_id: reviewer });
      saved = await sysUpdate(ctx, 'form_response', response.id, { review_status: 'pending', reviewed_by: null, reviewed_at: null, review_comment: null });
    }
  }
  await refreshAssignments(ctx, String(response.member_id));
  return saved;
}

/** The same, for a form the member sent in: done in the name of the person who started it, and the signing page is handed back to the member. */
export async function afterMember(agencyId: string, responseId: string, def: FormDefinition, evaluation: FormEvaluation, /** On the member website the signer signs on their own sign-in; a link has only the signing page itself to give. */ website = false): Promise<{ sign: string | null; request: string | null }> {
  const system = await systemCtx(agencyId);
  const response = await getRecord(system, 'form_response', responseId, { system: true });
  // In the name of the person who started the form, so that a signature request has someone who asked for it.
  const [who] = await query<{ id: string; name: string; email: string }>(`select id, name, email from "user" where id = $1`, [response.created_by]);
  const ctx = who ? { ...system, user: who } : system;
  // An alert does not wait for someone to check the answers: its task is there the moment the member sends the form.
  const { raiseFollowUps } = await import('../clinical/forms.js');
  await raiseFollowUps(ctx, response, evaluation, String(response.created_by)).catch(logFailure('The follow-up for a member’s form was not created'));
  const saved = await afterComplete(ctx, response, def, evaluateForm(def, evaluation.values, { today: todayOf(ctx) }));
  await receipt(ctx, saved).catch(logFailure('The receipt for a member’s form was not sent'));
  if (!saved.signature_request_id) return { sign: null, request: null };
  const request = String(saved.signature_request_id);
  // Sent either way, so that it is among the signer's to-dos even when it was a helper who sent the form in.
  if (website) { await sendForSigning(ctx, request).catch(logFailure('A form could not be sent for signature')); return { sign: null, request }; }
  return { sign: await signNow(ctx, request, 'member').catch((e) => (logFailure('The member’s signing page could not be opened')(e), null)), request };
}

/** "We received your form": no answer, no score and not the form's name, which alone can say something about health. */
async function receipt(ctx: Ctx, response: RecordRow): Promise<void> {
  const form = await getRecord(ctx, 'form_definition', String(response.form_id), { system: true });
  if (!rulesOf(form).receipt) return;
  await sendToPerson({
    agencyId: ctx.agency.id, userId: ctx.user.id, to: { memberId: String(response.member_id) }, channel: 'either', use: 'form_received', key: `form_receipt:${response.id}`,
    subject: { en: `${ctx.agency.name} received your form`, es: `${ctx.agency.name} recibió su formulario` },
    words: { en: `${ctx.agency.name} received your form. You do not need to do anything else.`, es: `${ctx.agency.name} recibió su formulario. No tiene que hacer nada más.` },
    mail: { en: mailIn('en', 'We received your form', `Thank you. ${ctx.agency.name} received your form, and there is nothing else you need to do.`), es: mailIn('es', 'Recibimos su formulario', `Gracias. ${ctx.agency.name} recibió su formulario. No tiene que hacer nada más.`) },
    about: { object: 'form_response', id: response.id },
  });
}

/** A request still in draft goes out. A member who takes paper still gets it, to be printed and recorded; nothing opens on a screen. */
async function sendForSigning(ctx: Ctx, requestId: string): Promise<void> {
  const [request] = await query<{ status: string }>(`select status from o_signature_request where agency_id = $1 and id = $2`, [ctx.agency.id, requestId]);
  if (request?.status === 'draft') await sendRequest(ctx, requestId, { inPerson: true }).catch(async (error: unknown) => { if ((error as { code?: string }).code === 'paper_only') await sendRequest(ctx, requestId, { paper: true }); throw error; });
}

/** Puts the signing page in front of the signer: on the member's own session, or on a device a staff member hands over. */
export async function signNow(ctx: Ctx, requestId: string, kind: 'member' | 'helper'): Promise<string> {
  await sendForSigning(ctx, requestId);
  // The person asked for, while they still have to sign; after that, whoever is next. A second signer is reached by the same button.
  const [signer] = await query<{ id: string }>(`select id from sig_signer where agency_id = $1 and request_id = $2 and status not in ('signed', 'skipped') order by (kind = $3) desc, position limit 1`, [ctx.agency.id, requestId, kind]);
  if (!signer) throw badRequest('Everyone has signed this form.');
  return (await startInPerson(ctx, requestId, signer.id)).url;
}

const ours = (request: RecordRow) => (request.payload as { kind?: string } | null)?.kind === 'form_response' && request.related_id;
onRequestCompleted(async (ctx, request) => {
  if (!ours(request)) return;
  await sysUpdate(ctx, 'form_response', String(request.related_id), { signature_status: 'signed' });
  await query(`update o_task set status = 'completed', completed_at = $3 where agency_id = $1 and source_key = $2 and status = 'open'`, [ctx.agency.id, `form_response:${String(request.related_id)}:sign`, now()]);
  const r = await getRecord(ctx, 'form_response', String(request.related_id), { system: true });
  await refreshAssignments(ctx, String(r.member_id));
});
onRequestDeclined(async (ctx, request) => {
  if (!ours(request)) return;
  await sysUpdate(ctx, 'form_response', String(request.related_id), { signature_status: 'declined' });
  await createTask(ctx, { subject: `Find out why the signature was declined (${tr(String(request.title))})`, short: 'Ask about the signature', assignee_id: request.owner_id as string | null, member_id: request.member_id as string | null, episode_id: request.episode_id as string | null, type: 'follow_up', priority: 'high', due_date: todayOf(ctx), source: 'Form signature', source_key: `form_response:${String(request.related_id)}:declined`, words: true });
});
