// Routes and actions of forms beyond the builder and a single response: packets, assignments, time points, responses, the library, PDFs, and
// filling in through a private link or the member website.
import { refusePaper } from '../clinical/trainees.js';
import { env } from '../../env.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { fileFor, staffFile } from './embedded.js';
import { lookupRoutes } from './lookup.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { dayIn, refusePastDue } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { assertCan, requireMember } from '../../lib/context.js';
import { badRequest, HttpError, ifRefused, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import { publishedForm, getForm, byToken, formFor, openVersion, ownFacts, saveFor, type FillRow } from '../clinical/forms.js';
import { languageName, languages, missingTranslations, type Answers, type FormDefinition, type Lang } from '../clinical/forms-eval.js';
import { count } from '../../lib/words.js';
import { suggestAddresses } from '../scheduling/drive-time.js';
import { knownWords, readTranslation, translationFile } from './translate.js';
import { lockHandedOver } from '../documents/handover.js';
import { discard, receive } from '../documents/storage.js';
import { allowed, episodeRules, requireView, type View } from '../portal/service.js';
import { openRequest } from '../portal/wired.js';
import { gate, linkRow, proveIdentity, splitToken } from './access.js';
import { signNow } from './after.js';
import { assign, assignmentLink, cancelAssignment, itemStates, memberAssignments, namedItems, packetInput, savePacket, type AssignmentItem, type PacketItem } from './assign.js';
import { listEntries, openDefinition, openState, sendOpen, showEntry, showOpen, whoInput } from './open.js';
import { qrCode, readCode, storeAnswerFile } from './files.js';
import { ACCENTS, BACKGROUNDS, CHART_PLACES, reviewRecord, saveFormSettings, settingsNow, themeOf } from './governance.js';
import { exportDictionary, listBlocks, proposeFromPdf, readDictionary, removeBlock, saveBlock } from './library.js';
import { checkMap, samplePdf } from './own-pdf.js';
import { blankPdf, printSample, responsePdf } from './pdf.js';
import { addComment, comments, correctResponse, deleteResponse, putAwayDraft, exportResults, formResults, formSummary } from './results.js';
import { rulesInput, rulesOf } from './rules.js';
import { scheduleGrid } from './schedule.js';

const uuid = z.uuid();
const langInput = z.enum(languages.map((l) => l.code) as [Lang, ...Lang[]]);
const idParam = (r: FastifyRequest) => uuid.parse((r.params as { id: string }).id);
const resultsQuery = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional(), programId: uuid.optional(), status: z.enum(['draft', 'completed', 'signed', 'amended']).optional() });
const answersInput = z.record(z.string().max(120), z.unknown()).refine((a) => JSON.stringify(a).length < 1_500_000, 'These answers are too large.');
const send = (reply: FastifyReply, file: { name: string; mime?: string; bytes: Buffer }) => reply.header('content-type', file.mime ?? 'application/pdf').header('content-disposition', `attachment; filename="${file.name.replace(/[^\w .-]/g, '_')}"`).send(file.bytes);

// ---------- Actions ----------
const responseId = uuid.describe('The completed form.');
defineAction({ name: 'save_form_packet', title: 'Save a form packet', effect: 'change', permission: ['forms.build'], description: 'Creates or changes a packet of forms and consents, and when it is assigned by itself.', input: packetInput, run: (ctx, i) => savePacket(ctx, i) });
defineAction({
  name: 'assign_forms', title: 'Assign forms to a member', effect: 'final', permission: ['forms.assign'], description: 'Asks a member to complete a form or a packet, and sends it the chosen way. Sending reaches the member.',
  input: z.object({
    member_id: uuid.describe('The member.'), packet_id: uuid.nullish().describe('The packet, or leave out and give form_id.'), form_id: uuid.nullish().describe('One form.'), episode_id: uuid.nullish().describe('The case.'),
    due_date: z.iso.date().nullish().describe('Due date.'), reminder_days: z.number().int().min(1).max(90).nullish().describe('Days between reminders.'), language: langInput.nullish().describe('Language of the form. Left out: the member’s written language.'),
    send: z.enum(['none', 'portal', 'link', 'email', 'text', 'kiosk']).default('none').describe('none, portal (member website), link to copy, email, text, or kiosk (hand over this device).'),
  }),
  run: (ctx, i) => { refusePastDue(ctx, i.due_date, 'due_date'); return assign(ctx, { memberId: i.member_id, packetId: i.packet_id, formId: i.form_id, episodeId: i.episode_id, dueDate: i.due_date, reminderDays: i.reminder_days, language: i.language, send: i.send }); },
});
defineAction({ name: 'create_assignment_link', title: 'Create a link to assigned forms', effect: 'final', permission: ['forms.assign'], description: 'Makes a new private link to a member’s assigned forms. The last link stops working.', input: z.object({ assignment_id: uuid.describe('The assignment.'), kiosk: z.boolean().default(false).describe('True to hand this device to the member.') }), run: (ctx, i) => assignmentLink(ctx, i.assignment_id, i.kiosk ? 0 : 14) });
defineAction({ name: 'cancel_form_assignment', title: 'Cancel assigned forms', effect: 'change', permission: ['forms.assign'], description: 'Withdraws forms asked of a member. Its link stops working.', input: z.object({ assignment_id: uuid.describe('The assignment.') }), run: (ctx, i) => cancelAssignment(ctx, i.assignment_id) });
defineAction({ name: 'add_form_comment', title: 'Comment on a completed form', effect: 'change', permission: ['form_response.view'], description: 'Adds a staff comment to a completed form.', input: z.object({ response_id: responseId, body: z.string().max(4000).describe('Comment.') }), run: (ctx, i) => addComment(ctx, i.response_id, i.body) });
defineAction({ name: 'correct_form_response', title: 'Correct a completed form', effect: 'change', permission: ['form_response.edit'], description: 'Changes answers of a completed, unsigned form where its form allows it. The earlier answers stay as a version.', input: z.object({ response_id: responseId, answers: answersInput.describe('All answers, keyed by question.'), reason: z.string().max(500).describe('Reason.') }), run: (ctx, i) => correctResponse(ctx, i.response_id, i.answers, i.reason) });
defineAction({ name: 'put_away_form', title: 'Put an unfinished form away', effect: 'change', permission: ['form_response.edit'], description: 'Puts an unfinished form away, so that a new one can start, or takes it up again. It stays in the member’s record and nothing is deleted.', input: z.object({ response_id: responseId, away: z.boolean().default(true).describe('True puts it away, false takes it up again.'), reason: z.string().max(500).nullish().describe('Reason.') }), run: (ctx, i) => putAwayDraft(ctx, i.response_id, i.away, i.reason) });
defineAction({ name: 'delete_form_response', title: 'Delete a completed form', effect: 'final', permission: ['form_response.delete'], description: 'Deletes an unsigned form response with a reason.', input: z.object({ response_id: responseId, reason: z.string().max(500).describe('Reason.') }), run: (ctx, i) => deleteResponse(ctx, i.response_id, i.reason) });
defineAction({
  name: 'sign_form_in_person', title: 'Hand the device over to sign a form', effect: 'final', permission: ['form_response.edit'], description: 'Opens the signing page of a completed form for the member or helper who is present. The person signs; nobody signs for them.',
  input: z.object({ response_id: responseId, signer: z.enum(['member', 'helper']).default('member').describe('Who is signing.') }),
  run: async (ctx, i) => { const r = await getRecord(ctx, 'form_response', i.response_id); if (!r.signature_request_id) throw badRequest('This form is not waiting for a signature.'); return { url: await signNow(ctx, String(r.signature_request_id), i.signer) }; },
});
const ownPdfInput = z.object({ documentId: uuid, fields: z.array(z.object({ field: z.string().max(60), control: z.string().max(300).optional(), page: z.number().int().min(1).max(200).optional(), x: z.number().min(0).max(1).optional(), y: z.number().min(0).max(1).optional(), w: z.number().min(0).max(1).optional(), h: z.number().min(0).max(1).optional(), option: z.string().max(200).optional(), size: z.number().min(6).max(24).optional() })).max(1500) });
defineAction({
  name: 'save_form_rules', title: 'Save a form’s limits, notices and schedule', effect: 'change', permission: ['forms.build'], description: 'Sets who may still send a form in, who is told, who approves, the link check, the look, time points and the agency’s own PDF.',
  input: z.object({ form_id: uuid.describe('The form.'), rules: rulesInput.describe('Only the settings given are changed.'), pdf: ownPdfInput.nullable().optional().describe('The agency’s own PDF and where each answer goes.') }),
  run: async (ctx, i) => {
    const form = await getRecord(ctx, 'form_definition', i.form_id);
    if (i.pdf) await checkMap(ctx, i.pdf, [form.draft as FormDefinition | null, form.published_version ? (await publishedForm(ctx, i.form_id)).definition : null]);
    await updateRecord(ctx, 'form_definition', i.form_id, { rules: { ...rulesOf(form), ...i.rules, ...(i.pdf === undefined ? {} : { pdf: i.pdf }) } });
    return getForm(ctx, i.form_id);
  },
});
defineAction({
  name: 'save_form_settings', title: 'Save form settings', effect: 'change', permission: ['setup.customize'], description: 'The agency’s form look, whether publishing needs a second person, and where each category shows on the member’s record.',
  input: z.object({
    theme: z.object({ accent: z.enum(ACCENTS), background: z.enum(BACKGROUNDS), logo: z.string().max(280_000).regex(/^data:image\/(png|jpeg);base64,/, 'Choose a PNG or JPG image.').nullable().optional() }).optional().describe('Accent color, background and logo.'),
    requireApproval: z.boolean().optional().describe('A second person approves before a form is published.'),
    sendOnBooking: z.boolean().optional().describe('Booking an appointment asks the member for what its type requires.'),
    chartPlaces: z.record(z.string().max(60), z.enum(CHART_PLACES)).optional().describe('Category to part of the member record.'),
  }),
  run: async (ctx, i) => { const next = await saveFormSettings(ctx, i); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'agency', recordId: ctx.agency.id, summary: 'Changed form settings', ip: ctx.ip, userAgent: ctx.userAgent }); return next; },
});
defineAction({
  name: 'record_translator_review', title: 'Record a translator’s review', effect: 'final', permission: ['forms.publish'], description: 'Records who checked the wording of a form in one language. It holds only for the wording as it is now.',
  input: z.object({ form_id: uuid.describe('The form.'), language: langInput.default('es').describe('The language that was reviewed.'), reviewer: z.string().trim().min(3, 'Reviewer name is required.').max(200).describe('Name of the qualified translator who reviewed it.') }),
  run: async (ctx, i) => {
    const form = await getRecord(ctx, 'form_definition', i.form_id);
    const def = form.draft as FormDefinition;
    if (i.language === 'en' || !def.languages.includes(i.language)) throw fieldError('language', `This form has no ${languageName(i.language)}.`);
    const missing = missingTranslations(def, i.language).length;
    if (missing) throw badRequest(`${count(missing, 'text')} ${missing === 1 ? 'has' : 'have'} no ${languageName(i.language)} yet.`);
    await updateRecord(ctx, 'form_definition', i.form_id, { translation_reviews: { ...((form.translation_reviews ?? {}) as Record<string, unknown>), [i.language]: reviewRecord(ctx, def, i.language, i.reviewer) } }, { system: true });
    return getForm(ctx, i.form_id);
  },
});
defineAction({ name: 'save_form_block', title: 'Save to the form library', effect: 'change', permission: ['forms.build'], description: 'Keeps a question, a section or a whole form for reuse.', input: z.object({ id: uuid.optional().describe('The library item to replace.'), name: z.string().max(200).describe('Name.'), kind: z.enum(['field', 'section', 'form']).describe('What is kept.'), content: z.record(z.string(), z.unknown()).describe('The question, section or form definition.') }), run: (ctx, i) => saveBlock(ctx, i) });
defineAction({ name: 'remove_form_block', title: 'Remove from the form library', effect: 'change', permission: ['forms.build'], description: 'Removes a library item. Forms that took it keep their copy.', input: z.object({ id: uuid.describe('The library item.') }), run: (ctx, i) => removeBlock(ctx, i.id) });

// ---------- The member website ----------
function memberMay(view: View, write: boolean) {
  if (!allowed(view, { scope: 'todos' }).allow) throw new HttpError(403, 'forbidden', 'You don’t have access to this.');
  if (write && !view.account) throw new HttpError(403, 'preview', 'This is a preview. Nothing can be sent from it.');
}
async function memberRow(view: View, id: string): Promise<{ row: FillRow; def: FormDefinition }> {
  const [row] = await query<FillRow>(`select * from o_form_response where agency_id = $1 and id = $2 and member_id = $3 and deleted_at is null and fill_source = 'member' and coalesce(practice_mode, false) = false`, [view.agency.id, id, view.member.id]);
  if (!row) throw notFound('Form');
  // The same rule as the list of to-dos, asked again for the form itself: a helper who has the address of one gets no more than the list shows.
  // Outside their access it reads as not there.
  if (!view.self && (row.sensitive || !(await episodeRules(view)).see('todos', row.episode_id))) throw notFound('Form');
  if (row.status !== 'draft') throw new HttpError(410, 'already_submitted', 'This form was already sent in. Thank you.');
  return { row, def: await openVersion(row) };
}
/** Where a form stands in the packet it came in: which of them this is and which comes next. Counted over the forms this viewer may open, and no name:
 *  a packet is named by staff for staff. Nothing when there is only one. */
async function packetPlace(view: View, responseId: string): Promise<{ at: number; of: number; done: number; next: string | null } | null> {
  const a = (await query<{ items: AssignmentItem[] }>(`select items from o_form_assignment where agency_id = $1 and member_id = $2 and status <> 'cancelled' and deleted_at is null order by created_at desc`, [view.agency.id, view.member.id])).find((x) => x.items.some((i) => i.response_id === responseId));
  if (!a) return null;
  const rules = view.self ? null : await episodeRules(view);
  const rows = await query<{ id: string; episode_id: string | null; sensitive: boolean }>(`select id, episode_id, sensitive from o_form_response where agency_id = $1 and member_id = $2 and deleted_at is null and fill_source = 'member' and id = any($3::uuid[])`, [view.agency.id, view.member.id, a.items.flatMap((i) => (i.response_id ? [i.response_id] : []))]);
  const open = new Set(rows.filter((r) => !rules || (!r.sensitive && rules.see('todos', r.episode_id))).map((r) => r.id));
  const mine = (await itemStates(view.agency.id, view.member.id, a.items.filter((i) => i.response_id && open.has(i.response_id)), dayIn(view.agency.timezone, now())));
  if (mine.length < 2) return null;
  const at = mine.findIndex((i) => i.response_id === responseId);
  const waiting = [...mine.slice(at + 1), ...mine.slice(0, at)].find((i) => i.state === 'open' || i.state === 'started');
  return { at: at + 1, of: mine.length, done: mine.filter((i) => i.state === 'done' || i.state === 'waiting_signature').length, next: waiting?.response_id ?? null };
}
const oneFile = async <T>(request: FastifyRequest, work: (name: string, received: Awaited<ReturnType<typeof receive>>) => Promise<T>): Promise<T> => {
  if (!request.isMultipart()) throw badRequest('Choose a file to send.');
  const part = await request.file();
  if (!part) throw badRequest('Choose a file to send.');
  const received = await receive(part.file);
  try { return await work(part.filename || 'Upload', received); } finally { await discard(received); }
};

/** What a member sends from either screen. */
const fillInput = z.object({ answers: answersInput, submit: z.boolean().default(false), confirmed: z.array(z.string().max(120)).max(400).optional() });

// A link is tried from anywhere, so each address gets only so many tries an hour.
const tries = new Map<string, { n: number; until: number }>();
function limit(request: FastifyRequest, max: number) {
  const key = `${request.ip}:${request.routeOptions.url}`; const at = now().getTime(); const t = tries.get(key);
  if (!t || t.until < at) { if (tries.size > 5000) tries.clear(); tries.set(key, { n: 1, until: at + 3_600_000 }); return; }
  if (++t.n > max) throw new HttpError(429, 'too_many', 'Too many tries. Wait a while and try again.');
}

/** A PDF shown inside the page that asked for it. */
const inline = (reply: FastifyReply, file: { name: string; mime: string; bytes: Buffer }, range?: string) => {
  // A video is asked for in parts, so that it starts at once and can be moved through.
  const asked = /^bytes=(\d*)-(\d*)$/.exec(range ?? ''); const size = file.bytes.length;
  let from = 0; let to = size - 1; if (asked && (asked[1] || asked[2])) { from = asked[1] ? Number(asked[1]) : Math.max(0, size - Number(asked[2])); to = asked[1] && asked[2] ? Math.min(Number(asked[2]), size - 1) : size - 1; }
  if (asked && from > to) return reply.code(416).header('content-range', `bytes */${size}`).send();
  if (asked) reply.code(206).header('content-range', `bytes ${from}-${to}/${size}`);
  return reply.removeHeader('x-frame-options').header('content-security-policy', `frame-ancestors 'self' ${env.WEB_ORIGINS.join(' ')}`).header('accept-ranges', 'bytes').header('content-type', file.mime).header('content-disposition', `inline; filename="${file.name.replace(/[^\w. -]/g, '_')}"`).header('cache-control', 'private, no-store').send(file.bytes.subarray(from, to + 1));
};

const addressQuery = z.object({ q: z.string().max(200).default('') });
export async function formsRoutes(app: FastifyInstance) {
  lookupRoutes(app);
  app.get('/api/forms/documents/:id', async (r, reply) => { const ctx = await requireMember(r); assertCan(ctx, 'form_definition.view'); return inline(reply, await staffFile(ctx, idParam(r)), r.headers.range); });
  app.get('/api/forms/settings', async (r) => { const ctx = await requireMember(r); assertCan(ctx, 'form_definition.view'); return settingsNow(ctx.agency.id); });
  app.get('/api/forms/packets', async (r) => {
    const ctx = await requireMember(r); assertCan(ctx, 'form_packet.view');
    const rows = await query<Record<string, unknown> & { items: PacketItem[] }>(`select id, name, description, status, items, program_id, triggers, due_days, reminder_days, schedule from o_form_packet where agency_id = $1 and deleted_at is null order by status, name`, [ctx.agency.id]);
    return { packets: await Promise.all(rows.map(async (p) => ({ ...p, names: (await namedItems(ctx, p.items ?? []).catch((e) => { if (e instanceof HttpError) return []; throw e; })).map((i) => i.name) }))) };
  });
  app.get('/api/forms/assignments', async (r) => {
    const ctx = await requireMember(r);
    const q = z.object({ memberId: uuid.optional() }).parse(r.query);
    if (q.memberId) return memberAssignments(ctx, q.memberId);
    assertCan(ctx, 'form_assignment.view');
    const found = await (await import('../../platform/engine.js')).listRecords(ctx, 'form_assignment', { filters: [{ field: 'status', op: 'eq', value: 'open' }], pageSize: 200, sort: [{ field: 'due_date', dir: 'asc' }] });
    return { assignments: found.records.map((a) => ({ id: a.id, number: a.number, name: a.name, member_id: a.member_id, member: (a._labels as Record<string, string> | undefined)?.member_id ?? '', due_date: a.due_date, sent_how: a.sent_how, status: a.status })) };
  });
  app.get('/api/forms/:id/grid', async (r) => scheduleGrid(await requireMember(r), idParam(r), z.object({ memberId: uuid.optional(), programId: uuid.optional() }).parse(r.query)));
  app.get('/api/forms/:id/responses', async (r) => formResults(await requireMember(r), idParam(r), resultsQuery.parse(r.query)));
  app.get('/api/forms/:id/summary', async (r) => formSummary(await requireMember(r), idParam(r), resultsQuery.parse(r.query)));
  app.get('/api/forms/:id/export', async (r, reply) => send(reply, await exportResults(await requireMember(r), idParam(r), resultsQuery.extend({ format: z.enum(['csv', 'xlsx', 'pdf']), values: z.enum(['labels', 'codes']).default('labels') }).parse(r.query))));
  app.get('/api/forms/:id/questions-file', async (r, reply) => send(reply, await exportDictionary(await requireMember(r), idParam(r), z.object({ format: z.enum(['csv', 'xlsx']).default('csv') }).parse(r.query).format)));
  app.post('/api/forms/questions-file', async (r) => { const ctx = await requireMember(r); assertCan(ctx, 'forms.build'); return oneFile(r, async (name, received) => readDictionary(await (await import('node:fs/promises')).readFile(received.tmpPath), name)); });
  app.get('/api/forms/:id/translation-file', async (r, reply) => { const ctx = await requireMember(r); assertCan(ctx, 'forms.build'); return send(reply, await translationFile(ctx, idParam(r), z.object({ lang: langInput }).parse(r.query).lang)); });
  app.post('/api/forms/translation-file', async (r) => { const ctx = await requireMember(r); assertCan(ctx, 'forms.build'); return oneFile(r, async (_name, received) => readTranslation(await (await import('node:fs/promises')).readFile(received.tmpPath))); });
  app.get('/api/forms/words', async (r) => { const ctx = await requireMember(r); assertCan(ctx, 'forms.build'); return { words: await knownWords(ctx, z.object({ lang: langInput }).parse(r.query).lang) }; });
  // Addresses that start like what was typed. Only the typed words go to the address finder, never whose address it is.
  app.get('/api/forms/addresses', async (r) => { const ctx = await requireMember(r); return { found: await suggestAddresses(addressQuery.parse(r.query).q) }; });
  app.get('/api/forms/:id/blank-pdf', async (r, reply) => send(reply, await blankPdf(await requireMember(r), idParam(r), z.object({ lang: langInput.default('en') }).parse(r.query).lang)));
  const printed = z.object({ print: rulesInput.shape.print });
  app.post('/api/forms/:id/print-sample', async (r, reply) => { const ctx = await requireMember(r); assertCan(ctx, 'forms.build'); return reply.type('application/pdf').header('Cache-Control', 'no-store').send(Buffer.from(await printSample(ctx, idParam(r), printed.parse(r.body).print))); });
  app.post('/api/forms/:id/pdf-sample', async (r, reply) => {
    const ctx = await requireMember(r); assertCan(ctx, 'forms.build'); const form = await getRecord(ctx, 'form_definition', idParam(r));
    const def = (form.draft ?? (await publishedForm(ctx, form.id)).definition) as FormDefinition;
    return reply.type('application/pdf').header('Cache-Control', 'no-store').send(Buffer.from(await samplePdf(ctx, ownPdfInput.parse(r.body), def)));
  });
  app.get('/api/forms/responses/:id/pdf', async (r, reply) => { const ctx = await requireMember(r); refusePaper(ctx); return send(reply, await responsePdf(ctx, idParam(r))); });
  app.get('/api/forms/responses/:id/comments', async (r) => comments(await requireMember(r), idParam(r)));
  app.get('/api/forms/blocks', async (r) => listBlocks(await requireMember(r), z.object({ kind: z.enum(['field', 'section', 'form']).optional() }).parse(r.query).kind));
  app.get('/api/forms/pdf-questions/:id', async (r) => proposeFromPdf(await requireMember(r), idParam(r)));
  app.post('/api/forms/qr', async (r) => {
    await requireMember(r);
    const { url } = z.object({ url: z.string().max(400).regex(/^https?:\/\/[^\s]+\/(?:form|web-form)\/[A-Za-z0-9_-]+(\?kiosk=1)?$/) }).parse(r.body);
    return qrCode(url);
  });
  app.post('/api/forms/scan-code', async (r) => { await requireMember(r); return oneFile(r, async (_name, received) => readCode(await (await import('node:fs/promises')).readFile(received.tmpPath))); });

  // ----- Open to everybody -----
  app.get('/api/forms/:id/open', async (r) => { const ctx = await requireMember(r); assertCan(ctx, 'form_definition.view'); return openState(ctx, idParam(r)); });
  app.get('/api/forms/received', async (r) => listEntries(await requireMember(r), z.object({ status: z.enum(['new', 'filed', 'discarded']).default('new') }).parse(r.query).status));
  app.get('/api/forms/received/:id', async (r) => showEntry(await requireMember(r), idParam(r)));
  const openToken = (r: FastifyRequest) => z.string().max(80).parse((r.params as { token: string }).token);
  app.get('/api/public/open-forms/:token', async (r) => { limit(r, 300); return showOpen(openToken(r), z.object({ lang: langInput.optional() }).parse(r.query).lang); });
  app.post('/api/public/open-forms/:token', async (r) => {
    limit(r, 40);
    return sendOpen(openToken(r), z.object({ who: whoInput, answers: answersInput, language: langInput.optional(), challenge: z.unknown().optional(), website: z.string().max(200).optional() }).parse(r.body));
  });
  app.get('/api/public/open-forms/:token/pdf/:field', async (r, reply) => { limit(r, 120); const { agencyId, def } = await openDefinition(openToken(r)); return inline(reply, await fileFor(agencyId, def, z.string().max(60).parse((r.params as { field: string }).field), z.object({ part: z.literal('captions').optional() }).parse(r.query).part), r.headers.range); });

  // ----- Filling in through a private link -----
  type T = { token: string };
  const proofOf = (r: FastifyRequest) => (typeof r.headers['x-form-proof'] === 'string' ? r.headers['x-form-proof'] : undefined);
  const tokenOf = (r: FastifyRequest) => z.string().max(80).parse((r.params as T).token);
  const gated = async (r: FastifyRequest) => { const token = tokenOf(r); await gate(token, proofOf(r)); return token; };
  app.get('/api/public/forms/:token', async (r) => {
    limit(r, 600);
    const token = await gated(r);
    const { token: bare, item } = splitToken(token);
    const link = await linkRow(bare);
    // Handed over on a staff device: from here on that staff sign-in does nothing until its password is entered again, as with signing.
    if (link?.kiosk) await lockHandedOver(r, link.created_by, link.agency_id);
    if (link?.kind === 'assignment' && item === null) {
      if (link.expires_at.getTime() < now().getTime()) throw new HttpError(410, 'link_expired', 'This link has expired. Ask your care team for a new one.');
      const [a] = await query<{ name: string; member_id: string; items: AssignmentItem[]; language: string; status: string; agency: string; timezone: string; settings: Record<string, unknown> }>(`select s.name, s.member_id, s.items, s.language, s.status, a.name as agency, a.timezone, a.settings from o_form_assignment s join agency a on a.id = s.agency_id where s.id = $1 and s.agency_id = $2 and s.deleted_at is null`, [link.target_id, link.agency_id]);
      if (!a || a.status === 'cancelled') throw new HttpError(410, 'link_expired', 'This link no longer works. Ask your care team for a new one.');
      const states = await itemStates(link.agency_id, a.member_id, a.items, (await import('../../lib/agency-date.js')).dayIn(a.timezone, now()));
      return { list: { title: a.name, agency: a.agency, language: a.language, theme: themeOf((await import('./governance.js')).formSettings(a.settings)), items: states.map((s, i) => ({ index: i, kind: s.kind, name: s.name, state: s.state, required: s.required })) } };
    }
    const { row, def } = await byToken(token);
    const [a] = await query<{ name: string; settings: Record<string, unknown>; rules: unknown }>(`select a.name, a.settings, f.rules from agency a join o_form_definition f on f.id = $2 where a.id = $1`, [row.agency_id, row.form_id]);
    return { ...formFor(row, def, Boolean(link && link.identity_check !== 'none')), agency: a!.name, theme: themeOf((await import('./governance.js')).formSettings(a!.settings), rulesOf(a!)) };
  });
  app.post('/api/public/forms/:token', async (r) => {
    limit(r, 600);
    const token = await gated(r);
    const body = fillInput.parse(r.body);
    const { row, def } = await byToken(token);
    const link = await linkRow(splitToken(token).token);
    return saveFor(row, def, body.answers, body.submit, 'link', { known: Boolean(link && link.identity_check !== 'none'), confirmed: body.confirmed });
  });
  // The turn on a handed-over device is over, because it was finished or left: the link stops working, and nothing can be read through it again.
  app.post('/api/public/forms/:token/end', async (r) => {
    limit(r, 60);
    const link = await linkRow(splitToken(tokenOf(r)).token);
    if (link?.kiosk) await query(`delete from form_link where token_hash = $1`, [link.token_hash]);
    return { ok: true };
  });
  app.post('/api/public/forms/:token/identity', async (r) => { limit(r, 30); return proveIdentity(tokenOf(r), z.object({ date_of_birth: z.string().max(10).optional(), code: z.string().max(12).optional() }).parse(r.body)); });
  const partOf = (r: FastifyRequest) => z.object({ part: z.literal('captions').optional() }).parse(r.query).part;
  const fieldOf = (r: FastifyRequest) => z.string().max(60).parse((r.params as { field: string }).field);
  app.get('/api/public/forms/:token/pdf/:field', async (r, reply) => { limit(r, 120); const token = tokenOf(r); await gate(token, proofOf(r) ?? z.object({ proof: z.string().max(80).optional() }).parse(r.query).proof); const { row, def } = await byToken(token); return inline(reply, await fileFor(row.agency_id, def, fieldOf(r), partOf(r)), r.headers.range); });
  app.get('/api/public/forms/:token/addresses', async (r) => { limit(r, 400); const { row } = await byToken(await gated(r)); return { found: await suggestAddresses(addressQuery.parse(r.query).q) }; });
  app.post('/api/public/forms/:token/files/:field', async (r) => {
    limit(r, 60);
    const { row, def } = await byToken(await gated(r));
    return oneFile(r, (name, received) => storeAnswerFile(row, def, z.string().max(60).parse((r.params as { field: string }).field), name, received));
  });

  // ----- On the member website -----
  app.get('/api/portal/forms/:id', async (r) => {
    const view = await requireView(r); memberMay(view, false);
    const { row, def } = await memberRow(view, idParam(r));
    const settings = await settingsNow(view.agency.id);
    // Answers carried from the member's last copy are theirs: a helper who may see to-dos does not read them.
    // Their own facts from the record, to confirm: to the member alone, never to a helper, whatever the helper may see.
    const facts = view.self ? await ownFacts(row, def) : {};
    return { ...formFor(row, def, view.self, facts), packet: await packetPlace(view, row.id), ctx: { member: { first_name: view.member.first_name } }, theme: themeOf(settings) };
  });
  app.get('/api/portal/forms/addresses', async (r) => { const view = await requireView(r); memberMay(view, false); return { found: await suggestAddresses(addressQuery.parse(r.query).q) }; });
  app.post('/api/portal/forms/:id', async (r) => {
    const view = await requireView(r); memberMay(view, true);
    const body = fillInput.parse(r.body);
    const { row, def } = await memberRow(view, idParam(r));
    const { request, ...sent } = await saveFor(row, def, body.answers as Answers, body.submit, 'member_website', { known: view.self, confirmed: body.confirmed, helper: view.self ? null : view.actorName, facts: view.self ? await ownFacts(row, def) : {} }) as { request?: string | null; sign?: string | null };
    // The member signs from here, on their own sign-in, by the same step as from their to-dos. A helper is never given the member's page.
    if (view.self && request) sent.sign = await openRequest(view, request).then((o) => o.path).catch(ifRefused(null));
    return sent;
  });
  app.get('/api/portal/forms/:id/pdf/:field', async (r, reply) => { const view = await requireView(r); memberMay(view, false); const { def } = await memberRow(view, idParam(r)); return inline(reply, await fileFor(view.agency.id, def, fieldOf(r), partOf(r))); });
  app.post('/api/portal/forms/:id/files/:field', async (r) => {
    const view = await requireView(r); memberMay(view, true);
    const { row, def } = await memberRow(view, idParam(r));
    return oneFile(r, (name, received) => storeAnswerFile(row, def, z.string().max(60).parse((r.params as { field: string }).field), name, received));
  });
}
