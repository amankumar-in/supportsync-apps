// The member app's own API (/api/portal/...). Members and their helpers sign in as themselves; staff never use these
// routes. Staff manage a member's app access under /api/members/:id/portal/..., with their own permissions, and can
// look at what the member or a helper would see (a preview that changes nothing).
import { emailArrives } from '../modules/messaging/channel.js';
import { phoneText } from '../lib/words.js';
import { button, hello, mailIn, small } from '../modules/messaging/mail.js';
import { messagingSettings } from '../modules/messaging/settings.js';
import { outsideRecords } from '../modules/portal/outside-records.js';
import { discreetFor } from '../modules/messaging/discreet.js';
import * as security from '../modules/portal/security.js';
import * as recovery from '../modules/portal/recovery.js';
import * as stepUp from '../modules/portal/step-up.js';
import { requireProof } from '../modules/portal/step-up.js';
import { auth } from '../auth/auth.js';
import { fromNodeHeaders } from 'better-auth/node';
import { sharedRecords } from '../modules/portal/shared.js';
import { limitTries } from '../lib/tries.js';
import '../modules/portal/settings.js';
import { earlierTime, openOffers, takeOffer } from '../modules/portal/waitlist.js';
import { referInput, referSomeone } from '../modules/portal/refer.js';
import { bookAgain, bookingChoices, registerForGroup, setFavorite, startBooking } from '../modules/portal/self-booking.js';
import { portalAddCard, portalBilling, portalPay, portalPlan, portalPlanCheck, portalReceiptPdf, portalStartPlan, portalStatement, portalStatementPdf, portalStopPlan, portalSuperbill } from '../modules/billing/portal-billing.js';
import type { Paper } from '../modules/billing/member-papers.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { memberSite } from '../modules/portal/links.js';
import { sendUpload } from '../modules/messaging/files.js';
import * as release from '../modules/portal/release.js';
import { now } from '../lib/clock.js';
import { requireMember, type Ctx } from '../lib/context.js';
import { query } from '../db/client.js';
import { badRequest, conflict, forbidden, notFound, ifMissing } from '../lib/errors.js';
import { discard, receive } from '../modules/documents/storage.js';
import * as rights from '../modules/compliance/member-app.js';
import { askRefill, health, newResults } from '../modules/portal/health.js';
import { myConsents, setElectronic, stopConsent } from '../modules/consents/portal.js';
import { getProfile, PROFILE_FIELDS, saveProfile, type ProfileInput } from '../modules/portal/profile.js';
import * as portal from '../modules/portal/service.js';
import { UPLOAD_CATEGORIES } from '../modules/portal/access.js';
import { memberCoverage, sendCard } from '../modules/portal/coverage.js';
import { receiveCard } from '../modules/cards/receive.js';
import { decideChange } from '../modules/portal/changes.js';
import { answerCheckIn, checkIn } from '../modules/portal/checkin.js';
import { addPiece, finishUpload, startUpload, UPLOAD_PIECE } from '../modules/portal/uploads.js';
import { staffQueue } from '../modules/portal/queue.js';
import { askRelease, myReleases, RELEASE_CATEGORIES, sendReleaseForm } from '../modules/portal/releases.js';
import { shareDocument, staffDocuments, unshareDocument } from '../modules/portal/sharing.js';
import * as wired from '../modules/portal/wired.js';
import { sendToPerson } from '../modules/messaging/send.js';
import { queueOutbox } from '../modules/scheduling/tables.js';
import { getRecord } from '../platform/engine.js';
import { safeContactProblem } from '../modules/programs/groups.js';
import { HttpError } from '../lib/errors.js';
import { agencyToday, refusePastDue } from '../lib/agency-date.js';
import { every, once, type Job } from '../lib/jobs.js';

let overdueTimer: Job | null = null;
const uuid = z.string().uuid();
const id = z.object({ id: uuid });
const token = z.object({ token: z.string().min(12).max(80) });
/** A refusal to prove is an answer here, not an error: what needs proof is left out. */
const ifProof = (error: unknown): boolean => { if (error instanceof HttpError && error.code === 'prove_again') return false; throw error; };
const note = z.object({ note: z.string().max(1000).nullable().optional() });

/** Everything the member app's first screen shows, in one answer. Each part is empty rather than an error when the
 *  person may not see it or the agency does not use it. */
/** A member's private to-do shows what it is about only after they showed it is them (PORT-183). */
const closedUntilProven = <T extends { only_you?: boolean }>(view: portal.View, proven: boolean, list: T[]): T[] =>
  (proven ? list : list.map((t) => (t.only_you ? { ...t, title: view.lang === 'es' ? 'Privado' : 'Private', detail: null, question: null, sent: null, return_reason: null } : t)));

async function home(view: portal.View, proven: boolean) {
  const quiet = async <T>(work: () => Promise<T>, empty: T): Promise<T> => work().catch(ifMissing(empty));
  const [todos, toSign, forms, appointments, messages, results, balance, offerTexts, documents] = await Promise.all([
    quiet(() => portal.listTodos(view), { open: [], waiting: [], sent: [], reading: [] } as Awaited<ReturnType<typeof portal.listTodos>>),
    quiet(() => wired.listToSign(view), [] as Awaited<ReturnType<typeof wired.listToSign>>),
    quiet(() => wired.listForms(view), [] as Awaited<ReturnType<typeof wired.listForms>>),
    quiet(() => wired.listAppointments(view), { available: false, upcoming: [], past: [] } as Awaited<ReturnType<typeof wired.listAppointments>>),
    quiet(() => portal.newMessageLines(view), [] as Awaited<ReturnType<typeof portal.newMessageLines>>),
    quiet(() => newResults(view), { n: 0, at: null as Date | null }),
    // What the member owes, for someone who may see bills (PORT-076). The sum itself comes from memberAccount.
    view.scopes.includes('billing') ? quiet(async () => { const b = await portalBilling(view); return b.available ? b.balance : 0; }, 0) : 0,
    quiet(() => wired.offerTextAgreement(view), false),
    quiet(() => wired.listDocuments(view), { available: false, documents: [] } as Awaited<ReturnType<typeof wired.listDocuments>>),
  ]);
  const visitsToAnswer = appointments.upcoming.filter((a) => a.can_confirm && a.response === 'no_reply').length;
  // What arrived and was not opened yet, newest first (COMM-240).
  const news = [
    ...messages.map((m) => ({ kind: 'message' as const, id: m.id, at: m.at.toISOString(), n: m.n, name: m.name })),
    ...(documents.documents as Array<{ id: string; name: string; date: string; is_new: boolean }>).filter((d) => d.is_new).map((d) => ({ kind: 'document' as const, id: d.id, at: String(d.date), n: 1, name: proven ? d.name : view.lang === 'es' ? 'Documento nuevo' : 'New document' })),
    ...(results.at ? [{ kind: 'result' as const, id: 'results', at: results.at.toISOString(), n: results.n, name: '' }] : []),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return { todos: closedUntilProven(view, proven, todos.open), waiting: closedUntilProven(view, proven, todos.waiting), sent: closedUntilProven(view, proven, todos.sent), toSign, forms, nextAppointment: (proven ? appointments.upcoming : wired.withoutPlaces(appointments.upcoming))[0] ?? null, appointmentsAvailable: appointments.available, visitsToAnswer, offerTexts, news, unread: messages.reduce((n, m) => n + m.n, 0), newResults: results.n, balance };
}

/** Staff who may see the member may see their app status; changing it needs the right to change the member. */
async function staff(request: FastifyRequest, memberId: string, level: 'view' | 'edit'): Promise<Ctx> {
  const ctx = await requireMember(request);
  await getRecord(ctx, 'member', memberId);
  if (!ctx.can(`member.${level}`)) throw forbidden(level === 'view' ? 'Your role cannot see members.' : 'Your role cannot change a member’s app access.');
  return ctx;
}

export async function portalRoutes(app: FastifyInstance) {
  /** The signed-in view, after the person showed recently enough that it is them (modules/portal/step-up.ts). */
  const sure = async (request: FastifyRequest) => { const view = await portal.requireView(request); await requireProof(request, view); return view; };
  /** Asks again only when a way to reach the member is really changed, not when a form sends it back as it was. */
  const reaching = async (request: FastifyRequest, fields: Array<'phone' | 'email' | 'safe_number'>) => {
    const view = await portal.requireView(request); const body = (request.body ?? {}) as Record<string, unknown>; const m = view.member;
    const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '').slice(-10);
    const changed = fields.some((f) => body[f] !== undefined && (f === 'email' ? String(body[f] ?? '').trim().toLowerCase() !== String(m.email ?? '').toLowerCase() : digits(body[f]) !== digits(f === 'phone' ? m.phone : m.safe_phone)));
    if (changed) await requireProof(request, view, { strong: true });
    return view;
  };
  // Once a day: a to-do past its due date with no response becomes one follow-up for staff.
  app.addHook('onReady', async () => {
    if (process.env.DISABLE_JOBS === 'true' || overdueTimer) return;
    const tick = () => portal.flagOverdueTodos().then((n) => { if (n) app.log.info({ todos: n }, 'Overdue member to-dos flagged'); }).catch((e: Error) => app.log.error({ error: e.message }, 'Overdue to-do check failed'));
    overdueTimer = every(tick, 6 * 60 * 60 * 1000);
    once(tick, 60_000);
  });
  // ----- Before sign-in: whose website this is -----
  app.get<{ Querystring: { agency?: string } }>('/api/portal/face', async (request) => { limitTries(request, 'portal-face', 30); return portal.faceOf(z.object({ agency: z.string().regex(/^[a-z0-9-]{1,80}$/i).optional() }).parse(request.query).agency ?? null); });
  // ----- Setting up: the invitation link -----
  app.get<{ Params: { token: string } }>('/api/portal/invite/:token', async (request) => portal.inviteState(token.parse(request.params).token));
  /** Whether this browser holds a staff sign-in: an in-person set-up never creates the member's sign-in there (PORT-010). */
  const staffSignedIn = (request: FastifyRequest) => requireMember(request).then(() => true, () => false);
  app.post<{ Params: { token: string } }>('/api/portal/invite/:token', async (request) => portal.acceptInvite(token.parse(request.params).token,
    z.object({ password: z.string().max(200).optional(), email: z.string().max(200).nullable().optional(), date_of_birth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), lang: z.enum(['en', 'es']).optional(), language_chosen: z.boolean().optional(), spoken_language: z.string().regex(/^[a-z_]{2,40}$/).nullable().optional(), code: z.string().max(20).nullable().optional(), accept_terms: z.boolean().optional() }).parse(request.body), request, await staffSignedIn(request)));
  app.post<{ Params: { token: string } }>('/api/portal/invite/:token/call-me', async (request) => portal.inviteCall(token.parse(request.params).token, request.ip));

  // ----- The signed-in member or helper -----
  app.get('/api/portal/me', async (request) => portal.describeMe(request));
  app.post('/api/portal/contact-confirmed', async (request) => portal.confirmContact(await portal.requireView(request)));
  app.post('/api/portal/terms', async (request) => portal.acceptTerms(await portal.requireView(request)));
  app.get('/api/portal/home', async (request) => { const view = await portal.requireView(request); return home(view, await provenNow(request, view)); });

  app.get('/api/portal/todos', async (request) => {
    const view = await portal.requireView(request); const list = await portal.listTodos(view); const proven = await provenNow(request, view);
    return { ...list, open: closedUntilProven(view, proven, list.open), waiting: closedUntilProven(view, proven, list.waiting), reading: closedUntilProven(view, proven, list.reading), sent: closedUntilProven(view, proven, list.sent) };
  });
  app.get<{ Params: { id: string } }>('/api/portal/todos/:id', async (request) => {
    const view = await portal.requireView(request); const todo = await portal.getTodo(view, id.parse(request.params).id);
    if (todo.only_you) await requireProof(request, view);
    return todo;
  });
  // The home address a to-do asks about: the member's own, after asking who is there. A helper is never shown it.
  app.get<{ Params: { id: string } }>('/api/portal/todos/:id/address', async (request) => {
    const view = await sure(request);
    const todo = await portal.getTodo(view, id.parse(request.params).id);
    if (todo.shows !== 'address' || !view.self) return { address: null };
    const p = await getProfile(view);
    return { address: p.address_private ? null : [p.street, p.unit, p.city, [p.state, p.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') || null };
  });
  app.post<{ Params: { id: string } }>('/api/portal/todos/:id/respond', async (request) => portal.respondTodo(await portal.requireView(request), id.parse(request.params).id,
    z.object({ text: z.string().max(4000).nullable().optional(), choice: z.string().max(200).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/portal/todos/:id/call-me', async (request) => portal.callMeTodo(await portal.requireView(request), id.parse(request.params).id));
  // A to-do that asks for a photo or a paper: the file is kept first, then the to-do is answered with it.
  app.post<{ Params: { id: string } }>('/api/portal/todos/:id/upload', async (request) => {
    const view = await portal.requireView(request);
    const todo = id.parse(request.params).id;
    // Before anything is kept: a to-do this person may not answer, or already answered, takes no file.
    await portal.assertCanRespond(view, todo);
    if (!request.isMultipart()) throw badRequest('Choose a file to send.');
    const part = await request.file();
    if (!part) throw badRequest('Choose a file to send.');
    // What kind of paper it is comes as a field ahead of the file.
    const category = z.enum(UPLOAD_CATEGORIES).catch('other').parse((part.fields.category as { value?: unknown } | undefined)?.value);
    const received = await receive(part.file);
    try {
      const file = await wired.storeUpload(view, part.filename || 'Upload', received, await portal.uploadAbout(view, todo));
      return await portal.respondTodo(view, todo, { file, category });
    } finally { await discard(received); }
  });

  // Signed notes of the types the agency shares, and the safety and crisis plans the member agreed to see (modules/portal/shared.ts).
  app.get('/api/portal/shared', async (request) => sharedRecords(await portal.requireView(request)));
  // The same file in pieces: a dropped connection sends only what is missing.
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: UPLOAD_PIECE + 1024 }, (_request, body, done) => done(null, body));
  app.post<{ Params: { id: string } }>('/api/portal/todos/:id/uploads', async (request) => startUpload(await portal.requireView(request), id.parse(request.params).id,
    z.object({ name: z.string().min(1).max(200), size: z.number().int().positive(), sha256: z.string().regex(/^[0-9a-f]{64}$/) }).parse(request.body)));
  app.put<{ Params: { id: string }; Querystring: { at?: string } }>('/api/portal/uploads/:id', async (request) => addPiece(await portal.requireView(request), uuid.parse(request.params.id), z.coerce.number().int().min(0).parse(request.query.at), request.body));
  app.get('/api/portal/releases', async (request) => myReleases(await portal.requireView(request)));
  app.post('/api/portal/releases', async (request) => {
    const body = z.object({ recipient: z.string().trim().min(1, 'Recipient is required.').max(200), contact: z.string().trim().min(1, 'Contact method is required.').max(300), what: z.string().trim().min(1, 'Enter what to send.').max(500), purpose: z.string().trim().min(1, 'Say why.').max(300), categories: z.array(z.enum(RELEASE_CATEGORIES)).min(1, 'Choose what may be sent.'), until_on: z.iso.date() }).parse(request.body);
    return askRelease(await sure(request), body);
  });
  app.post<{ Params: { id: string; release: string } }>('/api/members/:id/portal/releases/:release/form', async (request) =>
    sendReleaseForm(await staff(request, member(request), 'edit'), member(request), uuid.parse(request.params.release)));
  app.post('/api/portal/documents/uploads', async (request) => {
    const body = z.object({ name: z.string().min(1).max(200), size: z.number().int().positive(), sha256: z.string().regex(/^[0-9a-f]{64}$/) }).parse(request.body);
    return startUpload(await portal.requireView(request), null, body);
  });
  app.post<{ Params: { id: string } }>('/api/portal/uploads/:id/finish', async (request) => finishUpload(await portal.requireView(request), uuid.parse(request.params.id), z.object({ category: z.enum(UPLOAD_CATEGORIES).catch('other') }).parse(request.body).category));

  /** Whether this sign-in showed recently enough who is there; signing in counts. */
  const provenNow = async (request: FastifyRequest, view: portal.View) => requireProof(request, view).then(() => true, ifProof);
  app.get('/api/portal/messages', async (request) => { const view = await portal.requireView(request); return portal.listMessages(view, await provenNow(request, view)); });
  /** Asks who is there, so that a sensitive conversation can be read. */
  app.post('/api/portal/messages/unlock', async (request) => { await requireProof(request, await portal.requireView(request)); return { ok: true }; });
  app.post('/api/portal/messages', async (request) => portal.sendMessage(await portal.requireView(request), z.object({
    body: z.string().max(4000), thread_id: uuid.nullable().optional(), topic: z.enum(portal.MESSAGE_TOPICS).nullable().optional(), uploads: z.array(uuid).max(5).optional(), key: z.string().max(60).nullable().optional(),
  }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/portal/messages/threads/:id', async (request) => portal.markThread(await portal.requireView(request), uuid.parse(request.params.id), z.object({ saved: z.boolean().optional(), hidden: z.boolean().optional() }).parse(request.body)));
  app.post('/api/portal/messages/call-me', async (request) => portal.callInstead(await portal.requireView(request), z.object({ thread_id: z.string().uuid().nullable().optional() }).parse(request.body ?? {}).thread_id));
  app.post('/api/portal/messages/uploads', async (request) => {
    const file = z.object({ name: z.string().min(1).max(200), size: z.number().int().positive(), sha256: z.string().regex(/^[0-9a-f]{64}$/) }).parse(request.body);
    return startUpload(await portal.requireView(request), null, file, true);
  });
  app.get<{ Params: { id: string } }>('/api/portal/messages/files/:id', async (request, reply) => {
    const view = await portal.requireView(request); const file = await portal.messageFile(view, uuid.parse(request.params.id), await provenNow(request, view));
    return sendUpload(reply, file);
  });
  app.post('/api/portal/messages/read', async (request) => { const view = await portal.requireView(request); await portal.markMessagesRead(view, await provenNow(request, view)); return { ok: true }; });

  // Bills and payments (only where the agency has member billing on).
  app.get('/api/portal/billing', async (request) => portalBilling(await portal.requireView(request)));
  app.get<{ Params: { id: string } }>('/api/portal/billing/statements/:id', async (request) => portalStatement(await portal.requireView(request), id.parse(request.params).id));
  app.post('/api/portal/billing/pay', async (request) => portalPay(await portal.requireView(request), z.object({ amount: z.number().positive() }).parse(request.body).amount));
  // Saving a paper out of the website asks again who it is, like every other file with care in it.
  const file = (reply: FastifyReply, made: Paper) => reply.header('content-type', 'application/pdf').header('cache-control', 'no-store').header('content-disposition', `attachment; filename="${made.name}"`).send(made.bytes);
  app.get<{ Params: { id: string } }>('/api/portal/billing/receipts/:id/pdf', async (request, reply) => file(reply, await portalReceiptPdf(await sure(request), id.parse(request.params).id)));
  app.get<{ Params: { id: string } }>('/api/portal/billing/statements/:id/pdf', async (request, reply) => file(reply, await portalStatementPdf(await sure(request), id.parse(request.params).id)));
  app.get('/api/portal/billing/superbill', async (request, reply) => file(reply, await portalSuperbill(await sure(request), z.object({ from: z.iso.date(), to: z.iso.date() }).parse(request.query))));
  // A payment plan within the agency's limits, with automatic payments the member can stop (PORT-208).
  const planAsk = z.object({ installment: z.number().positive(), frequency: z.enum(['weekly', 'biweekly', 'monthly']), start_date: z.iso.date() });
  app.get('/api/portal/billing/plan', async (request) => portalPlan(await portal.requireView(request)));
  app.post('/api/portal/billing/plan/check', async (request) => portalPlanCheck(await portal.requireView(request), planAsk.parse(request.body)));
  app.post('/api/portal/billing/plan/card', async (request) => portalAddCard(await sure(request), z.object({ consented: z.boolean() }).parse(request.body).consented));
  app.post('/api/portal/billing/plan', async (request) => portalStartPlan(await sure(request), planAsk.extend({ method_id: z.uuid(), consented: z.boolean() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/portal/billing/plan/:id/stop', async (request) => portalStopPlan(await portal.requireView(request), id.parse(request.params).id));
  // Insurance: what is on file, and a photo of a new card for staff to review.
  app.get('/api/portal/coverage', async (request) => memberCoverage(await portal.requireView(request)));
  app.post('/api/portal/coverage/card', async (request) => {
    const view = await portal.requireView(request);
    const { front, back, fields } = await receiveCard(request, view.agency.id);
    return sendCard(view, { front, back }, z.string().trim().max(500).optional().parse(fields.note) || null);
  });
  app.get('/api/portal/appointments', async (request) => {
    const view = await portal.requireView(request); const list = await wired.listAppointments(view);
    const shown = await provenNow(request, view) ? list : { ...list, upcoming: wired.withoutPlaces(list.upcoming), past: wired.withoutPlaces(list.past) };
    return { ...shown, offers: list.available ? await openOffers(view) : [] };
  });
  /** Asks who is there, so that the address and the video link of a visit can be shown. */
  app.post('/api/portal/appointments/unlock', async (request) => { await requireProof(request, await portal.requireView(request)); return { ok: true }; });
  app.post<{ Params: { id: string } }>('/api/portal/appointments/offers/:id/accept', async (request) => takeOffer(await portal.requireView(request), z.string().uuid().parse(request.params.id)));
  app.post<{ Params: { id: string } }>('/api/portal/appointments/:id/earlier', async (request) => earlierTime(await portal.requireView(request), z.string().min(1).max(120).parse(request.params.id), z.object({ on: z.boolean() }).parse(request.body).on));
  app.post<{ Params: { id: string } }>('/api/portal/appointments/:id/confirm', async (request) => wired.confirmAppointment(await portal.requireView(request), z.string().min(1).max(120).parse(request.params.id)));
  app.get<{ Params: { id: string } }>('/api/portal/appointments/:id/check-in', async (request) => checkIn(await portal.requireView(request), z.string().min(1).max(120).parse(request.params.id)));
  app.post<{ Params: { id: string } }>('/api/portal/appointments/:id/check-in', async (request) => answerCheckIn(await portal.requireView(request), z.string().min(1).max(120).parse(request.params.id),
    z.object({ step: z.enum(['details', 'coverage', 'medicines']), ok: z.boolean(), note: z.string().max(1000).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/portal/appointments/:id/arrive', async (request) => wired.arriveAtAppointment(await portal.requireView(request), z.string().min(1).max(120).parse(request.params.id)));
  app.post('/api/portal/appointment-requests', async (request) => { const body = z.object({ reason: z.string().max(500).nullable().optional(), when: z.string().max(300).nullable().optional() }).parse(request.body ?? {}); return wired.requestAppointment(await portal.requireView(request), { reason: body.reason ?? null, when: body.when ?? null }); });
  app.get('/api/portal/booking', async (request) => { const view = await portal.requireView(request); return { time_zone: view.agency.timezone, ...(await bookingChoices(view)) }; });
  app.post('/api/portal/booking/start', async (request) => startBooking(await portal.requireView(request), z.object({ page_id: z.string().uuid(), appointment_type_id: z.string().uuid(), staff_id: z.string().max(80).nullable().optional() }).parse(request.body)));
  app.put<{ Params: { id: string } }>('/api/portal/booking/favorites/:id', async (request) => setFavorite(await portal.requireView(request), z.string().min(1).max(80).parse(request.params.id), z.object({ on: z.boolean() }).parse(request.body).on));
  app.post<{ Params: { id: string } }>('/api/portal/appointments/:id/again', async (request) => bookAgain(await portal.requireView(request), z.string().min(1).max(120).parse(request.params.id)));
  app.put<{ Params: { id: string } }>('/api/portal/groups/:id', async (request) => registerForGroup(await portal.requireView(request), z.string().min(1).max(120).parse(request.params.id), z.object({ on: z.boolean() }).parse(request.body).on));
  app.post<{ Params: { id: string } }>('/api/portal/appointments/:id/visit', async (request) => wired.joinVisit(await portal.requireView(request), z.string().min(1).max(120).parse(request.params.id), request.headers['user-agent'], z.object({ ask_staff: z.boolean().optional() }).parse(request.body ?? {}).ask_staff === true));
  app.post('/api/portal/prefs/texts', async (request) => wired.signTextAgreement(await sure(request)));
  app.post<{ Params: { id: string } }>('/api/portal/appointments/:id/consent', async (request) => wired.signVisitConsent(await sure(request), z.string().min(1).max(120).parse(request.params.id)));
  app.post<{ Params: { id: string } }>('/api/portal/appointments/:id/ask', async (request) => {
    const body = z.object({ ask: z.enum(['cancel', 'change', 'call', 'ride', 'interpreter']), note: z.string().max(1000).nullable().optional() }).parse(request.body);
    return wired.askAboutAppointment(await portal.requireView(request), z.string().min(1).max(120).parse(request.params.id), body.ask, body.note ?? null);
  });

  app.get('/api/portal/profile', async (request) => getProfile(await portal.requireView(request)));
  app.put('/api/portal/profile', async (request) => saveProfile(await reaching(request, ['phone', 'email']), z.object({
    ...Object.fromEntries(PROFILE_FIELDS.map((k) => [k, z.string().max(200).nullable().optional()])),
    emergency: z.object({ first_name: z.string().max(80), last_name: z.string().max(80), relationship: z.string().max(60).nullable(), phone: z.string().max(30) }).optional(),
  }).parse(request.body) as ProfileInput));

  // Consents the member gave, taking one back, and electronic documents on or off. Only the member themselves.
  const language = (value: unknown) => (z.object({ language: z.enum(['en', 'es']).default('en') }).parse(value ?? {}).language === 'es' ? 'spanish' as const : 'english' as const);
  app.get('/api/portal/consents', async (request) => { const view = await portal.requireView(request); return { ...await myConsents(view, language(request.query)), language_help: messagingSettings(view.agency).languageNotice }; });
  app.post<{ Params: { id: string } }>('/api/portal/consents/:id/stop', async (request) => {
    const view = await sure(request); const { request_id, ...result } = await stopConsent(view, id.parse(request.params).id, language(request.body));
    // The state's revocation is signed there and then.
    return { ...result, path: request_id ? (await wired.openRequest(view, request_id)).path : null };
  });
  // Saying yes is like signing, so it asks who you are; taking it back asks for the password itself, in its own dialog.
  app.post('/api/portal/electronic-documents', async (request) => { const body = z.object({ on: z.boolean(), password: z.string().max(200).optional() }).parse(request.body); return setElectronic(body.on ? await sure(request) : await portal.requireView(request), body.on, language(request.body), body.password); });

  app.post('/api/portal/language/call', async (request) => portal.askLanguageCall(await portal.requireView(request)));
  app.post('/api/portal/electronic-documents/call', async (request) => portal.askTermsCall(await portal.requireView(request)));

  app.get('/api/portal/sign', async (request) => wired.listToSign(await portal.requireView(request)));
  app.post<{ Params: { id: string } }>('/api/portal/sign/:id/open', async (request) => wired.openToSign(await sure(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/portal/sign/:id/online', async (request) => wired.signOnlineAgain(await portal.requireView(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/portal/sign/:id/call-me', async (request) => wired.callMeAboutSign(await portal.requireView(request), id.parse(request.params).id));
  app.get('/api/portal/forms', async (request) => wired.listForms(await portal.requireView(request)));
  app.post<{ Params: { id: string } }>('/api/portal/forms/:id/open', async (request) => wired.openForm(await portal.requireView(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/portal/forms/:id/call-me', async (request) => wired.callMeAboutForm(await portal.requireView(request), id.parse(request.params).id));

  // Any document, and what the chart says about health, is shown after the person showed recently enough that it is them (PORT-028, 149).
  app.get('/api/portal/documents', async (request) => wired.listDocuments(await sure(request)));
  app.get<{ Params: { id: string } }>('/api/portal/documents/:id/download', async (request, reply) => {
    const view = await sure(request);
    const file = await wired.downloadDocument(view, id.parse(request.params).id);
    const inline = (request.query as { view?: string }).view === '1' && /^(image\/(png|jpeg|gif|webp)|application\/pdf)$/.test(file.mime);
    return reply.header('content-type', file.mime).header('cache-control', 'no-store').header('x-content-type-options', 'nosniff')
      .header('content-disposition', `${inline ? 'inline' : 'attachment'}; filename="${file.name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(file.name)}`).send(file.data);
  });

  app.get('/api/portal/care-plan', async (request) => wired.carePlan(await sure(request)));
  app.post<{ Params: { id: string } }>('/api/portal/care-plan/steps/:id/done', async (request) => wired.reportStepDone(await portal.requireView(request), id.parse(request.params).id));
  app.get('/api/portal/notes', async (request) => release.memberNotes(await sure(request)));
  app.get<{ Params: { id: string } }>('/api/portal/notes/:id/file', async (request, reply) => {
    const file = await release.memberNoteFile(await sure(request), id.parse(request.params).id);
    return reply.header('content-type', file.mime).header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`).header('x-content-type-options', 'nosniff').send(file.data);
  });
  app.post<{ Params: { id: string } }>('/api/portal/notes/:id/review', async (request) => release.askNoteReview(await portal.requireView(request), id.parse(request.params).id));
  app.get('/api/portal/health/outside', async (request) => outsideRecords(await sure(request)));
  app.get('/api/portal/health', async (request) => health(await sure(request)));
  app.post<{ Params: { id: string } }>('/api/portal/health/medications/:id/refill', async (request) => askRefill(await portal.requireView(request), id.parse(request.params).id, z.object({ left: z.string().max(100).nullable().optional(), note: z.string().max(1000).nullable().optional() }).parse(request.body ?? {})));
  app.get('/api/portal/care-team', async (request) => wired.careTeam(await portal.requireView(request)));

  app.get('/api/portal/prefs', async (request) => portal.getPrefs(await portal.requireView(request)));
  app.put('/api/portal/prefs', async (request) => portal.savePrefs(await reaching(request, ['safe_number']), z.object({
    calls_voicemail: z.boolean().optional(), texts: z.boolean().optional(), email: z.boolean().optional(), mail: z.boolean().optional(), quiet_start: z.string().max(8).nullable().optional(), quiet_end: z.string().max(8).nullable().optional(),
    reading_language: z.string().max(40).optional(), spoken_language: z.string().max(40).optional(), lang: z.enum(['en', 'es']).optional(), best_time: z.string().max(200).nullable().optional(),
    unsafe_to_text: z.boolean().optional(), safe_number: z.string().max(30).nullable().optional(), discreet: z.boolean().optional(), app_language: z.string().max(5).optional(),
    notices: z.partialRecord(z.enum(['todo', 'appointment', 'message', 'document', 'bill']), z.object({ text: z.boolean().optional(), email: z.boolean().optional() })).optional(),
  }).passthrough().parse(request.body) as portal.PrefsInput));

  app.post('/api/portal/refer', async (request) => referSomeone(await portal.requireView(request), referInput.parse(request.body)));

  app.get('/api/portal/records-requests', async (request) => rights.listRecordsRequests(await portal.requireView(request)));
  app.post('/api/portal/records-requests', async (request) => rights.askForRecords(await portal.requireView(request),
    z.object({ want: z.enum(['inspect', 'copies', 'amendment', 'limit']), format: z.string().max(60).nullable().optional(), for_benefits_claim: z.boolean().optional(), note: z.string().max(2000).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/portal/records-requests/:id/disagree', async (request) => rights.disagree(await portal.requireView(request), id.parse(request.params).id, z.object({ words: z.string().trim().min(3).max(5000).nullable() }).parse(request.body).words));
  app.post<{ Params: { id: string } }>('/api/portal/records-requests/:id/second-review', async (request) => rights.askSecondReview(await portal.requireView(request), id.parse(request.params).id));
  const words = z.string().trim().min(3, 'Tell us what happened.').max(5000); const wanted = z.string().max(2000).nullable().optional();
  app.get('/api/portal/grievances', async (request) => rights.listGrievances(await portal.requireView(request)));
  app.post('/api/portal/grievances', async (request) => rights.fileGrievance(await portal.requireView(request), z.object({ topic: z.enum(rights.TOPICS), words, wanted, urgent: z.boolean().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/portal/grievances/:id/appeal', async (request) => rights.appealGrievance(await portal.requireView(request), id.parse(request.params).id, z.object({ words, wanted }).parse(request.body)));

  app.get('/api/portal/helpers', async (request) => portal.listHelpers(await portal.requireView(request)));
  app.post<{ Params: { id: string } }>('/api/portal/helpers/:id/stop', async (request) => portal.stopHelper(await sure(request), id.parse(request.params).id));
  app.post('/api/portal/helpers/ask', async (request) => portal.askAboutHelpers(await portal.requireView(request), note.parse(request.body ?? {}).note ?? null));
  app.get('/api/portal/security', async (request) => security.signIns(await portal.requireView(request), (await auth.api.getSession({ headers: fromNodeHeaders(request.headers) }))?.session.id ?? null));
  app.post('/api/portal/security/sign-out-all', async (request) => security.signOutEverywhere(await portal.requireView(request)));
  app.post('/api/portal/service/stop', async (request) => security.askToStop(await portal.requireView(request)));
  // Before sign-in, for the page a reset link opens: the link's token is what these answer to.
  const link = z.object({ token: z.string().min(10).max(200) });
  app.post('/api/portal/recovery/start', async (request) => recovery.recoveryStart(link.parse(request.body).token));
  app.post('/api/portal/recovery/text-code', async (request) => recovery.textCode(link.parse(request.body).token));
  app.get('/api/portal/prove', async (request) => stepUp.proofWays(request));
  app.post('/api/portal/prove/text', async (request) => stepUp.textProof(request));
  app.post('/api/portal/prove', async (request) => stepUp.prove(request, z.object({ passkey: z.record(z.string(), z.unknown()).optional(), password: z.string().max(200).optional(), code: z.string().max(12).optional() }).parse(request.body)));
  app.post('/api/portal/account/close', async (request) => portal.closeOwnAccount(await sure(request)));

  // ----- Staff: a member's app access -----
  const member = (request: FastifyRequest<{ Params: { id: string } }>) => uuid.parse(request.params.id);
  app.get<{ Params: { id: string } }>('/api/members/:id/portal', async (request) => portal.staffOverview(await staff(request, member(request), 'view'), member(request)));
  app.post<{ Params: { id: string } }>('/api/members/:id/portal/invites', async (request, reply) => {
    const body = z.object({ kind: z.enum(['link', 'assisted', 'sheet']), email: z.string().max(200).nullable().optional(), contact_id: uuid.nullable().optional(), identity_method: z.enum(portal.IDENTITY_METHODS).nullable().optional(), send: z.boolean().optional(), text: z.boolean().optional() }).parse(request.body);
    const ctx = await staff(request, member(request), 'edit');
    if (body.kind === 'link' && body.send === true) { const unsafe = await safeContactProblem(ctx.agency.id, member(request), agencyToday(ctx)); if (unsafe) throw conflict(unsafe); }
    const made = await portal.createInvite(ctx, member(request), body);
    const url = `${memberSite(ctx.agency)}${made.path}`;
    // A link invitation can be emailed from here. The email says nothing about care: only that an account is ready to set up.
    let emailed = false;
    if (body.kind === 'link' && body.send === true && body.email) {
      const quiet = await discreetFor(ctx.agency, member(request), 'email', url, 'en');
      await queueOutbox({
        agencyId: ctx.agency.id, channel: 'email', to: body.email.trim().toLowerCase(), subject: quiet ? quiet.subject : `Set up your account with ${ctx.agency.name}`, kind: 'portal_invite', memberId: member(request), userId: ctx.user.id, at: now(), meta: { staff: true },
        body: quiet ? quiet.body : mailIn('en', 'Set up your account', hello(null), `Your online account with ${ctx.agency.name} is ready. To start using it, choose a password.`, button('Set up your account', url, true),
          small(`This link works once and expires on ${made.expires_at.toLocaleDateString('en-US', { timeZone: ctx.agency.timezone, month: 'long', day: 'numeric', year: 'numeric' })}. If you didn’t expect this email, you can ignore it${ctx.agency.phone ? ` or call us at ${phoneText(ctx.agency.phone)}` : ''}.`)),
      });
      emailed = await emailArrives(ctx.agency.id);
    }
    // By text only with the member's or helper's agreement on record for that number; the send rules check it and say why not (PORT-014).
    let texted = false; let not_texted: string[] = [];
    if (body.kind === 'link' && body.text === true) {
      const answer = await sendToPerson({ agencyId: ctx.agency.id, userId: ctx.user.id, to: body.contact_id ? { helperId: body.contact_id } : { memberId: member(request) }, channel: 'sms', use: 'portal_invite', words: { en: url, es: url } });
      texted = answer.sent; if (!answer.sent) not_texted = answer.reasons;
    }
    reply.code(201);
    return { ...made, url, emailed, texted, not_texted };
  });
  // The invitation, grant or to-do named in the address must be this member's: access was checked for this member only.
  const ofMember = async (request: { params: { id: string } }, table: 'portal_invite' | 'portal_grant' | 'portal_todo', value: string) => { const id = uuid.parse(value); if (!(await query(`select 1 from ${table} where id = $1 and member_id = $2`, [id, uuid.parse(request.params.id)])).length) throw notFound(table === 'portal_todo' ? 'To-do' : table === 'portal_grant' ? 'Grant' : 'Invitation'); return id; };
  app.post<{ Params: { id: string; invite: string } }>('/api/members/:id/portal/invites/:invite/revoke', async (request) => { await portal.revokeInvite(await staff(request, member(request), 'edit'), await ofMember(request, 'portal_invite', request.params.invite)); return { ok: true }; });
  app.post<{ Params: { id: string } }>('/api/members/:id/portal/recovery-code', async (request) => recovery.staffCode(await staff(request, member(request), 'edit'), member(request), z.object({ account_id: uuid, identity_method: z.string().max(40), no_notice: z.string().max(500).nullish() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/members/:id/portal/revoke', async (request) => portal.revokeAccess(await staff(request, member(request), 'edit'), member(request), z.object({ reason: z.string().min(1).max(500) }).parse(request.body).reason));

  const grant = z.object({ contact_id: uuid.optional(), scopes: z.array(z.string().max(40)).max(12).optional(), basis: z.string().max(60).optional(), starts_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), expires_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), episodes: z.array(uuid).max(50).optional(), proof: z.string().max(1000).nullable().optional() });
  app.post<{ Params: { id: string } }>('/api/members/:id/portal/grants', async (request, reply) => { reply.code(201); return portal.saveGrant(await staff(request, member(request), 'edit'), member(request), null, grant.parse(request.body)); });
  app.put<{ Params: { id: string; grant: string } }>('/api/members/:id/portal/grants/:grant', async (request) => portal.saveGrant(await staff(request, member(request), 'edit'), member(request), await ofMember(request, 'portal_grant', request.params.grant), grant.parse(request.body)));
  app.post<{ Params: { id: string; grant: string } }>('/api/members/:id/portal/grants/:grant/approve', async (request) => portal.approveGrant(await staff(request, member(request), 'edit'), member(request), await ofMember(request, 'portal_grant', request.params.grant)));
  app.post<{ Params: { id: string; grant: string } }>('/api/members/:id/portal/grants/:grant/revoke', async (request) => portal.revokeGrant(await staff(request, member(request), 'edit'), await ofMember(request, 'portal_grant', request.params.grant), z.object({ reason: z.string().min(1).max(500) }).parse(request.body).reason));

  app.get('/api/members/portal-queue', async (request) => {
    const ctx = await requireMember(request);
    if (!ctx.can('member.view')) throw forbidden('Your role cannot see members.');
    return staffQueue(ctx, z.object({ member: uuid.optional() }).parse(request.query).member ?? null);
  });
  app.post<{ Params: { id: string } }>('/api/members/:id/portal/todos', async (request, reply) => {
    const body = z.object({ task_id: uuid.nullable().optional(), kind: z.string().min(1).max(40), title: z.string().min(1).max(200), detail: z.string().max(2000).nullable().optional(), question: z.string().max(1000).nullable().optional(), due_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), only_member: z.boolean().optional(), template_id: uuid.nullable().optional(), episode_id: uuid.nullable().optional(), fact: z.string().max(20).nullable().optional() }).parse(request.body);
    reply.code(201); const ctx = await staff(request, member(request), 'edit'); refusePastDue(ctx, body.due_on);
    return portal.createTodo(ctx, member(request), body);
  });
  app.post<{ Params: { id: string; change: string } }>('/api/members/:id/portal/changes/:change/action', async (request) => {
    const body = z.object({ action: z.enum(['verify', 'decline']), reason: z.string().max(500).nullable().optional(), no_notice_reason: z.string().max(500).nullable().optional() }).parse(request.body);
    return decideChange(await staff(request, member(request), 'edit'), member(request), uuid.parse(request.params.change), body.action, body.reason ?? null, body.no_notice_reason ?? null);
  });
  app.get<{ Params: { id: string } }>('/api/members/:id/portal/documents', async (request) => staffDocuments(await staff(request, member(request), 'view'), member(request)));
  app.put<{ Params: { id: string; document: string } }>('/api/members/:id/portal/documents/:document', async (request) => shareDocument(await staff(request, member(request), 'edit'), member(request), uuid.parse(request.params.document)));
  app.delete<{ Params: { id: string; document: string } }>('/api/members/:id/portal/documents/:document', async (request) => unshareDocument(await staff(request, member(request), 'edit'), member(request), uuid.parse(request.params.document)));
  // The file of an upload to-do that could not be filed in Documents, so nobody is ever asked to verify what they cannot see.
  app.get<{ Params: { id: string; todo: string } }>('/api/members/:id/portal/todos/:todo/file', async (request, reply) => {
    const file = await portal.staffTodoFile(await staff(request, member(request), 'view'), await ofMember(request, 'portal_todo', request.params.todo));
    return reply.header('content-type', file.mime).header('content-disposition', 'inline').header('x-content-type-options', 'nosniff').header('cache-control', 'private, no-store').send(file.data);
  });
  app.post<{ Params: { id: string; todo: string } }>('/api/members/:id/portal/todos/:todo/action', async (request) => {
    const body = z.object({ action: z.enum(['verify', 'return', 'cancel', 'reopen']), reason: z.string().max(500).nullable().optional() }).parse(request.body);
    return portal.staffTodoAction(await staff(request, member(request), 'edit'), await ofMember(request, 'portal_todo', request.params.todo), body.action, body.reason ?? null);
  });
  app.post<{ Params: { id: string; todo: string } }>('/api/members/:id/portal/todos/:todo/answer', async (request) => portal.staffAnswerTodo(await staff(request, member(request), 'edit'), await ofMember(request, 'portal_todo', request.params.todo),
    z.object({ text: z.string().max(4000).nullable().optional(), choice: z.string().max(200).nullable().optional(), method: z.enum(['in_person', 'phone']).nullable().optional(), present: z.string().max(200).nullable().optional(), document_id: uuid.nullable().optional() }).parse(request.body)));

  const thread = z.object({ thread: z.string().min(1).max(80).default('member') });
  app.get<{ Params: { id: string } }>('/api/members/:id/portal/messages', async (request) => portal.staffMessages(await staff(request, member(request), 'view'), member(request), thread.parse(request.query).thread));
  app.post<{ Params: { id: string } }>('/api/members/:id/portal/messages', async (request) => {
    const body = z.object({ thread: z.string().min(1).max(80).default('member'), body: z.string().min(1).max(4000) }).parse(request.body);
    return portal.staffSendMessage(await staff(request, member(request), 'edit'), member(request), body.thread, body.body);
  });

  // What the member, or one helper, would see right now. Read-only: a preview cannot answer, send or sign.
  app.get<{ Params: { id: string } }>('/api/members/:id/portal/preview', async (request) => {
    const ctx = await staff(request, member(request), 'view');
    const grantId = z.object({ grant: uuid.optional() }).parse(request.query).grant ?? null;
    const view = await portal.previewView(ctx, member(request), grantId);
    const quiet = async <T>(work: () => Promise<T>, empty: T): Promise<T> => work().catch(ifMissing(empty));
    return {
      as: view.actorName, self: view.self, scopes: view.scopes, ...(await home(view, false)),
      documents: await quiet(() => wired.listDocuments(view), { available: false, documents: [] }),
      carePlan: await quiet(() => wired.carePlan(view), null), careTeam: await quiet(() => wired.careTeam(view), null), health: await quiet(() => health(view), { available: false as const }),
      messages: await quiet(() => portal.listMessages(view), null),
      billing: await quiet(() => portalBilling(view), { available: false as const }),
    };
  });
}
