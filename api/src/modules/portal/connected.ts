// Interfaces for outside systems: a member's app opens their forms, books and changes appointments, writes to the care team, gets the link of a video visit and reads
// documents (PORT-242). Precedents: MyChart's linked apps for the permission, SMART App Launch for the sign-in. Each call runs the function of the member website's own
// screen with the member's or helper's own view, so it passes the same visibility check, and is written down as a connected app. The description (OpenAPI) is made from this list.
import { z } from 'zod';
import { badRequest, conflict, HttpError, notFound } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { publicBaseUrl } from '../scheduling/access.js';
import { publicBook, publicSlots } from '../scheduling/booking.js';
import { videoLink } from '../scheduling/appointment-mail.js';
import { agencyHas } from '../platform-console/entitlements.js';
import { bookingChoices, startBooking } from './self-booking.js';
import { listMessages, MESSAGE_TOPICS, sendMessage, type View } from './service.js';
import * as wired from './wired.js';
import { SERVICES, type Service } from '../health-exchange/smart.js';

/** Part of the agency's contract, and only beside the member website. */
export const interfacesOn = (agency: AgencyRow) => agencyHas(agency, 'portal') && agencyHas(agency, 'portal.interfaces');
export const servicesOf = (agency: AgencyRow): readonly Service[] => (interfacesOn(agency) ? SERVICES : []);

export interface File { name: string; mime: string; data: Buffer }
interface Op { method: 'GET' | 'POST'; path: string; service: Service; title: string; answer: string; params?: z.ZodObject; query?: z.ZodObject; body?: z.ZodObject; file?: true; run: (view: View, i: { params: Record<string, string>; query: Record<string, string>; body: Record<string, unknown>; agent: string | null }) => Promise<unknown> }
const op = <P extends z.ZodObject, Q extends z.ZodObject, B extends z.ZodObject>(o: Omit<Op, 'params' | 'query' | 'body' | 'run'> & { params?: P; query?: Q; body?: B; run: (view: View, i: { params: z.infer<P>; query: z.infer<Q>; body: z.infer<B>; agent: string | null }) => Promise<unknown> }) => o as unknown as Op;
const appointment = z.object({ id: z.string().min(1).max(120).describe('The appointment, from the list of appointments.') }); const uuid = (what: string) => z.object({ id: z.uuid().describe(what) });
const day = z.iso.date();

/** The booking this person started, still open. A link of somebody else's is not found. */
async function booking(view: View, token: string): Promise<{ slug: string; type: string | undefined }> {
  const [l] = await query<{ slug: string; preset: { appointment_type_id?: string; portal?: boolean } }>(`select p.slug, l.preset from calendar_booking_link l join o_booking_page p on p.agency_id = l.agency_id and p.id = l.booking_page_id
    where l.agency_id = $1 and l.token = $2 and l.member_id = $3 and l.used_at is null and l.expires_at > $4`, [view.agency.id, token, view.member.id, now()]);
  if (!l?.preset.portal) throw notFound('Booking'); return { slug: l.slug, type: l.preset.appointment_type_id };
}
const bookingId = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/).describe('The booking, from the answer that started it.') });

export const OPS: Op[] = [
  op({ method: 'GET', path: 'forms', service: 'forms', title: 'List forms to fill in', answer: 'The forms that wait for this person, with the last day.', run: async (v) => ({ forms: await wired.listForms(v) }) }),
  op({ method: 'POST', path: 'forms/:id/link', service: 'forms', title: 'Get the link of a form', answer: 'A private link that opens the form for two hours. A new link ends the one before.', params: uuid('The form.'), run: async (v, i) => ({ url: `${publicBaseUrl()}${(await wired.openForm(v, i.params.id)).path}` }) }),
  op({ method: 'GET', path: 'appointments', service: 'appointments', title: 'List appointments', answer: 'Coming and past appointments, with what can be done for each.', run: (v) => wired.listAppointments(v) }),
  op({ method: 'POST', path: 'appointments/:id/confirm', service: 'appointments', title: 'Confirm an appointment', answer: 'Whether it is confirmed.', params: appointment, run: (v, i) => wired.confirmAppointment(v, i.params.id) }),
  op({ method: 'POST', path: 'appointments/:id/ask', service: 'appointments', title: 'Ask staff to change or cancel an appointment', answer: 'Whether staff were asked.', params: appointment, body: z.object({ ask: z.enum(['cancel', 'change', 'call', 'ride', 'interpreter']).describe('What is asked for.'), note: z.string().max(1000).optional().describe('Words for the staff.') }), run: (v, i) => wired.askAboutAppointment(v, i.params.id, i.body.ask, i.body.note ?? null) }),
  op({ method: 'POST', path: 'appointment-requests', service: 'appointments', title: 'Request an appointment', answer: 'Whether staff were asked.', body: z.object({ reason: z.string().max(500).optional().describe('What the visit is for.'), when: z.string().max(300).optional().describe('Days or times that suit.') }), run: (v, i) => wired.requestAppointment(v, { reason: i.body.reason ?? null, when: i.body.when ?? null }) }),
  op({ method: 'GET', path: 'booking', service: 'appointments', title: 'List what can be booked', answer: 'Booking pages with their kinds of appointment and staff.', run: async (v) => ({ time_zone: v.agency.timezone, ...(await bookingChoices(v)) }) }),
  op({ method: 'POST', path: 'booking', service: 'appointments', title: 'Start a booking', answer: 'The ID of the booking, good for one hour.', body: z.object({ page_id: z.uuid().describe('The booking page.'), appointment_type_id: z.uuid().describe('The kind of appointment.'), staff_id: z.string().max(80).optional().describe('One staff member. Without it, whoever is free.') }), run: async (v, i) => ({ id: (await startBooking(v, i.body)).link }) }),
  op({ method: 'GET', path: 'booking/:id/times', service: 'appointments', title: 'List open times', answer: 'The open times of the days asked for.', params: bookingId, query: z.object({ from: day.optional().describe('First day.'), to: day.optional().describe('Last day.') }), run: async (v, i) => { const b = await booking(v, i.params.id); return publicSlots(v.agency.slug, b.slug, { link: i.params.id, ...(b.type ? { type: b.type } : {}), ...i.query }); } }),
  op({ method: 'POST', path: 'booking/:id/appointment', service: 'appointments', title: 'Book a time', answer: 'The appointment, or that staff will approve it.', params: bookingId, body: z.object({ start: z.iso.datetime({ offset: true }).describe('An open time from the list.'), answers: z.record(z.string(), z.unknown()).optional().describe('Answers to the questions of the page, by key.') }), run: async (v, i) => { const b = await booking(v, i.params.id); const done = await publicBook(v.agency.slug, b.slug, { link: i.params.id, ...(b.type ? { appointment_type_id: b.type } : {}), start: i.body.start, ...(i.body.answers ? { answers: i.body.answers } : {}), language: v.lang === 'es' ? 'spanish' : 'english' }, v.ip); return { status: done.status, start: done.start, end: done.end, time_zone: done.time_zone, appointment_type: done.appointment_type }; } }),
  op({ method: 'GET', path: 'messages', service: 'messages', title: 'List secure messages', answer: 'Conversations with the care team. One marked locked is read only on the member website.', run: (v) => listMessages(v, false) }),
  op({ method: 'POST', path: 'messages', service: 'messages', title: 'Send a secure message', answer: 'The ID of the message.', body: z.object({ body: z.string().min(1).max(4000).describe('The words.'), thread_id: z.uuid().optional().describe('The conversation. Without it a new one starts.'), topic: z.enum(MESSAGE_TOPICS).optional().describe('What it is about.'), key: z.string().max(60).optional().describe('Your own ID for this message, so that a repeat is not sent twice.') }), run: (v, i) => sendMessage(v, i.body) }),
  op({ method: 'GET', path: 'appointments/:id/visit-link', service: 'visits', title: 'Get the link of a video visit', answer: 'The address that opens the visit.', params: appointment, run: async (v, i) => { const { row } = await wired.appointmentFor(v, i.params.id); const url = videoLink(row as Parameters<typeof videoLink>[0]); if (!url) throw badRequest('This is not a video visit.'); if (['cancelled', 'completed', 'no_show'].includes(row.status)) throw conflict('This visit is over or canceled.'); return { url }; } }),
  op({ method: 'GET', path: 'documents', service: 'documents', title: 'List documents', answer: 'Documents shared with this person.', run: (v) => wired.listDocuments(v) }),
  op({ method: 'GET', path: 'documents/:id/file', service: 'documents', title: 'Download a document', answer: 'The file.', params: uuid('The document.'), file: true, run: (v, i) => wired.downloadDocument(v, i.params.id) }),
];
export function inputOf(o: Op, raw: { params: unknown; query: unknown; body: unknown }, agent: string | null): Parameters<Op['run']>[1] {
  const read = (s: z.ZodObject | undefined, v: unknown) => (s ? s.strict().parse(v ?? {}) : {}) as Record<string, never>; const { slug: _slug, ...params } = raw.params as Record<string, unknown>;
  return { params: read(o.params, params), query: read(o.query, raw.query), body: read(o.body, raw.body), agent };
}
export const refusedService = () => new HttpError(403, 'not_allowed', 'The person did not allow this app to do that.');

/** The description outside systems read: every call with its input and the permission it needs. */
export function openApi(base: string) {
  const schema = (s: z.ZodObject) => z.toJSONSchema(s, { io: 'input' }) as { properties?: Record<string, unknown>; required?: string[] }; const paths: Record<string, Record<string, unknown>> = {};
  const listed = (s: z.ZodObject | undefined, where: 'path' | 'query') => (s ? Object.entries(schema(s).properties ?? {}).map(([name, v]) => ({ name, in: where, required: where === 'path' || (schema(s).required ?? []).includes(name), schema: v })) : []);
  for (const o of OPS) (paths[`/${o.path.replace(/:(\w+)/g, '{$1}')}`] ??= {})[o.method.toLowerCase()] = {
    operationId: o.title.toLowerCase().replace(/[^a-z]+/g, '_'), summary: o.title, tags: [o.service], security: [{ smart: [`member/${o.service}`] }], parameters: [...listed(o.params, 'path'), ...listed(o.query, 'query')], ...(o.body ? { requestBody: { required: true, content: { 'application/json': { schema: schema(o.body) } } } } : {}),
    responses: { 200: { description: o.answer, content: o.file ? { 'application/octet-stream': {} } : { 'application/json': {} } }, 400: { description: 'The input is not right.' }, 401: { description: 'The connection has ended.' }, 403: { description: 'The person or the agency does not allow this.' }, 404: { description: 'Not found, or closed to this person.' }, 409: { description: 'Not possible as things stand.' } } };
  return { openapi: '3.1.0', info: { title: 'Member services', version: '1', description: 'Each call is made for one member, by an app the member or helper allowed.' }, servers: [{ url: `${base}/services` }], paths,
    components: { securitySchemes: { smart: { type: 'oauth2', flows: { authorizationCode: { authorizationUrl: `${base}/auth/authorize`, tokenUrl: `${base}/auth/token`, refreshUrl: `${base}/auth/token`, scopes: Object.fromEntries(SERVICES.map((s) => [`member/${s}`, OPS.filter((o) => o.service === s).map((o) => o.title).join('. ')])) } } } } } };
}
