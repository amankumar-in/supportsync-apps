// What people hand to each other inside a visit: files in the chat, a picture of the member's video that they agreed to, a document to sign or a payment
// on the member's own screen, an interpreter, and the closing screen. Precedent: Doxy.me (file transfer, photo capture with consent) and Epic's telehealth visit.
// Requirements: docs/requirements, TELE-017, 029, 033, 040, 041, 044, 045.
import { keepFile } from '../../platform/kept-files.js';
import { phoneText } from '../../lib/words.js';
import { button, mailIn } from '../messaging/mail.js';
import { Readable } from 'node:stream';
import { query, queryAs } from '../../db/client.js';
import { across, enterAgency, enterTagsBy } from '../../db/scope.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord } from '../../platform/engine.js';
import { createDocument } from '../documents/files.js';
import { assertClean, checkFileType, cleanName, discard, keepBlob, receive, virusScanner } from '../documents/storage.js';
import { assign, memberAssignments, visitFormLink, type ItemState } from '../forms/assign.js';
import { publicBaseUrl, schedulingSettings } from '../scheduling/access.js';
import { expandRows, loadRows } from '../scheduling/events.js';
import { mostSensitive } from '../scheduling/notify.js';
import { openBytes, sealBytes, sessionOf } from './capture.js';
import { agencyOf, guestLink, hostVisit, refreshVisit, seatByTicket, writeLog, type SeatRow, type VisitRow } from './service.js';
import { visitSettings } from './settings.js';

const MB = 1024 * 1024;
const CHAT_KINDS = ['pdf', 'png', 'jpg', 'jpeg', 'heic', 'webp', 'gif', 'txt', 'doc', 'docx', 'xls', 'xlsx'];
const bytesOf = async (data: Buffer, name: string) => {
  const got = await receive(Readable.from(data) as Readable & { truncated?: boolean });
  return { got, type: (() => { try { return checkFileType(name, got.head); } catch (e) { void discard(got); throw e; } })() };
};
const inside = async (ticket: string): Promise<{ seat: SeatRow; visit: VisitRow; agency: AgencyRow }> => {
  // The seat says which agency this is, as at the door of the live room (hub.ts).
  const found = await across('public', () => seatByTicket(ticket)); if (found) { enterAgency(found.visit.agency_id); enterTagsBy('own link'); } const agency = found ? await agencyOf(found.visit.agency_id) : null;
  if (!found || !agency || found.seat.state !== 'admitted' || found.visit.status === 'ended') throw new HttpError(403, 'not_in_visit', 'Join the visit first.');
  return { ...found, agency };
};
export interface SharedFile { id: string; name: string; mime: string; size: number }

/** A file for everyone in the visit. It is checked like every upload, and nobody outside the visit can open it. */
export async function shareFile(ticket: string, input: { name: string; data: Buffer }): Promise<SharedFile & { from: SeatRow; visitId: string }> {
  const { seat, visit, agency } = await inside(ticket); const settings = visitSettings(agency);
  if (!settings.features.chat || !settings.features.files) throw conflict('Sending files is turned off for this agency.');
  const name = cleanName(input.name); if (!CHAT_KINDS.includes(name.split('.').pop()!.toLowerCase())) throw badRequest('This file type can’t be sent. Send a PDF, image, text, Word, or Excel file.');
  if (!input.data.length) throw badRequest('This file is empty.'); if (input.data.length > 10 * MB) throw badRequest('This file is larger than 10 MB.');
  const [n] = await query<{ n: number }>(`select count(*)::int as n from visit_file where visit_id = $1 and kind = 'chat'`, [visit.id]); if (n!.n >= 30) throw conflict('This visit already has 30 files.');
  const { got, type } = await bytesOf(input.data, name);
  try {
    await assertClean(got);
    const [row] = await query<{ id: string }>(`insert into visit_file (visit_id, agency_id, kind, seat_id, by_name, name, mime, size, sealed, scanned, at) values ($1,$2,'chat',$3,$4,$5,$6,$7,$8,$9,$10) returning id`, [visit.id, visit.agency_id, seat.id, seat.name, name, type.mime, input.data.length, await keepFile(visit.agency_id, input.data), virusScanner().connected ? 'clean' : 'not_scanned', now()]);
    await writeLog(visit, { kind: 'file_sent', seat, detail: { name } });
    return { id: row!.id, name, mime: type.mime, size: input.data.length, from: seat, visitId: visit.id };
  } finally { await discard(got).catch(() => undefined); }
}
export async function openShared(ticket: string, id: string): Promise<{ name: string; mime: string; data: Buffer }> {
  const { visit, seat } = await inside(ticket);
  const [row] = await query<{ name: string; mime: string; sealed: Buffer | null }>(`select name, mime, sealed from visit_file where id = $1 and visit_id = $2 and kind = 'chat'`, [id, visit.id]); if (!row?.sealed) throw notFound('File');
  await writeLog(visit, { kind: 'file_opened', seat, detail: { name: row.name } });
  return { name: row.name, mime: row.mime, data: row.sealed };
}
export async function keepChat(visitId: string, agencyId: string, byName: string, text: string): Promise<void> {
  await query(`insert into visit_chat (visit_id, agency_id, at, by_name, sealed) values ($1,$2,$3,$4,$5)`, [visitId, agencyId, now(), byName, await sealBytes(agencyId, Buffer.from(text))]);
}

/** After the visit: the chat and its files go to the member's documents when the agency keeps them, and are gone otherwise. */
export async function fileVisit(visitId: string): Promise<void> {
  const visit = await refreshVisit(visitId); const agency = visit ? await agencyOf(visit.agency_id) : null; if (!visit || !agency) return;
  const lines = await query<{ at: Date; by_name: string; sealed: Buffer }>(`select at, by_name, sealed from visit_chat where visit_id = $1 order by id`, [visit.id]);
  const files = await query<{ id: string; name: string; by_name: string; sealed: Buffer }>(`select id, name, by_name, sealed from visit_file where visit_id = $1 and kind = 'chat' and sealed is not null order by at`, [visit.id]);
  if (!lines.length && !files.length) return;
  if (visitSettings(agency).saveChat && visit.member_id) {
    const { ctxForUser } = await import('../reports/store.js'); const { systemCtxFor } = await import('../workflow/store.js');
    const ctx = (visit.host_id ? await ctxForUser(agency.id, visit.host_id) : null) ?? systemCtxFor(agency); const sensitive = (await sessionOf(visit)).tags.length > 0;
    const day = dayIn(agency.timezone, visit.started_at ? new Date(visit.started_at) : now()); const links = [{ object: 'calendar_event', recordId: visit.event_id }];
    if (lines.length) {
      const clock = new Intl.DateTimeFormat('en-US', { timeZone: agency.timezone, hour: 'numeric', minute: '2-digit' }); const body: string[] = [];
      for (const l of lines) body.push(`${clock.format(new Date(l.at))}  ${l.by_name}: ${(await openBytes(agency.id, l.sealed)).toString('utf8')}`);
      const { textToPdf } = await import('../documents/pdf.js'); const { createDocumentFromBuffer } = await import('../documents/files.js');
      const doc = await createDocumentFromBuffer(ctx, await textToPdf({ title: 'Visit chat', body: body.join('\n'), agencyName: agency.name }), { name: `Visit chat ${day}.pdf`, mime: 'application/pdf', memberId: visit.member_id, links, documentDate: day, sensitive, source: 'generated' });
      await query(`update video_visit set chat_document_id = $2 where id = $1`, [visit.id, doc.id]);
    }
    for (const f of files) {
      const { got, type } = await bytesOf(f.sealed, f.name); const kept = await keepBlob(agency.id, got, type.mime);
      const doc = await createDocument(ctx, { name: f.name, mime: type.mime, sha256: kept.sha256, size: kept.size, memberId: visit.member_id, links, documentDate: day, sensitive, note: `Sent in the visit chat by ${f.by_name}` });
      await query(`update visit_file set document_id = $2 where id = $1`, [f.id, doc.id]);
    }
    await writeLog(visit, { kind: 'chat_filed', label: 'System', detail: { messages: lines.length, files: files.length } });
  }
  await query(`update visit_file set sealed = null where visit_id = $1 and kind = 'chat'`, [visit.id]); await query(`delete from visit_chat where visit_id = $1`, [visit.id]);
}

// ----- a picture of the member's video -----
/** Keeps a picture the person agreed to on their own screen a moment ago. Without that yes nothing is saved. */
export async function saveSnapshot(ctx: Ctx, id: string, input: { grant: string; image: Buffer; note?: string | null }): Promise<{ document_id: string }> {
  const { visit } = await hostVisit(ctx, id); if (!ctx.can('note.create')) throw forbidden('Your role does not allow you to add to the chart.'); if (!visit.member_id) throw badRequest('This visit has no member.');
  if (!visitSettings(ctx.agency).features.snapshots) throw conflict('Pictures are turned off for this agency.');
  const { takeGrant } = await import('./hub.js'); const agreed = takeGrant(visit.id, input.grant, ctx.user.id); if (!agreed) throw conflict('The person hasn’t agreed to this picture, or their consent expired. Ask again.');
  if (input.image.length > 8 * MB) throw badRequest('The picture is larger than 8 MB.');
  const day = dayIn(ctx.agency.timezone, now()); const name = `Visit picture ${day}.jpg`; const { got, type } = await bytesOf(input.image, name); const kept = await keepBlob(ctx.agency.id, got, type.mime);
  const doc = await createDocument(ctx, { name, mime: type.mime, sha256: kept.sha256, size: kept.size, memberId: visit.member_id, links: [{ object: 'calendar_event', recordId: visit.event_id }], documentDate: day, sensitive: (await sessionOf(visit)).tags.length > 0,
    description: [input.note?.trim() || null, `${agreed.name} agreed on screen to this picture on ${day}.`].filter(Boolean).join(' ') });
  await query(`insert into visit_file (visit_id, agency_id, kind, by_name, name, mime, size, at, agreed, document_id) values ($1,$2,'snapshot',$3,$4,$5,$6,$7,$8,$9)`, [visit.id, visit.agency_id, ctx.user.name, name, type.mime, input.image.length, now(), JSON.stringify(agreed), doc.id]);
  await writeLog(visit, { kind: 'snapshot_saved', label: ctx.user.name, userId: ctx.user.id, detail: { agreed: agreed.name, document: doc.id } });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'visit.snapshot', object: 'member', recordId: visit.member_id, recordLabel: 'Visit picture', summary: `Picture saved. Agreed: ${agreed.name}`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { document_id: doc.id };
}

// ----- the whiteboard -----
/** Files the drawing of this visit with the member, as a picture. */
export async function saveWhiteboard(ctx: Ctx, id: string, image: Buffer): Promise<{ document_id: string }> {
  const { visit } = await hostVisit(ctx, id); if (!ctx.can('note.create')) throw forbidden('Your role does not allow you to add to the chart.'); if (!visit.member_id) throw badRequest('This visit has no member.');
  if (!visitSettings(ctx.agency).features.whiteboard) throw conflict('The whiteboard is turned off for this agency.');
  if (image.length > 8 * MB) throw badRequest('The picture is larger than 8 MB.');
  const day = dayIn(ctx.agency.timezone, now()); const name = `Whiteboard ${day}.png`; const { got, type } = await bytesOf(image, name); const kept = await keepBlob(ctx.agency.id, got, type.mime);
  const doc = await createDocument(ctx, { name, mime: type.mime, sha256: kept.sha256, size: kept.size, memberId: visit.member_id, links: [{ object: 'calendar_event', recordId: visit.event_id }], documentDate: day, sensitive: (await sessionOf(visit)).tags.length > 0, description: 'Whiteboard from a video visit' });
  await writeLog(visit, { kind: 'whiteboard_saved', label: ctx.user.name, userId: ctx.user.id, detail: { document: doc.id } });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'visit.whiteboard', object: 'member', recordId: visit.member_id, recordLabel: 'Whiteboard', summary: 'Whiteboard saved to documents', ip: ctx.ip, userAgent: ctx.userAgent });
  return { document_id: doc.id };
}

// ----- something for the member to do, on their own screen -----
/** What waits for this member and can be done without leaving the visit. */
export async function memberTasks(ctx: Ctx, id: string) {
  const { visit } = await hostVisit(ctx, id); if (!visit.member_id) return { to_sign: [], forms: [], more_forms: [], owes: null };
  const to_sign = ctx.can('signature_request.view') ? await query<{ request_id: string; signer_id: string; title: string; signer: string; status: string }>(`select r.id as request_id, s.id as signer_id, r.title, s.name as signer, s.status from o_signature_request r join sig_signer s on s.request_id = r.id
    where r.agency_id = $1 and r.member_id = $2 and r.deleted_at is null and r.status in ('sent', 'viewed', 'partly_signed') and s.kind <> 'staff' and s.status not in ('signed', 'declined') order by r.created_at desc limit 30`, [ctx.agency.id, visit.member_id]) : [];
  // Forms already asked of the member and not sent in yet, then every other form that a member may fill in.
  const asks = ctx.can('forms.assign') && ctx.can('form_assignment.view');
  const open = asks ? ((await memberAssignments(ctx, visit.member_id)).assignments as unknown as Array<{ id: string; name: string; status: string; items: ItemState[] }>).filter((a) => a.status === 'open' && a.items.some((i) => i.kind === 'form' && (i.state === 'open' || i.state === 'started'))) : [];
  const waiting = new Set(open.flatMap((a) => a.items.map((i) => i.form_id)));
  const more_forms = asks ? (await query<{ id: string; name: string }>(`select id, name from o_form_definition where agency_id = $1 and deleted_at is null and status = 'published' and 'member' = any(who_may_fill) order by name`, [ctx.agency.id])).filter((f) => !waiting.has(f.id)) : [];
  let owes: number | null = null;
  const { memberAccount, memberBillingSettings } = await import('../billing/member-billing.js'); const { processorFor } = await import('../billing/processor.js');
  if (ctx.can('billing.post') && memberBillingSettings(ctx).on && processorFor(ctx).connected) { const a = await memberAccount(ctx, visit.member_id); owes = a.balance > 0 ? a.balance : null; }
  return { to_sign, forms: open.map((a) => ({ assignment_id: a.id, name: a.name })), more_forms: more_forms.map((f) => ({ form_id: f.id, name: f.name })), owes };
}
/** Puts a document to sign, a form or a payment on the member's screen. The member signs, answers or pays; staff only offer it. */
export async function giveTask(ctx: Ctx, id: string, input: { seat: string; request_id?: string | null; signer_id?: string | null; assignment_id?: string | null; form_id?: string | null; amount?: number | null }): Promise<{ sent: true }> {
  const { visit } = await hostVisit(ctx, id); if (!visit.member_id) throw badRequest('This visit has no member.');
  const { pushTo, isInside } = await import('./hub.js'); if (!isInside(visit.id, input.seat)) throw conflict('This person is not in the visit.'); let task: { kind: 'sign' | 'form' | 'pay'; url: string; title: string };
  if (input.request_id && input.signer_id) {
    // The signing link leaves by the room, so the person in it must be known first.
    if (!visit.identity_check) throw conflict('Confirm who the member is before you give them a document to sign.');
    const [mine] = await query<{ title: string }>(`select title from o_signature_request where id = $1 and agency_id = $2 and member_id = $3`, [input.request_id, ctx.agency.id, visit.member_id]); if (!mine) throw notFound('Signature request');
    const { startInPerson } = await import('../documents/esign.js'); task = { kind: 'sign', url: (await startInPerson(ctx, input.request_id, input.signer_id, visit.id)).url, title: mine.title };
  } else if (input.assignment_id || input.form_id) {
    // A form holds what the member answered before, so it opens only for the member, once staff know it is them.
    if (!visit.identity_check) throw conflict('Confirm who the member is before you give them a form.');
    const [seat] = await query<{ role: string }>(`select role from visit_seat where id = $1 and visit_id = $2`, [input.seat, visit.id]); if (seat?.role !== 'member') throw conflict('Only the member can be given a form.');
    const given = input.assignment_id ? await getRecord(ctx, 'form_assignment', input.assignment_id) : (await assign(ctx, { memberId: visit.member_id, formId: input.form_id, episodeId: visit.episode_id, send: 'visit' })).assignment;
    if (given.member_id !== visit.member_id) throw notFound('Assigned form'); if (given.status !== 'open') throw conflict('This form is already complete.');
    task = { kind: 'form', url: await visitFormLink(ctx, { id: given.id, member_id: visit.member_id }), title: String(given.name) };
  } else if (input.amount) {
    const { startPayment } = await import('../billing/processor.js'); task = { kind: 'pay', url: (await startPayment(ctx, { memberId: visit.member_id, amount: input.amount, source: 'staff' })).url, title: `$${input.amount.toFixed(2)}` };
  } else throw fieldError('request_id', 'Select what the member should do.');
  if (!pushTo(visit.id, input.seat, { t: 'task', ...task, from: ctx.user.name })) throw conflict('This person is not in the visit.');
  await writeLog(visit, { kind: { sign: 'document_offered', form: 'form_offered', pay: 'payment_offered' }[task.kind], label: ctx.user.name, userId: ctx.user.id, detail: { title: task.title } });
  return { sent: true };
}

// ----- an interpreter -----
/** Asks the agency's interpreter service for somebody now. The message holds a language and a one-time link: no member, no reason. */
export async function askInterpreter(ctx: Ctx, id: string, language: string) {
  const { visit } = await hostVisit(ctx, id); const service = visitSettings(ctx.agency).interpreter; const wanted = language.trim().slice(0, 60); if (!wanted) throw fieldError('language', 'Language is required.');
  if (!service) throw conflict('No interpreter service is set up. Invite an interpreter with a guest link.');
  const link = visit.place === 'video' && visit.status !== 'ended' ? (await guestLink(ctx, id, `Interpreter, ${wanted}`)).url : null;
  if (service.email) {
    const { queueOutbox } = await import('../scheduling/tables.js');
    await queueOutbox({ agencyId: ctx.agency.id, channel: 'email', to: service.email, subject: `Interpreter needed now: ${wanted}`, body: mailIn('en', 'Interpreter needed now', `${ctx.agency.name} needs an interpreter right away.`, { kind: 'facts', facts: [{ label: 'Language', value: wanted }, { label: 'Asked by', value: ctx.user.name }, ...(!link && ctx.agency.phone ? [{ label: 'Call back', value: phoneText(ctx.agency.phone) }] : [])] }, link ? button('Join the video visit', link, true) : ctx.agency.phone ? null : 'Please call the agency back.'), eventId: visit.event_id, userId: ctx.user.id, kind: 'interpreter_request', at: now(), meta: { staff: true } });
  }
  await writeLog(visit, { kind: 'interpreter_asked', label: ctx.user.name, userId: ctx.user.id, detail: { language: wanted, service: service.name, sent: Boolean(service.email) } });
  return { service, sent: Boolean(service.email), link };
}

// ----- the end -----
/** What the closing screen tells a member: their next appointment and where to say how it went. Nothing for a member whose appointments must not show on a screen. */
export async function closingFor(visit: VisitRow, seat: SeatRow): Promise<{ next: { start: string; timeZone: string; video: boolean } | null; feedback: string | null; todos: string | null }> {
  const none = { next: null, feedback: null, todos: null }; const agency = await agencyOf(visit.agency_id); if (seat.role !== 'member' || !agency || !visit.member_id) return none;
  const [m] = await query<{ safety_hold: boolean | null; safety_flags: string[] | null; confidential_address: boolean | null; is_minor_consent: boolean | null }>(`select safety_hold, safety_flags, confidential_address, is_minor_consent from o_member where id = $1 and agency_id = $2`, [visit.member_id, agency.id]);
  const [event] = await query<{ confirm_token: string | null; end_at: Date }>(`select confirm_token, end_at from o_calendar_event where id = $1 and agency_id = $2`, [visit.event_id, agency.id]);
  const feedback = event?.confirm_token && schedulingSettings(agency).feedback_after_visit ? `${publicBaseUrl()}/feedback/${event.confirm_token}` : null; const todos = seat.portal_account_id ? '/member/plan' : null;
  if (!m || m.safety_hold || mostSensitive(m as Parameters<typeof mostSensitive>[0]) || !visitSettings(agency).showNext) return { ...none, feedback, todos };
  const from = new Date(Math.max(now().getTime(), event ? new Date(event.end_at).getTime() : 0)); const to = new Date(from.getTime() + 120 * 86400_000);
  const rows = (await loadRows(agency.id, from, to, { memberIds: [visit.member_id] })).filter((r) => r.kind === 'appointment' && r.member_id === visit.member_id && r.id !== visit.event_id && ['scheduled', 'confirmed'].includes(r.status));
  const next = (await expandRows(agency.id, rows, from, to, agency.timezone)).instances.filter((i) => i.start > from).sort((a, b) => a.start.getTime() - b.start.getTime())[0];
  return { next: next ? { start: next.start.toISOString(), timeZone: next.row.time_zone || agency.timezone, video: next.row.location_type === 'telehealth' } : null, feedback, todos };
}

// ----- pictures and videos of the waiting room -----
export async function addWaitingMedia(ctx: Ctx, input: { name: string; data: Buffer }): Promise<{ id: string; name: string; kind: 'image' | 'video' }> {
  if (!ctx.can('setup.customize')) throw forbidden('Your role does not allow you to change this.');
  const name = cleanName(input.name); const { got, type } = await bytesOf(input.data, name); await discard(got); const video = type.mime === 'video/mp4';
  if (!video && !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(type.mime)) throw badRequest('Use a PNG, JPG, WebP or GIF picture, or an MP4 video.');
  if (input.data.length > (video ? 25 : 3) * MB) throw badRequest(video ? 'The video is larger than 25 MB.' : 'The picture is larger than 3 MB.');
  const [row] = await query<{ id: string }>(`insert into visit_media (agency_id, name, mime, bytes, size, made_by, made_at) values ($1,$2,$3,$4,$5,$6,$7) returning id`, [ctx.agency.id, name, type.mime, await keepFile(ctx.agency.id, input.data), input.data.length, ctx.user.id, now()]);
  return { id: row!.id, name, kind: video ? 'video' : 'image' };
}
export const waitingMedia = (id: string) => queryAs<{ mime: string; bytes: Buffer }>('public', `select mime, bytes from visit_media where id = $1`, [id]).then((r) => r[0] ?? null);
