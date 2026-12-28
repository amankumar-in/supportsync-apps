// Making documents from templates: letters and packets merged into a PDF, and publishers' PDF forms
// filled from a mapping into a draft that a person checks before it is finished.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, HttpError, notFound } from '../../lib/errors.js';
import { createRecord, getRecord, openSql, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { canonical } from './chain.js';
import { createDocument, createDocumentFromBuffer, getDocument, logAccess, todayIn, type DocumentRow } from './files.js';
import { internal } from './internal.js';
import { buildMergeData, type MergeSubject } from './merge.js';
import { formSets } from '../planforms/maps.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { buildSampleForm, checkMapping, fillForm, inspectForm, looksLikeAttestation, looksLikeSignature, SAMPLE_MAPPING, textToPdf, type FilledField, type MapRow } from './pdf.js';
import { keepBuffer, readBlob, sha256Of } from './storage.js';
import { formatWhen } from '../scheduling/message-language.js';
import { dropEmptyOptional, emptyParts, emptySentence, evaluateSource, fieldsUsed, heldFields, renderTemplate } from './template.js';
import { letterheadOf } from '../setup/brand.js';
import { assertOffered } from '../setup/offered.js';
import { sampleMergeData } from './sample.js';
import { LETTER_STARTERS } from './letter-starters.js';
import { faultSentence, templateFaults } from './template-check.js';

export interface TemplateRow extends RecordRow {
  name: string; kind: string; status: string; category: string | null; body: string | null; font_size: number | null; version: number;
  blank_document_id: string | null; blank_sha256: string | null; mapping: MapRow[] | null; mapping_version: number | null; flatten_on_finalize: boolean | null;
  summary: string | null; what_it_means: string | null; check_question: string | null; check_options: string[] | null; check_answer: string | null;
  verbal_allowed: boolean | null; verbal_script: string | null; signer_roles: unknown; program_ids?: string[] | null;
}

export const getTemplate = async (ctx: Ctx, id: string) => (await getRecord(ctx, 'document_template', id)) as TemplateRow;

const bumpUse = (ctx: Ctx, id: string) => query(`update o_document_template set times_used = coalesce(times_used, 0) + 1 where id = $1 and agency_id = $2`, [id, ctx.agency.id]);

// ---------- Letters and packets ----------

export interface Preview { text: string; missing: string[]; fields: string[]; held: Array<{ field: string; reason: string }>; /** What stops the text from being put in use: fields that do not exist and open blanks, in one sentence. */ stops: string | null; /** The paths of the fields that do not exist. */ unknown: string[]; /** Headings with nothing written under them: whoever sends the letter has to write it. */ unwritten: string[] }

/** The data for a preview or a letter the person has agreed to make with fields left out. */
const shown = async (ctx: Ctx, subject: MergeSubject) => ({ ...(await buildMergeData(ctx, subject)), _accept_held: true }) as Record<string, unknown>;

/** `sample` fills it in for a made-up person instead of somebody's record. */
export async function previewText(ctx: Ctx, body: string, subject: MergeSubject, sample = false, marked = false): Promise<Preview> {
  const data = sample ? await sampleMergeData(ctx) : await shown(ctx, subject);
  if (marked) data._mark_gaps = true;
  const result = renderTemplate(body, data, String(data.today));
  const held = heldFields(body, data); const faults = await templateFaults(ctx.agency.id, body);
  return { ...result, missing: [...new Set([...result.missing, ...held.map((h) => h.field)])], fields: fieldsUsed(body), held, stops: faultSentence(faults), unknown: faults.unknown.map((f) => f.slice(2, -2)), unwritten: emptyParts(body) };
}

/** What a person signs or consents to keeps the approved words. */
const binds = (t: { kind?: unknown; consent_type?: unknown; category?: unknown; signer_roles?: unknown }) => t.kind === 'signable' || Boolean(t.consent_type) || t.category === 'consent' || (Array.isArray(t.signer_roles) && t.signer_roles.length > 0);

/** Whether `words` is the merged text with only its gaps filled. A gap of a paper to sign takes a few words on its line; a gap of a letter takes more, also several lines, such as an address or a reason. */
function fillsOnlyGaps(marked: string, words: string, short: boolean): boolean {
  const tidy = (text: string) => text.replace(/\r\n/g, '\n').split('\n').map((line) => line.trimEnd()).join('\n').trimEnd();
  const [first, ...rest] = tidy(marked).split(/\[\[[^\]]*\]\]|\[[^\]\n]+\]/); const said = tidy(words);
  if (!said.startsWith(first!)) return false;
  // Every place the text read so far can end at: what was typed into one gap may hold the words that follow it.
  let ends = new Set([first!.length]);
  for (const fixed of rest) {
    const next = new Set<number>();
    for (const from of ends) for (let at = from; at <= said.length && at - from <= (short ? 120 : 500); at += 1) {
      if (said.startsWith(fixed, at)) next.add(at + fixed.length);
      if (short && said[at] === '\n') break;
    }
    if (!next.size) return false;
    ends = next;
  }
  return ends.has(said.length);
}

export async function renderLetter(ctx: Ctx, template: Pick<TemplateRow, 'name' | 'body' | 'font_size' | 'version'> & { language?: unknown }, subject: MergeSubject, withoutHeld = false, sample = false, words?: string, filed = false): Promise<{ pdf: Uint8Array; text: string; missing: string[]; held: Preview['held']; ownWords: boolean }> {
  if (!template.body?.trim()) throw badRequest('This template has no text yet.');
  const data = (sample ? await sampleMergeData(ctx) : await buildMergeData(ctx, { ...subject, language: template.language ? String(template.language) : null })) as Record<string, unknown>;
  if (withoutHeld) data._accept_held = true;
  const merged = renderTemplate(template.body, data, String(data.today));
  const held = heldFields(template.body, data);
  // The words as the person finished them on screen, where they did.
  // A part that may be empty stays on screen, to be written in, and is not in the filed letter.
  const final = filed ? dropEmptyOptional(words ?? await fillKnown(ctx, merged.text, subject)) : words ?? merged.text;
  // The server compares, whatever the screen allowed: a changed document to sign is refused, a changed letter is filed as the writer's own words and names no approved version.
  const ownWords = words !== undefined && !fillsOnlyGaps(renderTemplate(template.body, { ...data, _mark_gaps: true }, String(data.today)).text, words, binds(template as Record<string, unknown>));
  if (ownWords && binds(template as Record<string, unknown>)) throw badRequest('This is a document to sign. Fill in its gaps only; the approved words stay as they are.');
  const pdf = await textToPdf({ title: ownWords ? 'Letter' : template.name, body: final, agencyName: ctx.agency.name, letterhead: await letterheadOf(ctx.agency, { paper: 'letter', memberId: subject.memberId, episodeId: subject.episodeId }), fontSize: template.font_size ?? undefined, ...(ownWords ? {} : { footer: `${template.name}, version ${template.version ?? 1}` }) });
  return { pdf, text: final, missing: merged.missing, held, ownWords };
}

export interface GenerateInput extends MergeSubject { folderId?: string | null; name?: string; sensitive?: boolean; withoutHeld?: boolean; text?: string }

const subjectLinks = (subject: MergeSubject) => [
  ...(subject.object && subject.recordId ? [{ object: subject.object, recordId: subject.recordId }] : []),
  ...(subject.episodeId && subject.object !== 'episode' ? [{ object: 'episode', recordId: subject.episodeId }] : []),
  ...(subject.memberId && subject.object !== 'member' ? [{ object: 'member', recordId: subject.memberId }] : []),
];

/** The agency's own wording goes to a real member only after an administrator approved it (PLAT-250). A lawyer's reference may stand beside the approval; an earlier one counts as approval. In a demo and for
 *  made-up people nothing is held. A health plan's or the state's own form is their wording; a consent form has its own approval (consents/forms.ts). A letter about no member, such as one to an organization, is not held. */
export async function assertWordingApproved(ctx: Ctx, template: { id: string; name: string; kind: unknown; language?: unknown; consent_type?: unknown; approved_at?: unknown; lawyer_approval?: unknown }, about: { memberId?: string | null; episodeId?: string | null }): Promise<void> {
  if (template.kind === 'pdf_form' || template.consent_type || isFictionalOnly(ctx.agency) || template.approved_at || String(template.lawyer_approval ?? '').trim()) return;
  const [member] = about.memberId || about.episodeId ? await query<{ first_name: string | null; last_name: string | null }>(`select m.first_name, m.last_name from o_member m where m.agency_id = $1 and m.id = coalesce($2::uuid, (select e.member_id from o_episode e where e.agency_id = $1 and e.id = $3::uuid))`, [ctx.agency.id, about.memberId ?? null, about.episodeId ?? null]) : [];
  if (member ? /\bZZTEST\b/.test(`${member.first_name ?? ''} ${member.last_name ?? ''}`) : template.kind !== 'signable') return;
  const can = ctx.can('setup.customize'); throw Object.assign(new HttpError(409, 'template_not_approved', `“${template.name}” is not approved for real members yet.${can ? '' : ' An administrator approves it.'}`), { details: { template_id: template.id, name: template.name, language: template.language ?? 'English', can_approve: can } });
}

/** A refusal for want of words. It names them, so that a step that works by itself can ask somebody for them. */
export const gaps = (message: string, parts: string[]) => Object.assign(badRequest(message), { details: { gaps: parts } });

/** A letter about an appointment says when and where from the appointment itself, where the template left those lines open. */
async function fillKnown(ctx: Ctx, text: string, subject: MergeSubject): Promise<string> {
  if (subject.object !== 'calendar_event' || !subject.recordId) return text;
  const [event] = await query<{ start_at: Date; time_zone: string | null; all_day: boolean | null; address: string | null; site: string | null; street: string | null; city: string | null }>(
    `select e.start_at, e.time_zone, e.all_day, e.address, s.name as site, s.street, s.city from o_calendar_event e left join o_site s on s.id = e.site_id and s.agency_id = e.agency_id where e.agency_id = $1 and e.id = $2`, [ctx.agency.id, subject.recordId]);
  if (!event) return text;
  const when = formatWhen(new Date(event.start_at), event.time_zone || ctx.agency.timezone, Boolean(event.all_day)).text;
  const where = event.address?.trim() || [event.site, event.street, event.city].filter(Boolean).join(', ');
  return text.replace(/^(\*\*Date and time:\*\*)[ \t]*$/m, (_, label: string) => `${label} ${when}`).replace(/^(\*\*Where:\*\*)[ \t]*$/m, (line, label: string) => (where ? `${label} ${where}` : line));
}

export async function generateLetter(ctx: Ctx, templateId: string, input: GenerateInput): Promise<{ document: DocumentRow; missing: string[]; own_words: boolean }> {
  if (!ctx.can('document.create')) throw forbidden('Your role does not allow you to add documents.');
  const template = await getTemplate(ctx, templateId);
  if (template.kind === 'pdf_form') throw badRequest('This template fills in a PDF form. Use “Fill in form” instead.');
  if (template.status === 'retired') throw badRequest('This template is retired. Choose one that is in use.');
  await assertOffered(ctx, template, input); await assertWordingApproved(ctx, template, input);
  const { pdf, text, missing, ownWords } = await renderLetter(ctx, template, input, input.withoutHeld, false, input.text, true);
  // A finished PDF cannot be corrected, so a gap never goes into one.
  if (input.text !== undefined && /\[[^\]\n]+\]/.test(input.text)) throw badRequest('Fill in or remove what stands in square brackets.');
  if (input.text === undefined && /\[[^\]\n]+\]/.test(text)) throw gaps(`“${template.name}” still has words to fill in, in square brackets.`, [...new Set(text.match(/\[[^\]\n]+\]/g))]);
  const empty = emptyParts(text); if (empty.length) throw gaps(`${emptySentence(template.name, empty)} Write it in the text, or remove the heading.`, empty);
  const today = todayIn(ctx.agency.timezone);
  const document = await createDocumentFromBuffer(ctx, pdf, {
    name: `${input.name?.trim() || (ownWords ? 'Letter' : template.name)} ${today}.pdf`, mime: 'application/pdf', folderId: input.folderId ?? null, category: template.category ?? 'correspondence',
    kind: 'generated', source: 'template', memberId: input.memberId ?? null, links: subjectLinks(input), documentDate: today, sensitive: input.sensitive, text,
    description: ownWords ? `Written in own words, starting from the template “${template.name}”.` : `Made from the template “${template.name}” (version ${template.version ?? 1}).`,
  });
  await bumpUse(ctx, template.id);
  return { document, missing, own_words: ownWords };
}

// ---------- PDF forms: mapping ----------

export async function formControls(ctx: Ctx, documentId: string) {
  const doc = await getDocument(ctx, documentId);
  if (doc.mime !== 'application/pdf') throw badRequest('Choose a PDF form.');
  const controls = await inspectForm(await readBlob(ctx.agency.id, doc.sha256));
  // A health plan's own form is filled on the plan form pages, from the facts checked there, never through a mapping here.
  const planForm = formSets().flatMap((set) => set.forms).find((f) => f.sha256 === doc.sha256);
  return { sha256: doc.sha256, plan_form: planForm ? `${planForm.number} ${planForm.title}`.trim() : null, controls: controls.map((c) => ({ ...c, signature: looksLikeSignature({ control: c.name }, c.type), attestation: looksLikeAttestation({ control: c.name }, c.type) })) };
}

/** Saves a mapping after checking every row against the controls the blank form really has. */
export async function saveMapping(ctx: Ctx, templateId: string, rows: unknown): Promise<TemplateRow> {
  if (!ctx.can('document_template.edit')) throw forbidden();
  const template = await getTemplate(ctx, templateId);
  if (!template.blank_document_id) throw badRequest('Choose the blank form first.');
  const mapping = checkMapping(rows);
  const { controls, plan_form } = await formControls(ctx, template.blank_document_id);
  if (plan_form) throw badRequest(`${plan_form} is a health plan form. Fill it in under Plan forms.`);
  const byName = new Map(controls.map((c) => [c.name, c]));
  for (const row of mapping) {
    const control = byName.get(row.control);
    if (!control) throw badRequest(`The form has no field named “${row.control}”. Select a field from the list.`);
    if (row.rule === 'mapped' && looksLikeSignature(row, control.type)) throw badRequest(`“${row.label || row.control}” is a signature. The software never fills in signatures; set it to “A person completes it by hand”.`);
    if (row.rule === 'attested' && control.type !== 'checkbox') throw badRequest(`“${row.label || row.control}” isn’t a checkbox, so it can’t be an attestation.`);
  }
  return (await updateRecord(ctx, 'document_template', templateId, { mapping })) as TemplateRow;
}

// ---------- PDF forms: drafts ----------

export interface DraftRow {
  id: string; template_id: string; template_version: number; mapping_version: number; version: number; previous_draft_id: string | null; document_id: string | null; final_document_id: string | null;
  blank_sha256: string; source_snapshot: Record<string, unknown>; source_hash: string; status: 'draft' | 'final' | 'rejected' | 'superseded'; fields: FilledField[];
  staff_entries: Record<string, { value: string | boolean; by: string; at: string }>; attestations: Record<string, { by: string; at: string }>;
  object: string | null; record_id: string | null; member_id: string | null; episode_id: string | null; created_by: string | null; created_at: string;
  reviewed_by: string | null; reviewed_at: string | null; review_note: string | null;
}

async function loadDraft(ctx: Ctx, id: string): Promise<DraftRow> {
  const [draft] = await query<DraftRow>(`select * from doc_draft where id = $1 and agency_id = $2`, [id, ctx.agency.id]);
  if (!draft) throw notFound('Draft');
  // Seeing a draft needs the same access as seeing its file.
  if (draft.document_id) await getDocument(ctx, draft.document_id, { deleted: true });
  return draft;
}

interface Filled { bytes: Uint8Array; fields: FilledField[]; blankSha: string; snapshot: Record<string, unknown>; template: TemplateRow }

async function fill(ctx: Ctx, template: TemplateRow, subject: MergeSubject, entries: DraftRow['staff_entries'], attestations: DraftRow['attestations'], flatten: boolean, asOf?: string): Promise<Filled> {
  if (template.kind !== 'pdf_form' || !template.blank_document_id || !template.mapping?.length) throw badRequest('This template has no blank form and mapping yet.');
  const [blankDoc] = await query<{ sha256: string }>(`select sha256 from o_document where id = $1 and agency_id = $2`, [template.blank_document_id, ctx.agency.id]);
  if (!blankDoc) throw badRequest('The blank form for this template is no longer on file.');
  // A mapping belongs to one exact edition of a form. If the blank file changed, the mapping must be confirmed again.
  if (blankDoc.sha256 !== template.blank_sha256) throw badRequest('The blank form was replaced after this mapping was made. Open the template, check the mapping against the new form and save it again.');
  const blank = await readBlob(ctx.agency.id, blankDoc.sha256);
  // A draft finished on a later day keeps the date, and the coverage in force then, that it was drafted and checked with.
  const data = { ...(await buildMergeData(ctx, { ...subject, date: asOf })), _accept_held: true } as Record<string, unknown>;
  const today = String(data.today);
  const filledForm = await fillForm({ blank, mapping: template.mapping, data, today, staffEntries: entries, attestations, flatten });
  const { bytes } = filledForm;
  // A box left empty because the value is held back says why, so that the reviewer decides it.
  const sources = new Map(template.mapping.map((row) => [row.control, row.source ?? '']));
  const fields = filledForm.fields.map((field) => {
    const source = sources.get(field.control) ?? '';
    const held = field.rule === 'mapped' && source ? heldFields(source.includes('{{') ? source : `{{${source}}}`, data) : [];
    return held.length ? { ...field, reason: held[0]!.reason } : field;
  });
  // The snapshot records exactly which recorded facts went into the form, so the draft can be explained later.
  const snapshot: Record<string, unknown> = {};
  for (const row of template.mapping) if (row.rule === 'mapped' && row.source) snapshot[row.source] = evaluateSource(row.source, data, today);
  return { bytes, fields, blankSha: blankDoc.sha256, snapshot, template };
}

const draftName = (template: TemplateRow, version: number, today: string, final = false) => `${template.name} ${today}${final ? '' : ` (draft ${version})`}.pdf`;

export async function createDraft(ctx: Ctx, templateId: string, subject: MergeSubject & { folderId?: string | null }, previous?: DraftRow, entries: DraftRow['staff_entries'] = {}, attestations: DraftRow['attestations'] = {}): Promise<DraftRow> {
  if (!ctx.can('document.create')) throw forbidden('Your role does not allow you to add documents.');
  const template = await getTemplate(ctx, templateId);
  if (template.status === 'retired') throw badRequest('This template is retired. Choose one that is in use.');
  if (!previous) await assertOffered(ctx, template, subject);
  const filled = await fill(ctx, template, subject, entries, attestations, false);
  const version = (previous?.version ?? 0) + 1;
  const today = todayIn(ctx.agency.timezone);
  const document = await createDocumentFromBuffer(ctx, filled.bytes, {
    name: draftName(template, version, today), mime: 'application/pdf', folderId: subject.folderId ?? null, category: template.category ?? 'plan_form', kind: 'form_draft', source: 'template',
    memberId: subject.memberId ?? null, links: subjectLinks(subject), documentDate: today,
    description: `Draft filled in by SupportSync from “${template.name}”. Check it before using it.`,
  });
  const [draft] = await query<DraftRow>(
    `insert into doc_draft (agency_id, template_id, template_version, mapping_version, version, previous_draft_id, document_id, blank_sha256, source_snapshot, source_hash, status, fields, staff_entries, attestations, object, record_id, member_id, episode_id, created_by, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'draft',$11,$12,$13,$14,$15,$16,$17,$18,$19) returning *`,
    [ctx.agency.id, template.id, template.version ?? 1, template.mapping_version ?? 1, version, previous?.id ?? null, document.id, filled.blankSha, JSON.stringify(filled.snapshot), sha256Of(canonical(filled.snapshot)),
      JSON.stringify(filled.fields), JSON.stringify(entries), JSON.stringify(attestations), subject.object ?? null, subject.recordId ?? null, document.member_id, subject.episodeId ?? null, ctx.user.id, now()]);
  if (previous) await query(`update doc_draft set status = 'superseded' where id = $1 and agency_id = $2 and status = 'draft'`, [previous.id, ctx.agency.id]);
  else await bumpUse(ctx, template.id);
  return draft!;
}

const subjectOf = (draft: DraftRow): MergeSubject => ({ memberId: draft.member_id, episodeId: draft.episode_id, object: draft.object, recordId: draft.record_id });

/** A reviewer types the staff-entry values and ticks attestations. That makes a new draft version; the earlier one is kept. */
export async function reviseDraft(ctx: Ctx, id: string, input: { entries?: Record<string, string | boolean>; attest?: string[]; unattest?: string[] }): Promise<DraftRow> {
  if (!ctx.can('document.edit')) throw forbidden();
  const draft = await loadDraft(ctx, id);
  if (draft.status !== 'draft') throw badRequest('Only the current draft can be changed.');
  const template = await getTemplate(ctx, draft.template_id);
  const rules = new Map((template.mapping ?? []).map((row) => [row.control, row]));
  const at = now().toISOString();
  const entries = { ...draft.staff_entries };
  for (const [control, value] of Object.entries(input.entries ?? {})) {
    if (rules.get(control)?.rule !== 'staff_entry') throw badRequest(`“${control}” isn’t an editable field on this form.`);
    if (value === '' || value === null) delete entries[control];
    else entries[control] = { value, by: ctx.user.id, at };
  }
  const attestations = { ...draft.attestations };
  for (const control of input.attest ?? []) {
    const row = rules.get(control);
    if (!row || (row.rule !== 'attested' && !(row.rule === 'mapped' && looksLikeAttestation(row, 'checkbox')))) throw badRequest(`“${control}” isn’t an attestation field on this form.`);
    // The attestation is the signed-in reviewer's own: it is recorded under their name and nobody else's.
    attestations[control] = { by: ctx.user.id, at };
  }
  for (const control of input.unattest ?? []) delete attestations[control];
  return createDraft(ctx, draft.template_id, subjectOf(draft), draft, entries, attestations);
}

/** A person has checked the draft. The form is filled once more from the same facts, its boxes are locked, and the result is kept unchangeable. */
export async function finalizeDraft(ctx: Ctx, id: string, input: { note?: string; acceptBlanks?: boolean }): Promise<{ draft: DraftRow; document: DocumentRow }> {
  if (!ctx.can('document.edit')) throw forbidden();
  const draft = await loadDraft(ctx, id);
  if (draft.status !== 'draft') throw badRequest(draft.status === 'final' ? 'This draft was already finished. To change a finished form, start a corrected one.' : 'Only the current draft can be finished.');
  const waiting = draft.fields.filter((f) => f.status === 'needs_entry' || f.status === 'blank' || f.status === 'preset_cleared');
  if (waiting.length && !input.acceptBlanks) throw badRequest(`${waiting.length} ${waiting.length === 1 ? 'box is' : 'boxes are'} still empty (${waiting.slice(0, 3).map((f) => f.label).join(', ')}${waiting.length > 3 ? '…' : ''}). Fill them in, or confirm that they should stay empty.`);
  if (waiting.length && !input.note?.trim()) throw badRequest('Reason for leaving fields blank is required.');
  const template = await getTemplate(ctx, draft.template_id);
  if ((template.mapping_version ?? 1) !== draft.mapping_version) throw badRequest('The mapping changed after this draft was made. Make a new draft so it uses the current mapping.');
  const filled = await fill(ctx, template, subjectOf(draft), draft.staff_entries, draft.attestations, template.flatten_on_finalize !== false, todayIn(ctx.agency.timezone, new Date(draft.created_at)));
  if (sha256Of(canonical(filled.snapshot)) !== draft.source_hash) throw badRequest('The member’s information changed after this draft was made. Make a new draft so the form shows the current facts, then check it again.');
  const draftDoc = draft.document_id ? await getDocument(ctx, draft.document_id) : null;
  const today = todayIn(ctx.agency.timezone);
  const kept = await keepBuffer(ctx.agency.id, filled.bytes, 'application/pdf');
  const document = await createDocument(ctx, {
    ...kept, name: draftName(template, draft.version, today, true), mime: 'application/pdf', folderId: draftDoc?.folder_id ?? null, category: template.category ?? 'plan_form', kind: 'form_final', source: 'template',
    locked: true, lockReason: 'This form is final and locked. To change it, make a corrected form.', memberId: draft.member_id, links: subjectLinks(subjectOf(draft)), documentDate: today,
    description: `Finished form from “${template.name}”, checked by ${ctx.user.name}. Blank form ${draft.blank_sha256.slice(0, 12)}, mapping version ${draft.mapping_version}.`,
  });
  const at = now();
  const [updated] = await query<DraftRow>(`update doc_draft set status = 'final', final_document_id = $3, reviewed_by = $4, reviewed_at = $5, review_note = $6 where id = $1 and agency_id = $2 returning *`, [id, ctx.agency.id, document.id, ctx.user.id, at, input.note?.trim() || null]);
  if (draftDoc) await query(`update o_document set superseded_by_id = $2 where id = $1 and agency_id = $3`, [draftDoc.id, document.id, ctx.agency.id]);
  await logAccess(ctx, document, 'upload', `Finished the form after review (draft ${draft.version})`);
  return { draft: updated!, document };
}

/** A rejected draft is never deleted: it stays on file with the reason. */
export async function rejectDraft(ctx: Ctx, id: string, reason: string): Promise<DraftRow> {
  if (!ctx.can('document.edit')) throw forbidden();
  const draft = await loadDraft(ctx, id);
  if (draft.status !== 'draft') throw badRequest('Only the current draft can be rejected.');
  if (!reason.trim()) throw badRequest('Rejection reason is required.');
  const [updated] = await query<DraftRow>(`update doc_draft set status = 'rejected', reviewed_by = $3, reviewed_at = $4, review_note = $5 where id = $1 and agency_id = $2 returning *`, [id, ctx.agency.id, ctx.user.id, now(), reason.trim()]);
  return updated!;
}

export async function listDrafts(ctx: Ctx, filter: { status?: string; memberId?: string; templateId?: string }) {
  if (!ctx.can('document.view')) throw forbidden();
  const params: unknown[] = [ctx.agency.id];
  const where = ['r.agency_id = $1'];
  if (filter.status) { params.push(filter.status); where.push(`r.status = $${params.length}`); }
  if (filter.memberId) { params.push(filter.memberId); where.push(`r.member_id = $${params.length}`); }
  if (filter.templateId) { params.push(filter.templateId); where.push(`r.template_id = $${params.length}`); }
  if (!ctx.can('phi.sensitive')) where.push('coalesce(d.sensitive, false) = false');
  const p = (v: unknown) => `$${params.push(v)}`; where.push(`(r.created_by = ${p(ctx.user.id)} or (${openSql(ctx, 'document', 'r.document_id', p)} and (r.member_id is null or ${openSql(ctx, 'member', 'r.member_id', p)})))`);
  return query(
    `select r.id, r.template_id, t.name as template_name, r.version, r.status, r.document_id, r.final_document_id, r.member_id, r.created_by, r.created_at, r.reviewed_by, r.reviewed_at, r.review_note, r.mapping_version, d.name as document_name,
            (select count(*)::int from jsonb_array_elements(r.fields) f where f->>'status' in ('needs_entry','blank','preset_cleared','needs_attestation')) as open_items
       from doc_draft r join o_document_template t on t.id = r.template_id left join o_document d on d.id = r.document_id where ${where.join(' and ')} order by r.created_at desc limit 200`, params);
}

export async function draftDetail(ctx: Ctx, id: string) {
  const draft = await loadDraft(ctx, id);
  const template = await getTemplate(ctx, draft.template_id);
  const history = await query(`select id, version, status, created_at, created_by, reviewed_by, reviewed_at, review_note, document_id from doc_draft where agency_id = $1 and template_id = $2 and coalesce(record_id::text, member_id::text, id::text) = $3 order by version desc`,
    [ctx.agency.id, draft.template_id, draft.record_id ?? draft.member_id ?? draft.id]);
  const controls = template.blank_document_id ? (await formControls(ctx, template.blank_document_id).catch(() => ({ controls: [] }))).controls : [];
  return { draft, template: { id: template.id, name: template.name, mapping_version: template.mapping_version, flatten_on_finalize: template.flatten_on_finalize !== false }, history, options: Object.fromEntries(controls.filter((c) => c.options).map((c) => [c.name, c.options])) };
}

// ---------- Starter content ----------

const SAMPLE_LETTER = `# Welcome to {{agency.name}}

{{today | longdate}}

Dear {{member.preferred_name | default:"member"}},

Thank you for talking with us. This letter confirms that you are working with {{staff.name}}{{#if staff.title}}, {{staff.title}}{{/if}}.

{{#if episode.program}}You are enrolled in {{episode.program}}.{{else}}We will tell you which program you are enrolled in as soon as it is confirmed.{{/if}}

## How to reach us
{{#if agency.phone}}- Phone: {{agency.phone | phone}}{{/if}}
{{#if agency.address}}- Address: {{agency.address}}{{/if}}

{{#if member.contacts}}## People you told us we may contact
{{#each member.contacts}}- {{first_name}} {{last_name}} ({{relationship | default:"relationship not recorded"}})
{{/each}}{{/if}}
{{#if member.interpreter_needed}}We will arrange an interpreter for our visits.{{/if}}

Sincerely,

{{staff.name}}
{{staff.credentials}}
`;

const SAMPLE_CONSENT = `# Consent to receive care coordination

I, {{member.full_name}}, born {{member.date_of_birth | date}}, agree to receive care coordination services from {{agency.name}}.

I understand that:
- Taking part is my choice. I can stop at any time by telling my care manager.
- {{agency.name}} will work with my doctors and other providers to coordinate my care.
- Stopping will not change my health plan benefits.

This is a fictional example for testing. An agency replaces this text with wording its own counsel has approved.
`;

/** The letters to a member that an agency begins with. One that the agency had once, also under the same name and deleted since, is not brought again. Each is in use at once; a real agency sends it to a member only after an administrator approved its words (`assertWordingApproved`). */
export async function addStarterLetters(ctx: Ctx): Promise<{ added: string[] }> {
  const had = new Set((await query<{ name: string }>(`select name from o_document_template where agency_id = $1`, [ctx.agency.id])).map((t) => t.name)); const added: string[] = [];
  for (const l of LETTER_STARTERS) {
    if (!l.first || had.has(l.name)) continue;
    await createRecord(ctx, 'document_template', { name: l.name, kind: 'letter', status: 'active', category: l.category, language: 'English', body: l.body, description: `${l.label}, as it comes with SupportSync. Change the words to your own.` }, { system: true });
    added.push(l.name);
  }
  return { added };
}
/** Every agency that never had them gets the first letters, so that "Create from template" on a member is never empty. */
export async function ensureStarterLetters(agencyId?: string): Promise<number> {
  const names = LETTER_STARTERS.filter((l) => l.first).map((l) => l.name);
  const agencies = await query<{ id: string }>(`select a.id from agency a where ($1::uuid is null or a.id = $1) and (select count(distinct t.name) from o_document_template t where t.agency_id = a.id and t.name = any($2::text[])) < $3`, [agencyId ?? null, names, names.length]);
  const { systemCtx } = await import('../workflow/store.js'); for (const a of agencies) await addStarterLetters(await systemCtx(a.id));
  // Better wording reaches a copy that is still word for word as it came. One that an agency changed or approved stays as it is.
  for (const l of LETTER_STARTERS.filter((x) => x.was)) {
    const untouched = await query<{ id: string; agency_id: string }>(`select id, agency_id from o_document_template where ($1::uuid is null or agency_id = $1) and name = $2 and btrim(body, E' \n') = btrim($3, E' \n') and deleted_at is null and approved_at is null and coalesce(lawyer_approval, '') = ''`, [agencyId ?? null, l.name, l.was]);
    for (const t of untouched) await updateRecord(await systemCtx(t.agency_id), 'document_template', t.id, { body: l.body }, { system: true });
  }
  return agencies.length;
}

/** Starter folders, one letter, one document to sign, and the worked PDF form example. Safe to run twice. */
export async function createStarterContent(ctx: Ctx): Promise<{ created: string[] }> {
  if (!ctx.can('setup.customize')) throw forbidden('Only people who can customize the agency’s setup can add the starter content.');
  const created: string[] = [];
  const folders = await query<{ id: string; name: string }>(`select id, name from o_document_folder where agency_id = $1 and deleted_at is null`, [ctx.agency.id]);
  const folderIds = new Map(folders.map((f) => [f.name.toLowerCase(), f.id]));
  for (const [name, description] of [['Policies and procedures', 'The agency’s own policies.'], ['Forms and templates', 'Blank forms and reference copies.'], ['Contracts and agreements', 'Plan contracts, business associate agreements, memoranda.'], ['Training', 'Training material for staff.']] as const) {
    if (folderIds.has(name.toLowerCase())) continue;
    const folder = await createRecord(ctx, 'document_folder', { name, description }, { system: true });
    folderIds.set(name.toLowerCase(), folder.id);
    created.push(`Folder: ${name}`);
  }
  const templates = await query<{ name: string }>(`select name from o_document_template where agency_id = $1 and deleted_at is null`, [ctx.agency.id]);
  const has = (name: string) => templates.some((t) => t.name === name);
  if (!has('Welcome letter (example)')) {
    await createRecord(ctx, 'document_template', { name: 'Welcome letter (example)', kind: 'letter', status: 'active', category: 'correspondence', body: SAMPLE_LETTER, description: 'An example that shows merge fields, conditions and lists.' }, { system: true });
    created.push('Template: Welcome letter (example)');
  }
  if (!has('Consent to care coordination (example)')) {
    await createRecord(ctx, 'document_template', {
      name: 'Consent to care coordination (example)', kind: 'signable', status: 'active', category: 'consent', body: SAMPLE_CONSENT, font_size: 14,
      summary: 'This says you agree to get care coordination from us.', what_it_means: 'We will work with your doctors and other providers. You can stop at any time and it will not change your health plan benefits.',
      verbal_allowed: true, verbal_script: 'I am going to read you a short consent. Please tell me if you agree after I finish. You agree to receive care coordination from us. Taking part is your choice and you can stop at any time. Do you agree?',
      description: 'A fictional example of a document to sign, with an explanation in plain words.',
    }, { system: true });
    created.push('Template: Consent to care coordination (example)');
  }
  if (!has('ZZTEST service request form (example)')) {
    const bytes = await buildSampleForm();
    const blank = await createDocumentFromBuffer(ctx, bytes, {
      name: 'ZZTEST service request form (blank).pdf', mime: 'application/pdf', folderId: folderIds.get('forms and templates') ?? null, category: 'template', kind: 'blank', source: 'system',
      description: 'A fictional form made by SupportSync to show how a PDF form mapping works. It is not a real plan form.',
    });
    await createRecord(ctx, 'document_template', {
      name: 'ZZTEST service request form (example)', kind: 'pdf_form', status: 'active', category: 'plan_form', blank_document_id: blank.id, mapping: SAMPLE_MAPPING,
      description: 'An example form: boxes filled from the member’s record, boxes left blank by rule, a box only a reviewer can check, and a signature SupportSync never fills in.',
    }, { system: true });
    created.push('Template: ZZTEST service request form (example)');
  }
  const requirements = await query(`select 1 from o_document_requirement where agency_id = $1 and deleted_at is null limit 1`, [ctx.agency.id]);
  if (!requirements.length) {
    const starter = [['Consent to participate', 'consent', false, true], ['Photo identification', 'id', true, false], ['Insurance card', 'insurance', true, false], ['Release of information', 'release', true, true]] as const;
    for (const [index, [label, category, current, signed]] of starter.entries()) {
      await createRecord(ctx, 'document_requirement', { label, category, must_be_current: current, must_be_signed: signed, active: true, position: index + 1 }, { system: true });
    }
    created.push('Required documents: consent, photo ID, insurance card, release of information');
  }
  return { created };
}
