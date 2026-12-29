// Video visits: the staff screens, the public join page and the live room connection.
import { callIsOver, REPEATED } from '../modules/integrations/repeated-calls.js';
import { settingWords } from '../lib/words.js';
import { answerCall, callGuest, guestAnswered, lineChanged, phoneAgreed, pinEntered } from '../modules/visits/dial-in.js';
import { validTwilioSignature } from '../modules/messaging/adapters.js';
import { publicApiUrl } from '../modules/messaging/service.js';
import { callClosed, callDone, connectCall } from '../modules/visits/phone-line.js';
import '../modules/visits/actions.js';
import * as rec from '../modules/visits/recordings.js';
import * as care from '../modules/visits/care.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../db/client.js';
import { now } from '../lib/clock.js';
import { assertCan, requireMember } from '../lib/context.js';
import { audit } from '../platform/audit.js';
import { VISIT_DEFAULTS, VISIT_SETTING_NOTES, visitSettings } from '../modules/visits/settings.js';
import { mediaProvider } from '../modules/visits/media.js';
import { timingSafeEqual } from 'node:crypto';
import { env } from '../env.js';
import { badRequest, HttpError } from '../lib/errors.js';
import { attach, startHub } from '../modules/visits/hub.js';
import { processorProblem } from '../modules/platform-console/processors.js';
import * as share from '../modules/visits/share.js';
import * as more from '../modules/visits/scribe-more.js';
import * as visits from '../modules/visits/service.js';
import { hearReminder } from '../modules/scheduling/voice.js';

const id = z.object({ id: z.string().uuid() });
const room = z.object({ room: z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/) });
const hits = new Map<string, number[]>();
/** The join page is open to anyone holding a link, so it is rate limited per address. */
function limit(request: FastifyRequest, bucket: string, max: number, windowMs: number): void {
  const key = `${bucket}:${request.ip}`; const at = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => at - t < windowMs);
  if (recent.length >= max) throw new HttpError(429, 'too_many_requests', 'Too many tries. Please wait a minute and try again.');
  recent.push(at); hits.set(key, recent);
  if (hits.size > 20000) for (const [k, v] of hits) if (!v.some((t) => at - t < windowMs)) hits.delete(k);
}

/** The phone service posts here about a call it is carrying. Bodies stay text so their signatures can be checked. */
async function callHooks(app: FastifyInstance) {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_request, body, done) => done(null, body));
  // The person who answered a reminder call pressed a key (SCHD-190).
  app.post<{ Params: { id: string } }>('/api/public/voice-reminder/:id/hear', async (request, reply) => {
    const params = Object.fromEntries(new URLSearchParams(String(request.body ?? '')));
    if (!validTwilioSignature(process.env.TWILIO_AUTH_TOKEN, String(request.headers['x-twilio-signature'] ?? ''), `${publicApiUrl()}${request.url}`, params)) return reply.code(403).send({ code: 'bad_signature', message: 'This request was not signed by the phone service.' });
    return reply.header('content-type', 'text/xml').send(await hearReminder(request.params.id, params.Digits ?? ''));
  });
  // A call to the agency's number, to join a video visit by phone (TELE-012).
  for (const step of ['answer', 'pin', 'agree/:id', 'guest/:id', 'line/:id'] as const) {
    app.post<{ Params: { id?: string } }>(`/api/public/visit-dial/${step}`, async (request, reply) => {
      const params = Object.fromEntries(new URLSearchParams(String(request.body ?? '')));
      if (!validTwilioSignature(process.env.TWILIO_AUTH_TOKEN, String(request.headers['x-twilio-signature'] ?? ''), `${publicApiUrl()}${request.url}`, params)) return reply.code(403).send({ code: 'bad_signature', message: 'Signature check failed.' });
      if (await callIsOver(params.CallSid)) return reply.code(409).send(REPEATED);
      const seat = request.params.id ?? ''; const digits = params.Digits ?? '';
      const answer = step === 'answer' ? answerCall() : step === 'pin' ? await pinEntered(params.To ?? '', digits) : step === 'guest/:id' ? await guestAnswered(seat, digits)
        : step === 'line/:id' ? (await lineChanged(seat, params.CallStatus ?? ''), '<?xml version="1.0" encoding="UTF-8"?><Response/>') : await phoneAgreed(seat, digits);
      return reply.header('content-type', 'text/xml').send(answer);
    });
  }
  for (const step of ['connect', 'done', 'status'] as const) {
    app.post<{ Params: { id: string } }>(`/api/public/visit-call/:id/${step}`, async (request, reply) => {
      const params = Object.fromEntries(new URLSearchParams(String(request.body ?? '')));
      if (!validTwilioSignature(process.env.TWILIO_AUTH_TOKEN, String(request.headers['x-twilio-signature'] ?? ''), `${publicApiUrl()}${request.url}`, params)) return reply.code(403).send({ code: 'bad_signature', message: 'Signature check failed.' });
      if (await callIsOver(params.CallSid)) return reply.code(409).send(REPEATED);
      const { id } = request.params;
      const answer = step === 'connect' ? await connectCall(id, params.Digits ?? '') : step === 'done' ? await callDone(id, params.DialCallStatus ?? '', Number(params.DialCallDuration ?? 0)) : (await callClosed(id), '<?xml version="1.0" encoding="UTF-8"?><Response/>');
      return reply.header('content-type', 'text/xml').send(answer);
    });
  }
}

export async function visitRoutes(app: FastifyInstance) {
  app.addHook('onReady', async () => { if (process.env.DISABLE_JOBS !== 'true') startHub(); });

  // Staff
  app.get('/api/visits/queue', async (request) => visits.queue(await requireMember(request)));
  app.post('/api/visits/for-event', async (request) => visits.openForEvent(await requireMember(request), z.object({ event: z.string().min(36).max(60) }).parse(request.body).event));
  app.get('/api/visits/history', async (request) => {
    const q = z.object({ member: z.string().uuid().optional(), staff: z.string().max(80).optional(), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), outcome: z.string().max(30).optional(), note: z.enum(['none', 'draft', 'signed']).optional(), finish: z.literal('1').optional(), away: z.literal('1').optional(), q: z.string().max(80).optional() }).parse(request.query);
    return care.sessionHistory(await requireMember(request), { memberId: q.member, staffId: q.staff, from: q.from, to: q.to, outcome: q.outcome, noteStatus: q.note, toFinish: q.finish === '1', away: q.away === '1', q: q.q });
  });
  app.post<{ Params: { id: string } }>('/api/visits/:id/staff-notes', async (request) => care.saveStaffNotes(await requireMember(request), id.parse(request.params).id, z.object({ text: z.string().max(20000) }).parse(request.body).text));
  app.post<{ Params: { id: string } }>('/api/visits/:id/invite-staff', async (request) => care.inviteStaff(await requireMember(request), id.parse(request.params).id, ...((b: { user_id: string; purpose: 'care' | 'observe' }) => [b.user_id, b.purpose] as const)(z.object({ user_id: z.string().min(1).max(80), purpose: z.enum(['care', 'observe']).default('care') }).parse(request.body))));
  // The sound recording arrives as the raw file the browser made.
  app.addContentTypeParser(/^(audio|video)\//, { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
  app.get<{ Params: { id: string } }>('/api/visits/:id/recordings', async (request) => rec.recordings(await requireMember(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/visits/:id/recordings', { bodyLimit: 19 * 1024 * 1024 }, async (request, reply) => {
    const q = z.object({ seconds: z.coerce.number().int().min(0).max(6 * 3600).optional(), capture: z.uuid().optional() }).parse(request.query);
    reply.code(201);
    return rec.saveRecording(await requireMember(request), id.parse(request.params).id, { audio: request.body as Buffer, mime: String(request.headers['content-type'] ?? ''), seconds: q.seconds ?? null, captureId: q.capture ?? null });
  });
  const both = z.object({ id: z.string().uuid(), rid: z.string().uuid() });
  app.post('/api/visits/dictations', { bodyLimit: 60 * 1024 * 1024 }, async (request, reply) => {
    const q = z.object({ name: z.string().trim().max(160).default('Dictation'), member: z.uuid().optional(), visit: z.uuid().optional(), template: z.uuid().optional(), seconds: z.coerce.number().int().min(0).max(4 * 3600).optional() }).parse(request.query); if (!Buffer.isBuffer(request.body)) throw badRequest('The file did not arrive. Try again.'); reply.code(201);
    return more.addDictation(await requireMember(request), { name: q.name, mime: String(request.headers['content-type'] ?? ''), audio: request.body, seconds: q.seconds ?? null, memberId: q.member ?? null, visitId: q.visit ?? null, template: q.template });
  });
  app.get<{ Params: { id: string } }>('/api/visits/dictations/:id/audio', async (request, reply) => { const r = await more.dictationSound(await requireMember(request), id.parse(request.params).id); return reply.header('content-type', r.mime).header('cache-control', 'no-store').send(r.bytes); });
  app.get<{ Params: { id: string; rid: string } }>('/api/visits/:id/recordings/:rid/audio', async (request, reply) => { const p = both.parse(request.params); const down = (request.query as { download?: string }).download === '1'; const r = await rec.recordingAudio(await requireMember(request), p.id, p.rid, down); if (down) reply.header('content-disposition', `attachment; filename="session-recording.${r.mime.includes('mp4') ? 'm4a' : r.mime.includes('ogg') ? 'ogg' : 'webm'}"`); reply.header('content-type', r.mime).header('cache-control', 'no-store'); return reply.send(r.bytes); });
  // Files in the chat, for the people in the visit: the seat's own ticket opens them, so a member needs no account.
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: 26 * 1024 * 1024 }, (_request, body, done) => done(null, body));
  const raw = { bodyLimit: 26 * 1024 * 1024 }; const fileName = z.object({ name: z.string().trim().min(1, 'File name is required.').max(200) }); const ticketOf = (request: { headers: Record<string, unknown> }) => z.string().min(20).max(80).parse(request.headers['x-visit-ticket']);
  const fileOf = (request: { body: unknown }): Buffer => { if (!Buffer.isBuffer(request.body)) throw badRequest('The file did not arrive. Try again.'); return request.body; };
  const safeName = (n: string) => `attachment; filename*=UTF-8''${encodeURIComponent(n)}`;
  app.post('/api/visits/seat/files', raw, async (request) => { limit(request, 'visit-file', 20, 60_000); const { from, visitId, ...file } = await share.shareFile(ticketOf(request), { name: fileName.parse(request.query).name, data: fileOf(request) }); (await import('../modules/visits/hub.js')).tellFile(visitId, from.id, file); return file; });
  app.get<{ Params: { id: string } }>('/api/visits/seat/files/:id', async (request, reply) => { limit(request, 'visit-file-read', 60, 60_000); const f = await share.openShared(ticketOf(request), id.parse(request.params).id); return reply.header('content-type', f.mime).header('cache-control', 'no-store').header('x-content-type-options', 'nosniff').header('content-disposition', safeName(f.name)).send(f.data); });
  app.get<{ Params: { id: string } }>('/api/visits/media/:id', async (request, reply) => { const m = await share.waitingMedia(id.parse(request.params).id); if (!m) return reply.code(404).send(); return reply.header('content-type', m.mime).header('cache-control', 'public, max-age=3600').header('x-content-type-options', 'nosniff').send(m.bytes); });
  app.post('/api/visits/settings/media', raw, async (request) => share.addWaitingMedia(await requireMember(request), { name: fileName.parse(request.query).name, data: fileOf(request) }));
  app.post<{ Params: { id: string } }>('/api/visits/:id/snapshot', raw, async (request) => share.saveSnapshot(await requireMember(request), id.parse(request.params).id, { ...z.object({ grant: z.uuid(), note: z.string().max(300).optional() }).parse(request.query), image: fileOf(request) }));
  app.post<{ Params: { id: string } }>('/api/visits/:id/whiteboard', raw, async (request) => share.saveWhiteboard(await requireMember(request), id.parse(request.params).id, fileOf(request)));
  app.get<{ Params: { id: string; rid: string } }>('/api/visits/:id/recordings/:rid/transcript', async (request, reply) => { const p = both.parse(request.params); const f = await rec.exportTranscript(await requireMember(request), p.id, p.rid, z.object({ format: z.enum(['txt', 'docx', 'pdf']) }).parse(request.query).format); return reply.header('content-type', f.mime).header('cache-control', 'no-store').header('content-disposition', `attachment; filename="${f.name}"`).send(f.data); });
  app.post<{ Params: { id: string; rid: string } }>('/api/visits/:id/recordings/:rid/transcribe', async (request) => { const p = both.parse(request.params); return rec.transcribe(await requireMember(request), p.id, p.rid); });
  app.get<{ Params: { id: string } }>('/api/visits/:id/live-transcript', async (request) => rec.liveTranscript(await requireMember(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/visits/:id/live-transcript/to-note', async (request) => rec.liveTranscriptToNote(await requireMember(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/visits/:id/live-transcript/delete', async (request) => rec.deleteLiveTranscript(await requireMember(request), id.parse(request.params).id, z.object({ reason: z.string().max(300) }).parse(request.body).reason));
  // The agency's own speech service collects its work here (see modules/visits/speech.ts). It proves itself with the shared secret.
  const speechWorker = (request: { headers: Record<string, unknown> }) => {
    const token = env.SPEECH_TOKEN; const given = String(request.headers.authorization ?? '');
    const a = Buffer.from(given); const b = Buffer.from(`Bearer ${token ?? ''}`);
    if (!token || a.length !== b.length || !timingSafeEqual(a, b)) throw new HttpError(401, 'unauthorized', 'Not allowed.');
  };
  app.post<{ Querystring: { kinds?: string } }>('/api/speech/worker/next', async (request, reply) => {
    speechWorker(request);
    const { nextJob } = await import('../modules/visits/speech.js');
    // The end of this answer is listened for, not the end of the connection: the service asks again and again on the same one.
    // Short waits: a proxy on the way may close a quiet connection after about ten seconds.
    const job = await nextJob(String(request.query.kinds ?? '').split(',').filter((k) => k === 'live' || k === 'final'), (request.body ?? {}) as Record<string, unknown>, 8_000,
      () => request.raw.destroyed || request.raw.socket.destroyed, (stop) => { reply.raw.once('close', stop); });
    if (!job) return reply.code(204).send();
    return reply.header('x-job-id', job.id).header('x-job-kind', job.kind).header('x-job-language', job.language).header('x-job-mime', job.mime).header('x-job-prompt', encodeURIComponent(job.prompt)).type('application/octet-stream').send(job.audio);
  });
  app.post<{ Params: { id: string } }>('/api/speech/worker/result/:id', async (request) => {
    speechWorker(request);
    const { finishJob } = await import('../modules/visits/speech.js');
    return { ok: finishJob(String(request.params.id), (request.body ?? {}) as Record<string, unknown>) };
  });
  app.get('/api/visits/speech-health', async (request) => { const ctx = await requireMember(request); assertCan(ctx, 'setup.customize'); return (await import('../modules/visits/speech.js')).speechHealth(); });
  app.post<{ Params: { id: string; rid: string } }>('/api/visits/:id/recordings/:rid/to-note', async (request) => { const p = both.parse(request.params); return rec.transcriptToNote(await requireMember(request), p.id, p.rid); });
  app.post<{ Params: { id: string; rid: string } }>('/api/visits/:id/recordings/:rid/delete', async (request) => { const p = both.parse(request.params); return rec.deleteRecording(await requireMember(request), p.id, p.rid, ...((b) => [b.reason, b.part] as const)(z.object({ reason: z.string().max(300), part: z.enum(['all', 'audio', 'transcript']).default('all') }).parse(request.body))); });
  app.post<{ Params: { id: string } }>('/api/visits/:id/note', async (request) => care.startVisitNote(await requireMember(request), id.parse(request.params).id));
  app.get<{ Params: { id: string } }>('/api/visits/:id', async (request) => visits.visitView(await requireMember(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/visits/:id/seat', async (request) => visits.staffSeat(await requireMember(request), id.parse(request.params).id, request.headers['user-agent'], z.object({ ask_consent: z.boolean().optional() }).parse(request.body ?? {}).ask_consent === true));
  app.post<{ Params: { id: string } }>('/api/visits/:id/lock', async (request) => visits.setLock(await requireMember(request), id.parse(request.params).id, z.object({ locked: z.boolean() }).parse(request.body).locked));
  app.post<{ Params: { id: string } }>('/api/visits/:id/passcode', async (request) => visits.setPasscode(await requireMember(request), id.parse(request.params).id, z.object({ code: z.string().max(12).nullable() }).parse(request.body).code));
  app.post<{ Params: { id: string } }>('/api/visits/:id/guest-calls', async (request) => callGuest(await requireMember(request), id.parse(request.params).id, z.object({ phone: z.string().min(1).max(40), role: z.string().min(1).max(60) }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/visits/:id/guest-links', async (request) => { const b = z.object({ role: z.string().min(1).max(60), contact_id: z.string().uuid().nullable().optional() }).parse(request.body); return visits.guestLink(await requireMember(request), id.parse(request.params).id, b.role, b.contact_id); });
  app.post<{ Params: { id: string } }>('/api/visits/:id/checks', async (request) => visits.saveChecks(await requireMember(request), id.parse(request.params).id, z.object({
    identity: z.object({ identifiers: z.array(z.string().max(200)).max(20) }).nullable().optional(),
    location: z.object({ description: z.string().max(300), state: z.string().max(2), atHome: z.boolean().optional() }).nullable().optional(),
    callback: z.object({ phone: z.string().max(40), confirmed: z.boolean() }).nullable().optional(),
    consent: z.object({ note: z.string().max(500) }).nullable().optional(),
  }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/visits/:id/modality', async (request) => visits.setModality(await requireMember(request), id.parse(request.params).id, z.object({ modality: z.enum(['video', 'audio_only']) }).parse(request.body).modality));
  app.post<{ Params: { id: string } }>('/api/visits/:id/fallback', async (request) => visits.logFallback(await requireMember(request), id.parse(request.params).id, z.object({ what: z.enum(['called_callback_number', 'resent_link', 'other']), note: z.string().max(500).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/visits/:id/outcome', async (request) => visits.setOutcome(await requireMember(request), id.parse(request.params).id, z.object({ outcome: z.enum(Object.keys(visits.OUTCOMES) as [visits.Outcome, ...visits.Outcome[]]), note: z.string().max(1000).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/visits/:id/log/corrections', async (request) => visits.correctLog(await requireMember(request), id.parse(request.params).id, z.object({ entryId: z.number().int(), reason: z.string().min(1).max(500), correction: z.string().min(1).max(1000) }).parse(request.body)));

  app.post<{ Params: { id: string } }>('/api/visits/:id/invite', async (request) => visits.sendInvite(await requireMember(request), id.parse(request.params).id, z.object({ channel: z.enum(['sms', 'email']) }).parse(request.body).channel));

  // What an agency can change without a code change.
  app.get('/api/visits/settings', async (request) => {
    const ctx = await requireMember(request); const provider = mediaProvider();
    return { settings: visitSettings(ctx.agency), defaults: VISIT_DEFAULTS, notes: VISIT_SETTING_NOTES, canEdit: ctx.can('setup.customize'),
      media: { provider: provider.key, label: provider.label, topology: provider.topology, maxParticipants: provider.maxParticipants, carriesMedia: provider.carriesMedia, ...(() => { const c = provider.clientConfig('settings', Date.now()); return { addressDiscovery: c.iceServers.some((s) => s.urls.some((u) => u.startsWith('stun:'))), relay: c.relayConfigured }; })(), held: await processorProblem(ctx.agency, 'media', provider.key) } };
  });
  app.patch('/api/visits/settings', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const two = z.object({ en: z.string().max(4000), es: z.string().max(4000) });
    const body = z.object({
      opensMinutesBefore: z.number().int().min(0).max(240), closesHoursAfter: z.number().int().min(0).max(168), joinButtonMinutes: z.number().int().min(0).max(240), lateAfterMinutes: z.number().int().min(1).max(120),
      rejoinMinutes: z.number().int().min(1).max(120), endWarningMinutes: z.number().int().min(0).max(60), waitingMessage: two, closingMessage: two, identifiers: z.array(z.string().min(1).max(200)).max(20),
      identifiersRequired: z.number().int().min(0).max(20), quickReplies: z.array(z.string().min(1).max(200)).max(20),
      identifiersByProgram: z.record(z.uuid(), z.number().int().min(0).max(20)), waiting: z.array(z.object({ for: z.enum(['agency', 'program', 'staff']), id: z.string().max(80).nullable(), en: z.string().max(1000), es: z.string().max(1000), mediaId: z.uuid().nullable(), alt: z.string().max(200) })).max(200),
      personalRooms: z.boolean(), saveChat: z.boolean(), showNext: z.boolean(), visitName: z.object({ en: z.string().trim().min(1, 'Name in English is required.').max(60), es: z.string().trim().min(1, 'Name in Spanish is required.').max(60) }),
      interpreter: z.object({ name: z.string().trim().min(1, 'Name of the service is required.').max(120), phone: z.string().max(40).nullable(), email: z.email('Enter an email address.').nullable(), instructions: z.string().max(500).nullable() }).nullable(),
      backgrounds: z.array(z.object({ mediaId: z.uuid(), name: z.string().trim().min(1, 'Name is required.').max(60) })).max(8, 'At most 8 backgrounds.'),
      phoneLine: z.string().trim().max(40).refine((v) => !v || v.replace(/\D/g, '').length >= 10, 'Enter a number with its area code.').nullable(),
      group: z.object({ firstNames: z.boolean(), hideList: z.boolean() }),
      features: z.object({ chat: z.boolean(), screenShare: z.boolean(), guests: z.boolean(), reactions: z.boolean(), whiteboard: z.boolean().optional(), breakouts: z.boolean().optional(), files: z.boolean().optional(), snapshots: z.boolean().optional(), captions: z.boolean().optional() }), speechToText: z.enum(['none', 'simulator', 'self_hosted']).optional(), speechLanguage: z.enum(['auto', 'en', 'es']).optional(),
      consentText: two, consentApprovedBy: z.string().max(200).nullable(), consentApprovedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    }).partial().strict().parse(request.body);
    for (const w of body.waiting ?? []) {
      if ((w.for !== 'agency') !== Boolean(w.id)) throw badRequest('Select the program or the staff member this is for.');
      if (w.mediaId && !w.alt.trim()) throw badRequest('Describe the picture or video for people who cannot see it.');
      if (w.mediaId && !(await query(`select 1 from visit_media where id = $1 and agency_id = $2`, [w.mediaId, ctx.agency.id])).length) throw badRequest('That picture or video is no longer there. Add it again.');
    }
    for (const b of body.backgrounds ?? []) if (!(await query(`select 1 from visit_media where id = $1 and agency_id = $2 and mime like 'image/%'`, [b.mediaId, ctx.agency.id])).length) throw badRequest('A background is a picture. Upload it again.');
    const current = ((ctx.agency.settings.visits ?? {}) as Record<string, unknown>);
    // Recording has rules of its own (save_recording_rules), so this route never changes it.
    const next: Record<string, unknown> = { ...current, ...body, ...(body.features ? { features: { ...body.features, recording: visitSettings(ctx.agency).features.recording } } : {}) };
    // Consent wording is shown to members only with a named approval and its date. Changing the wording clears an earlier approval unless a new one comes with it.
    if (body.consentText && JSON.stringify(body.consentText) !== JSON.stringify(current.consentText ?? VISIT_DEFAULTS.consentText) && body.consentApprovedBy === undefined) { next.consentApprovedBy = null; next.consentApprovedOn = null; }
    await query(`update agency set settings = jsonb_set(settings, '{visits}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Changed video visit settings: ${settingWords(Object.keys(body))}`, ip: ctx.ip });
    return { settings: visitSettings({ settings: { ...ctx.agency.settings, visits: next } }) };
  });

  // The join page: no sign-in. Nothing here names the member or the kind of care.
  app.get<{ Params: { room: string } }>('/api/public/visit/:room', async (request) => { limit(request, 'visit-read', 60, 60_000); const q = z.object({ g: z.string().max(64).optional(), seat: z.string().max(64).optional() }).parse(request.query); return visits.publicInfo(room.parse(request.params).room, q.g, q.seat); });
  app.post<{ Params: { room: string } }>('/api/public/visit/:room/join', async (request) => {
    limit(request, 'visit-join', 12, 60_000);
    const body = z.object({ name: z.string().min(1).max(80), passcode: z.string().max(12).nullable().optional(), consentAccepted: z.boolean().optional(), askStaff: z.boolean().optional(), language: z.enum(['en', 'es']).nullable().optional(), guest: z.string().max(64).nullable().optional(), resume: z.string().max(80).nullable().optional() }).parse(request.body);
    return visits.publicJoin(room.parse(request.params).room, body, request.headers['user-agent']);
  });

  // The live room. The ticket is the seat: it was issued by one of the calls above to a person already checked.
  app.get('/api/visits/live', { websocket: true }, (socket, request) => {
    const ticket = z.string().min(20).max(80).safeParse((request.query as { ticket?: string }).ticket);
    if (!ticket.success) { socket.close(); return; }
    attach(socket, ticket.data);
  });
  await app.register(callHooks);
}
