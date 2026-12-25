// What happens around a request once it exists (FORM-199, 204, 214, 217, 220, 224, 230): correcting and handing over, the signer's
// questions and attachments, staff's own saved signature, offering answers back to the record, sending one template to many people,
// a link that makes a new request for each person, and reports. Precedent: DocuSign "Correct", PowerForms, bulk send and reports.
import { keepFile } from '../../platform/kept-files.js';
import { count } from '../../lib/words.js';
import { settingWords } from '../../lib/words.js';
import { messagingSettings } from '../messaging/settings.js';
import { createHash, randomBytes } from 'node:crypto';
import { query, queryAs } from '../../db/client.js';
import { enterAgency, enterTagsBy } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, forbidden, ifMissing, notFound } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord, listRecords, openSql, updateRecord } from '../../platform/engine.js';
import { closeTask, createTask } from '../clinical/common.js';
import { notifyUsers } from '../scheduling/notify.js';
import {
  canPassOn, checkFields, createRequest, DEFAULT_SETTINGS, documentSettings, getRequest, issueToken, loadFields, loadSigners, notifySigner, PAPER_ONLY, paperOnly, pngFrom, presetFields, publicContext, record, sendRequest, signs,
  suggestSigners, systemCtx, tellSender, turns, type DocumentSettings, type FieldInput, type RequestRow,
} from './esign.js';
import { createDocumentFromBuffer, getDocument, todayIn } from './files.js';
import { signablePdf } from './esign.js';
import { internal } from './internal.js';
import { checkWording } from './sign-wording.js';
import { identityProblem, setAccessCode, type IdentityCheck } from './sign-identity.js';
import { isEditorNow } from './sign-path.js';
import { pageSizes } from './pdf.js';
import { activeSigners } from './signing.js';
import { assertClean, readBlob, sha256Of } from './storage.js';
import { fieldsUsed } from './template.js';
import { getTemplate } from './templates.js';

const manage = (ctx: Ctx) => { if (!ctx.can('signature_request.edit') && !ctx.can('signature_request.create')) throw forbidden(); };
const OPEN = ['sent', 'viewed', 'partly_signed'];
const by = (ctx: Ctx) => ({ by: ctx.user.id, by_name: ctx.user.name });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------- Settings ----------

export async function saveSigningSettings(ctx: Ctx, input: Partial<DocumentSettings>): Promise<DocumentSettings> {
  if (!ctx.can('setup.customize')) throw forbidden('Your role does not allow you to change signing settings.');
  const before = documentSettings(ctx.agency); const next = { ...DEFAULT_SETTINGS, ...before, ...input, ...(input.wording ? { wording: checkWording(input.wording, before.wording) } : {}) };
  // Verbal consent stays off until someone records where the plans' acceptance of it is written down.
  await query(`update agency set settings = jsonb_set(settings, '{documents}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Changed signing settings: ${settingWords(Object.keys(input))}`, ip: ctx.ip });
  return next;
}

// ---------- Correcting ----------

async function unsigned(ctx: Ctx, id: string, signerId: string) {
  const request = await getRequest(ctx, id);
  if (!await isEditorNow(ctx, request)) manage(ctx);
  if (!OPEN.includes(request.status)) throw badRequest(request.status === 'draft' ? 'This request has not been sent. Edit the draft.' : 'This request is closed.');
  const signers = await loadSigners(ctx.agency.id, id);
  const signer = signers.find((s) => s.id === signerId);
  if (!signer) throw notFound('Recipient');
  if (signer.status === 'signed') throw badRequest(`${signer.name} already signed, so their part cannot be changed.`);
  return { request, signers, signer };
}

export interface Correction { name?: string; email?: string | null; phone?: string | null; language?: 'en' | 'es'; message?: string | null; identity?: IdentityCheck; access_code?: string | null }
/** Changes who or where for someone who has not signed. Their old link stops working and, on their turn, a new one is sent. */
export async function correctSigner(ctx: Ctx, id: string, signerId: string, input: Correction) {
  const { request, signers, signer } = await unsigned(ctx, id, signerId);
  if (input.name !== undefined && !input.name.trim()) throw fieldError('name', 'Name is required.');
  if (input.name !== undefined && input.name.trim() !== signer.name && signer.kind !== 'outside') throw fieldError('name', 'The name comes from their record. Correct it there, or void this request and send a new one.');
  if (input.email && !EMAIL.test(input.email.trim())) throw fieldError('email', 'Enter a valid email address.');
  const wanted = input.identity === undefined ? signer.identity_check : signer.kind === 'staff' || signer.role === 'in_person' ? 'none' : input.identity === 'dob_phone' && signer.kind !== 'member' ? 'code' : input.identity;
  const next = {
    name: input.name?.trim() ?? signer.name, email: input.email === undefined ? signer.email : input.email?.trim().toLowerCase() || null, phone: input.phone === undefined ? signer.phone : input.phone?.trim() || null,
    language: input.language ?? signer.language, message: input.message === undefined ? signer.message : input.message?.trim() || null, identity_check: wanted,
  };
  if (input.access_code?.trim()) { await setAccessCode(signerId, next.name, input.access_code); signer.access_hash = 'set'; }
  if (wanted !== 'none') { const why = await identityProblem(ctx, { ...signer, ...next }, wanted, null); if (why) throw badRequest(why); }
  const changed: string[] = (Object.keys(next) as Array<keyof typeof next>).filter((k) => String(next[k] ?? '') !== String(signer[k] ?? ''));
  if (input.access_code?.trim()) changed.push('access_code');
  if (!changed.length) return { signer_id: signerId, url: null, delivered: false };
  await query(`update sig_signer set name = $2, email = $3, phone = $4, language = $5, message = $6, identity_check = $7, token_hash = null, identity_verified_at = null, identity_attempts = 0, not_sent = null where id = $1`, [signerId, next.name, next.email, next.phone, next.language, next.message, next.identity_check]);
  await query(`delete from sig_code where signer_id = $1`, [signerId]);
  await record(ctx.agency.id, id, signerId, 'corrected', { ...by(ctx), changed });
  if (!activeSigners(turns(signers), request.order_mode).includes(signerId)) return { signer_id: signerId, url: null, delivered: false };
  return notifySigner(ctx, request, { ...signer, ...next, token_hash: null });
}

/** Moves or replaces the boxes of people who have not signed yet. What somebody already signed stays as it is. */
export async function correctFields(ctx: Ctx, id: string, fields: FieldInput[]): Promise<void> {
  const request = await getRequest(ctx, id); const editing = await isEditorNow(ctx, request);
  if (!editing) manage(ctx);
  if (!OPEN.includes(request.status)) throw badRequest('Only a request that is waiting for signatures can be corrected.');
  const signers = await loadSigners(ctx.agency.id, id);
  const open = new Map(signers.filter((s) => s.status !== 'signed' && s.status !== 'skipped').map((s) => [s.id, s]));
  const pages = (await pageSizes(await readBlob(ctx.agency.id, String(request.source_sha256)))).length;
  checkFields(pages, fields, (signer) => open.get(String(signer))?.role);
  // Somebody who waits for an answer keeps waiting for the same one.
  const kept = (await loadFields(ctx.agency.id, id)).filter((f) => !open.has(f.signer_id));
  for (const s of open.values()) if (s.only_when && ![...fields, ...kept].some((f) => f.name?.trim() === s.only_when!.field)) throw badRequest(`${s.name} is asked only for an answer in the field “${s.only_when.field}”, so that field has to stay.`);
  // An editor saves as they go; what is missing is asked for when they pass the request on.
  if (!editing) for (const s of open.values()) if (signs(s.role) && !fields.some((f) => String(f.signer) === s.id && f.type === 'signature')) throw badRequest(`Place a signature box for ${s.name}.`);
  await query(`delete from sig_field where agency_id = $1 and request_id = $2 and signer_id = any($3::uuid[])`, [ctx.agency.id, id, [...open.keys()]]);
  for (const f of fields) await query(`insert into sig_field (agency_id, request_id, signer_id, type, page, x, y, w, h, required, label, choice, name, props) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [ctx.agency.id, id, String(f.signer), f.type, f.page, f.x, f.y, f.w, f.h, f.required !== false, f.label?.trim() || null, f.choice?.trim() || null, f.name?.trim() || null, f.props && Object.keys(f.props).length ? JSON.stringify(f.props) : null]);
  await presetFields(ctx, request, (await loadFields(ctx.agency.id, id)).filter((f) => open.has(f.signer_id)));
  await record(ctx.agency.id, id, null, 'corrected', { ...by(ctx), changed: ['fields'] });
}

/**
 * Puts another file in place of the one that is out for signature, while nobody has signed. The people, their links and the boxes stay;
 * a box on a page the new file does not have moves to its last page. Not for text the product wrote (a template or a consent): that wording is approved as it stands.
 */
export async function replaceDocument(ctx: Ctx, id: string, documentId: string): Promise<{ moved: number }> {
  manage(ctx);
  const request = await getRequest(ctx, id);
  if (!OPEN.includes(request.status)) throw badRequest('Only a request that is waiting for signatures can be corrected.');
  if (request.template_id || (request.payload as { kind?: string } | null)?.kind || (request.explanation as { words?: unknown } | null)?.words) throw badRequest('This document was written by SupportSync. To change its words, void this request and send a new one.');
  const signers = await loadSigners(ctx.agency.id, id);
  if (signers.some((s) => s.status === 'signed')) throw badRequest('Somebody has signed this file. Void this request and send a new one.');
  const original = await getDocument(ctx, documentId);
  if (original.kind === 'form_draft') throw badRequest('This is a draft nobody has checked yet. Finish the form before sending it for signature.');
  if (original.kind === 'signed') throw badRequest('This is already a signed copy.');
  if (request.member_id && original.member_id && original.member_id !== request.member_id) throw fieldError('document_id', 'This file belongs to another member.');
  const document = await signablePdf(ctx, original);
  if (document.id === request.document_id && document.sha256 === request.source_sha256) throw fieldError('document_id', 'This is the file that is already out.');
  const pages = (await pageSizes(await readBlob(ctx.agency.id, document.sha256))).length;
  const moved = await query(`update sig_field set page = $3 where agency_id = $1 and request_id = $2 and page > $3 returning id`, [ctx.agency.id, id, pages]);
  await query(`update o_document set signature_status = null where id = $1 and agency_id = $2 and signature_status in ('out', 'draft')`, [request.document_id, ctx.agency.id]);
  await query(`update o_document set signature_status = 'out' where id = $1 and agency_id = $2`, [document.id, ctx.agency.id]);
  await updateRecord(ctx, 'signature_request', id, internal({ document_id: document.id, source_sha256: document.sha256, parts: null, explanation: null, status: 'sent' }), { system: true });
  // What was read before is not what is there now: everybody reads it again.
  await query(`update sig_signer set status = 'waiting', viewed_at = null where agency_id = $1 and request_id = $2 and status = 'viewed'`, [ctx.agency.id, id]);
  await record(ctx.agency.id, id, null, 'corrected', { ...by(ctx), changed: ['document'], document_sha256: document.sha256, replaced_sha256: request.source_sha256 });
  return { moved: moved.length };
}

/** Another staff member takes over: they get the notices and reminders from now on. */
export async function transferRequest(ctx: Ctx, id: string, userId: string): Promise<void> {
  manage(ctx);
  const request = await getRequest(ctx, id);
  const [to] = await query<{ name: string }>(`select u.name from staff_account m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agency.id, userId]);
  if (!to) throw fieldError('user_id', 'Select a staff member of this agency.');
  await updateRecord(ctx, 'signature_request', request.id, internal({ owner_id: userId }), { system: true });
  await record(ctx.agency.id, id, null, 'transferred', { ...by(ctx), to: userId, to_name: to.name });
  await notifyUsers(ctx.agency.id, [userId], { kind: 'action', title: 'A signature request was handed to you', body: `Request ${request.number}`, link: `/documents/signing/${id}` });
}

/** A signer who is not the member or a helper may name another person to sign instead, when the sender allows it. Never on a consent or release. */
export async function publicPassOn(token: string, input: { name: string; email: string }, ip: string) {
  const { signer, request, agency } = await publicContext(token);
  if (!canPassOn(request, signer)) throw forbidden('This document cannot be passed to another person. Call the person who sent it.');
  const name = input.name.trim(); const email = input.email.trim().toLowerCase();
  if (name.length < 2) throw fieldError('name', 'Name is required.');
  if (!EMAIL.test(email)) throw fieldError('email', 'Enter a valid email address.');
  await query(`update sig_signer set name = $2, email = $3, phone = null, token_hash = null, consent_at = null, explained_at = null, viewed_at = null, sample_at = null, check_tries = 0, identity_verified_at = null, attached = null where id = $1`, [signer.id, name, email]);
  await record(agency.id, request.id, signer.id, 'passed_on', { from: signer.name, to: name, ip });
  const sent = await notifySigner({ agency }, request, { ...signer, name, email, phone: null });
  await tellSender(request, 'A signer passed a document to another person', `Request ${request.number}`, 'action');
  return { ok: true, delivered: sent.delivered };
}

// ---------- Questions from a signer ----------

export async function publicQuestion(token: string, question: string, ip: string) {
  const { signer, request, agency } = await publicContext(token);
  const es = signer.language === 'es';
  const words = question.trim().slice(0, 1000);
  if (words.length < 3) throw badRequest(es ? 'Escriba su pregunta.' : 'Write your question.');
  const [count] = await query<{ n: number }>(`select count(*)::int as n from sig_question where signer_id = $1`, [signer.id]);
  if (count!.n >= 10) throw badRequest(es ? 'Si tiene más preguntas, llame a la agencia.' : 'For more questions, call the agency.');
  const [row] = await query<{ id: string }>(`insert into sig_question (agency_id, request_id, signer_id, question, asked_at) values ($1,$2,$3,$4,$5) returning id`, [agency.id, request.id, signer.id, words, now()]);
  await record(agency.id, request.id, signer.id, 'question_asked', { ip });
  const assignee = (request.owner_id as string | null) ?? request.created_by;
  await createTask(await systemCtx(agency.id, assignee), { subject: 'Answer the signer’s question', short: 'Answer the signer’s question', type: 'follow_up', due_date: todayIn(agency.timezone), assignee_id: assignee, member_id: request.member_id, episode_id: request.episode_id, source: 'Signing page', source_key: `sign_question:${row!.id}`, lines: [['Signature request', String(request.number)], words] });
  await tellSender(request, 'A signer asked a question', `Request ${request.number}`, 'action');
  return { ok: true };
}

export async function answerQuestion(ctx: Ctx, id: string, questionId: string, answer: string): Promise<void> {
  manage(ctx);
  await getRequest(ctx, id);
  if (!answer.trim()) throw fieldError('answer', 'Answer is required.');
  const [row] = await query<{ signer_id: string }>(`update sig_question set answer = $4, answered_by = $5, answered_name = $6, answered_at = $7 where id = $1 and agency_id = $2 and request_id = $3 and answer is null returning signer_id`, [questionId, ctx.agency.id, id, answer.trim().slice(0, 2000), ctx.user.id, ctx.user.name, now()]);
  if (!row) throw badRequest('This question was already answered.');
  await closeTask(ctx, `sign_question:${questionId}`);
  await record(ctx.agency.id, id, row.signer_id, 'question_answered', by(ctx));
}

// ---------- Attachments a signer is asked for ----------

const KINDS: Array<[string, string, number[]]> = [['application/pdf', 'pdf', [0x25, 0x50, 0x44, 0x46]], ['image/png', 'png', [0x89, 0x50, 0x4e, 0x47]], ['image/jpeg', 'jpg', [0xff, 0xd8, 0xff]]];
export async function publicAttach(token: string, input: { key: string; name: string; data: string }, ip: string) {
  const { signer, request, agency } = await publicContext(token);
  const es = signer.language === 'es';
  const wanted = (signer.wants ?? []).some((w) => w.key === input.key) || (await loadFields(agency.id, request.id)).some((f) => f.id === input.key && f.signer_id === signer.id && f.type === 'attachment');
  if (!wanted) throw badRequest('This file was not asked for.');
  const bytes = Buffer.from(input.data, 'base64');
  const kind = KINDS.find(([, , magic]) => magic.every((b, i) => bytes[i] === b));
  if (!kind) throw badRequest(es ? 'Envíe un PDF o una foto (JPG o PNG).' : 'Send a PDF or a picture (JPG or PNG).');
  if (bytes.length > 5_000_000) throw badRequest(es ? 'El archivo es muy grande (máximo 5 MB).' : 'That file is too large (5 MB at most).');
  await assertClean(bytes);
  const name = `${input.name.replace(/\.[a-z0-9]+$/i, '').replace(/[\\/\u0000-\u001f]/g, ' ').trim().slice(0, 100) || 'Attachment'}.${kind[1]}`; // eslint-disable-line no-control-regex
  const system = await systemCtx(agency.id, request.created_by);
  const doc = await createDocumentFromBuffer(system, bytes, { name, mime: kind[0], category: 'other', kind: 'file', source: 'esign', memberId: request.member_id, links: [{ object: 'signature_request', recordId: request.id }], description: `Attached by the signer to ${request.number}.` });
  const attached = [...(signer.attached ?? []).filter((a) => a.key !== input.key), { key: input.key, name, sha256: sha256Of(bytes), document_id: doc.id }];
  await query(`update sig_signer set attached = $2 where id = $1`, [signer.id, JSON.stringify(attached)]);
  await record(agency.id, request.id, signer.id, 'attached', { name, sha256: sha256Of(bytes), ip });
  return { key: input.key, name };
}

// ---------- A staff member's own signature ----------

/** Only ever the signed-in person's own picture, and placed only by their own click with their password (FORM-214). */
export async function mySignature(ctx: Ctx): Promise<{ image: string | null }> {
  const [row] = await queryAs<{ image: Buffer }>('sign-in', `select image from sig_staff_signature where user_id = $1`, [ctx.user.id]);
  return { image: row ? `data:image/png;base64,${row.image.toString('base64')}` : null };
}
export async function saveMySignature(ctx: Ctx, image: string | null) {
  if (image === null) await queryAs('sign-in', `delete from sig_staff_signature where user_id = $1`, [ctx.user.id]);
  else await queryAs('sign-in', `insert into sig_staff_signature (user_id, image, saved_at) values ($1,$2,$3) on conflict (user_id) do update set image = excluded.image, saved_at = excluded.saved_at`, [ctx.user.id, await keepFile(null, await pngFrom(image, 'Draw your signature in the box.')), now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'security', recordId: ctx.user.id, summary: image ? 'Saved their own signature' : 'Removed their saved signature', ip: ctx.ip, userAgent: ctx.userAgent });
  return { saved: Boolean(image) };
}

// ---------- Answers offered back to the record ----------

export interface Offer { field_id: string; target: string; label: string; value: string; current: string }
/** What signers typed that differs from the record. Nothing is saved until a person accepts it (FORM-199). */
export async function writeBackOffers(ctx: Ctx, request: RequestRow): Promise<Offer[]> {
  if (request.status !== 'completed' || !request.member_id || !ctx.can('member.view')) return [];
  const fields = (await loadFields(ctx.agency.id, request.id)).filter((f) => f.props?.writeback && f.props.prefill && f.value);
  if (!fields.length) return [];
  const member = await getRecord(ctx, 'member', request.member_id).catch(ifMissing(null));
  if (!member) return [];
  return fields.map((f) => { const property = f.props!.prefill!.replace('member.', ''); return { field_id: f.id, target: f.props!.prefill!, label: f.label || property.replace(/_/g, ' '), value: f.value!, current: String(member[property] ?? '') }; }).filter((o) => o.value !== o.current);
}
export async function acceptOffers(ctx: Ctx, id: string, fieldIds: string[]) {
  const request = await getRequest(ctx, id);
  const chosen = (await writeBackOffers(ctx, request)).filter((o) => fieldIds.includes(o.field_id));
  if (!chosen.length) throw badRequest('Select at least one answer to save.');
  // Saved with the person's own permissions: a signature request never lets someone change a record they could not edit.
  await updateRecord(ctx, 'member', request.member_id!, Object.fromEntries(chosen.map((o) => [o.target.replace('member.', ''), o.value])), { reason: `From ${request.number}` });
  await record(ctx.agency.id, id, null, 'record_updated', { ...by(ctx), fields: chosen.map((o) => o.target) });
  return { saved: chosen.length };
}

// ---------- One template, many people ----------

export interface BulkPerson { name: string; email?: string | null; phone?: string | null }
export interface BulkInput { template_id: string; member_ids?: string[]; group_id?: string | null; people?: BulkPerson[]; title?: string | null }
export const BULK_MOST = 200;
/** Each person gets a request of their own, with its own trail. Nobody signs for more than one person, here or anywhere (FORM-204, FORM-205). */
export async function sendMany(ctx: Ctx, input: BulkInput) {
  if (!ctx.can('signature_request.create')) throw forbidden('Your role does not allow you to ask for signatures.');
  let memberIds = [...new Set(input.member_ids ?? [])];
  if (input.group_id) memberIds = [...new Set([...memberIds, ...(await listRecords(ctx, 'member', { filters: [{ field: 'member_group', op: 'eq', value: input.group_id }], pageSize: BULK_MOST + 1 })).records.map((r) => r.id)])];
  const people = (input.people ?? []).filter((p) => p.name.trim());
  const total = memberIds.length + people.length;
  if (!total) throw fieldError('member_ids', 'Choose at least one person.');
  if (total > BULK_MOST) throw fieldError('member_ids', `Send to ${BULK_MOST} people at a time.`);
  const batch = randomBytes(8).toString('hex');
  const results: Array<{ name: string; request_id: string | null; number: string | null; problem: string | null }> = [];
  const one = async (name: string, make: () => Promise<RequestRow>) => {
    let request: RequestRow | null = null;
    try {
      request = await make();
      await query(`update o_signature_request set keys = coalesce(keys, '{}'::jsonb) || jsonb_build_object('batch', $2::text) where id = $1`, [request.id, batch]);
      const out = await sendRequest(ctx, request.id);
      results.push({ name, request_id: request.id, number: request.number, problem: out.links.find((l) => l.refused)?.refused ?? null });
    } catch (error) {
      // A refusal of one person is reported with their name; anything else stops the whole send.
      if (!(error instanceof Error) || !('statusCode' in error)) throw error;
      results.push({ name, request_id: request?.id ?? null, number: request?.number ?? null, problem: error.message });
    }
  };
  for (const id of memberIds) {
    const { signers } = await suggestSigners(ctx, id);
    const member = signers.find((s) => s.kind === 'member');
    if (!member) { results.push({ name: 'A member', request_id: null, number: null, problem: 'This member could not be opened.' }); continue; }
    if (member.blocked) { results.push({ name: String(member.name), request_id: null, number: null, problem: String(member.blocked) }); continue; }
    if (await paperOnly(ctx.agency, { kind: 'member', member_id: id })) { results.push({ name: String(member.name), request_id: null, number: null, problem: PAPER_ONLY }); continue; }
    await one(String(member.name), () => createRequest(ctx, { templateId: input.template_id, memberId: id, title: input.title ?? undefined, signers: [{ kind: 'member', name: String(member.name), email: member.email as string | null, phone: member.phone as string | null, member_id: id, language: String(member.language) }] }));
  }
  for (const p of people) await one(p.name.trim(), () => createRequest(ctx, { templateId: input.template_id, title: input.title ?? undefined, signers: [{ kind: 'outside', name: p.name.trim(), email: p.email?.trim() || null, phone: p.phone?.trim() || null }] }));
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'create', object: 'signature_request', summary: `Sent a template to ${results.filter((r) => r.request_id).length} of ${total} people (batch ${batch})`, ip: ctx.ip });
  return { batch, sent: results.filter((r) => r.request_id && !r.problem).length, total, results };
}

// ---------- A link that starts a request for whoever opens it ----------

const linkHash = (token: string) => createHash('sha256').update(`self:${token}`).digest('hex');
/** Only a template that asks for nothing from a member's record can be offered to anybody who has the link. */
export async function createSelfLink(ctx: Ctx, templateId: string) {
  if (!ctx.can('document_template.edit')) throw forbidden('Your role does not allow you to publish a signing link.');
  const template = await getTemplate(ctx, templateId);
  if (template.status !== 'active') throw badRequest('Put the template in use first.');
  if (template.consent_type || fieldsUsed(template.body ?? '').some((f) => /^(member|episode|record|staff)\./.test(f))) throw badRequest('Templates with member information can’t have a public link.');
  const token = randomBytes(24).toString('base64url');
  await query(`update sig_self_link set active = false where agency_id = $1 and template_id = $2`, [ctx.agency.id, templateId]);
  await query(`insert into sig_self_link (agency_id, template_id, token_hash, created_by, created_at) values ($1,$2,$3,$4,$5)`, [ctx.agency.id, templateId, linkHash(token), ctx.user.id, now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'create', object: 'document_template', recordId: templateId, summary: 'Created a public signing link', ip: ctx.ip });
  return { path: `/sign/link-${token}` };
}
export async function selfLinkState(ctx: Ctx, templateId: string) {
  await getTemplate(ctx, templateId);
  const [row] = await query<{ used: number }>(`select used from sig_self_link where agency_id = $1 and template_id = $2 and active`, [ctx.agency.id, templateId]);
  return { active: Boolean(row), used: row?.used ?? 0 };
}
export async function removeSelfLink(ctx: Ctx, templateId: string) {
  if (!ctx.can('document_template.edit')) throw forbidden();
  await query(`update sig_self_link set active = false where agency_id = $1 and template_id = $2`, [ctx.agency.id, templateId]);
  return { active: false };
}
async function openLink(token: string) {
  const [link] = await query<{ id: string; agency_id: string; template_id: string; created_by: string; today: number }>(
    `select l.id, l.agency_id, l.template_id, l.created_by, (select count(*)::int from o_signature_request r where r.agency_id = l.agency_id and r.keys->>'self_link' = l.id::text and r.created_at > $2::timestamptz - interval '1 day') as today from sig_self_link l where l.token_hash = $1 and l.active`, [linkHash(token), now()]);
  const [agency] = link ? await query<AgencyRow>(`select * from agency where id = $1 and status <> 'closed'`, [link.agency_id]) : [];
  const [template] = link ? await query<{ name: string; language: string | null; status: string }>(`select name, language, status from o_document_template where id = $1 and agency_id = $2 and deleted_at is null`, [link.template_id, link.agency_id]) : [];
  if (!link || !agency || template?.status !== 'active') throw notFound('Link');
  enterAgency(link.agency_id); enterTagsBy('own link');
  return { link, agency, template };
}
export async function publicLinkState(token: string) {
  const { agency, template } = await openLink(token);
  return { agency: { name: agency.name, phone: agency.phone, color: agency.branding.primaryColor ?? null, logo: agency.branding.logoUrl ?? null, logo_named: agency.branding.logoNamed === true, language_help: messagingSettings(agency).languageNotice }, title: template.name, language: /spanish|español/i.test(template.language ?? '') ? 'es' as const : 'en' as const };
}
/** The person on the link gives their own name and signs at once. Each use is a new request with its own trail. */
export async function publicLinkStart(token: string, input: { name: string; email?: string | null; language?: 'en' | 'es' }) {
  const { link, agency, template } = await openLink(token);
  const name = input.name.replace(/\s+/g, ' ').trim();
  if (name.length < 2 || !/\p{L}/u.test(name)) throw fieldError('name', 'Name is required.');
  if (input.email && !EMAIL.test(input.email)) throw fieldError('email', 'Enter a valid email address.');
  if (link.today >= 200) throw badRequest('This link has been used too many times today. Call the agency.');
  const ctx = await systemCtx(agency.id, link.created_by);
  const request = await createRequest(ctx, { templateId: link.template_id, title: template.name, payload: { self_link: link.id }, signers: [{ kind: 'outside', name, email: input.email || null, language: input.language ?? 'en' }] });
  await sendRequest(ctx, request.id, { quiet: true });
  const [signer] = await loadSigners(agency.id, request.id);
  await query(`update sig_self_link set used = used + 1 where id = $1`, [link.id]);
  return { token: await issueToken(signer!, new Date(now().getTime() + 24 * 3600_000)) };
}

// ---------- Reports ----------

export async function signingReport(ctx: Ctx, input: { from?: string; to?: string }) {
  if (!ctx.can('signature_request.view')) throw forbidden();
  const to = input.to ?? todayIn(ctx.agency.timezone); const from = input.from ?? new Date(Date.parse(`${to}T12:00:00Z`) - 89 * 86400_000).toISOString().slice(0, 10);
  const params: unknown[] = [ctx.agency.id, from, to, ctx.user.id]; const own = `and (r.created_by = $4 or ${openSql(ctx, 'signature_request', 'r.id', (v) => `$${params.push(v)}`)})`;
  const rows = await query<{ id: string; number: string; title: string; status: string; sender: string; sent_at: Date | null; completed_at: Date | null; hours: number | null; signers: number; signed: number; opened: number; who: string | null }>(
    `select r.id, r.number, r.title, r.status, coalesce((select concat_ws(' ', m.first_name, m.last_name) from o_member m where m.id = r.member_id and m.agency_id = r.agency_id),
            (select string_agg(s.name, ', ' order by s.position) from sig_signer s where s.request_id = r.id and s.role <> 'copy')) as who, coalesce(u.name, 'SupportSync') as sender, r.sent_at, r.completed_at, (extract(epoch from (r.completed_at - r.sent_at)) / 3600)::float8 as hours,
            (select count(*)::int from sig_signer s where s.request_id = r.id and s.role <> 'copy' and s.status <> 'skipped') as signers, (select count(*)::int from sig_signer s where s.request_id = r.id and s.status = 'signed') as signed, (select count(*)::int from sig_signer s where s.request_id = r.id and s.viewed_at is not null) as opened
       from o_signature_request r left join "user" u on u.id = coalesce(r.owner_id, r.created_by) where r.agency_id = $1 and r.deleted_at is null and r.sent_at is not null and agency_day($1, r.sent_at) between $2::date and $3::date ${own} order by r.sent_at desc limit 5000`,
    params);
  const median = (values: number[]) => { const v = [...values].sort((a, b) => a - b); return v.length ? (v[Math.floor((v.length - 1) / 2)]! + v[Math.ceil((v.length - 1) / 2)]!) / 2 : null; };
  const sum = (name: string, list: typeof rows) => ({ name, sent: list.length, completed: list.filter((r) => r.status === 'completed').length, waiting: list.filter((r) => OPEN.includes(r.status)).length, closed: list.filter((r) => ['declined', 'expired', 'voided'].includes(r.status)).length, median_hours: median(list.flatMap((r) => (r.hours === null ? [] : [r.hours]))) });
  const senders = rows.reduce((m, r) => m.set(r.sender, [...(m.get(r.sender) ?? []), r]), new Map<string, typeof rows>());
  return { from, to, total: sum('All', rows), by_sender: [...senders].map(([name, list]) => sum(name, list)).sort((a, b) => b.sent - a.sent), rows };
}
export async function signingReportCsv(ctx: Ctx, input: { from?: string; to?: string }): Promise<string> {
  const report = await signingReport(ctx, input);
  // A leading =, +, - or @ would run as a formula in a spreadsheet.
  const cell = (v: unknown) => { const s = String(v ?? ''); return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
  const lines = [['Request', 'Name', 'Title', 'Status', 'Sent by', 'Sent', 'Completed', 'Hours to complete', 'Signers', 'Opened', 'Signed'], ...report.rows.map((r) => [r.number, r.who ?? '', r.title, r.status, r.sender, r.sent_at?.toISOString() ?? '', r.completed_at?.toISOString() ?? '', r.hours === null ? '' : r.hours.toFixed(1), r.signers, r.opened, r.signed])];
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: report.rows.length, object: 'signature_request', summary: `Exported the signing report, ${report.from} to ${report.to} (${count(report.rows.length, 'request')})`, ip: ctx.ip });
  return lines.map((l) => l.map(cell).join(',')).join('\r\n');
}
