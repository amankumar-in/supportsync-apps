import { timingSafeEqual } from 'node:crypto';
import { reportBackup, reportOutside } from './health.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireMember } from '../../lib/context.js';
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { limitTries } from '../../lib/tries.js';
import { csvCell } from '../export/agency-export.js';
import { assertAgencyScope, consoleAudit, requireOperator, type Operator } from './access.js';
import { agencyHealth, dailyChecks, evaluateAlerts, overview, startHealthJobs, workAlert } from './health.js';
import { DATA, listDifference, listProcessors, removeProcessor, saveList, saveProcessor, SERVICES, type Service } from './processors.js';
import { currentReviews, PARTS, recordReview, type Part } from './wording-review.js';
import { correctDrill, endWindow, listDrills, listWindows, noticeFor, planWindow, recordDrill, saveOnCall, saveTarget, serviceLevels, TARGETS, type TargetKey } from './service.js';
import { answerPrivacy, COMPONENTS, evidence, listIncidents, listNotes, releasesWithoutNote, markNotesSeen, notesFor, openIncident, publicStatus, saveNote, STATES, updateIncident, type Component, type State } from './operations.js';

type P = { Params: Record<string, string>; Querystring: Record<string, string | undefined> }; const keys = <T extends object>(o: T) => Object.keys(o) as [string, ...string[]]; const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.'); const words = (label: string, n: number) => z.string().trim().min(3, `${label} is required.`).max(n);
defineAction({ name: 'list_release_notes', title: 'What’s new', effect: 'read', permission: [], description: 'What changed in the product, for the modules this agency has and this person works with, newest first.', input: z.object({}), run: async (ctx) => notesFor(ctx.agency as never, ctx.user.id, ctx.permissions) });
const maybeDay = day.nullish().transform((v) => v || null);
const processorInput = z.object({ id: z.uuid().nullish(), service: z.enum(keys(SERVICES) as [Service, ...Service[]]), provider: z.string().trim().min(1, 'Service is required.').max(60), name: words('Name', 160), purpose: words('Purpose', 400), countries: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1, 'Country is required.').max(20),
  baa_reference: z.string().trim().max(200).nullish().transform((v) => v || null), baa_signed_on: maybeDay, baa_ends_on: maybeDay, no_training: z.boolean().default(false), keeps_nothing: z.boolean().default(false), in_california: z.boolean().default(false), data: z.array(z.enum(keys(DATA) as [keyof typeof DATA, ...Array<keyof typeof DATA>])).default([]), region: z.string().trim().max(120).nullish().transform((v) => v || null), terms: z.string().trim().max(2000).nullish().transform((v) => v || null), approved: z.boolean() });
/** The services this server is set up to use, by the key each one is known by in the code. */
async function offered() {
  const [{ mediaProvider }, { processor }] = await Promise.all([import('../visits/media.js'), import('../assistant/provider.js')]); const m = mediaProvider(); const p = processor();
  return [{ service: 'media', provider: m.key, name: m.label }, { service: 'speech', provider: 'self_hosted', name: 'Own speech service' }, { service: 'ai', provider: p.name.toLowerCase(), name: p.name }, { service: 'texting', provider: 'twilio', name: 'Twilio' }, { service: 'email', provider: 'resend', name: 'Resend' }, { service: 'clearinghouse', provider: 'stedi', name: 'Stedi' }, { service: 'clearinghouse', provider: 'availity', name: 'Availity' }];
}
export async function operationsRoutes(app: FastifyInstance) {
  const all = async (request: FastifyRequest, key?: string): Promise<Operator> => { const o = await requireOperator(request, key); if (o.scopeAgencyId) throw badRequest('Your Operator account is limited to one agency.'); return o; };
  app.get('/api/console/health', async (request) => { await all(request); return overview(); });
  app.get('/api/console/health/agencies', async (request) => { await all(request); return agencyHealth(null); });
  app.get<P>('/api/console/agencies/:id/health', async (request) => { const o = await requireOperator(request); assertAgencyScope(o, z.uuid().parse(request.params.id)); return agencyHealth(request.params.id!); });
  app.post('/api/console/health/check', async (request) => { const o = await all(request, 'operations.manage'); await dailyChecks(); await evaluateAlerts(); await consoleAudit(o, { action: 'health.check', area: 'operations', summary: 'Ran the checks manually.' }); return { ok: true }; });
  app.post<P>('/api/console/alerts/:id', async (request) => { await workAlert(await all(request, 'operations.manage'), z.uuid().parse(request.params.id), z.object({ do: z.enum(['acknowledge', 'assign', 'close']), assignee_id: z.string().max(80).nullish() }).parse(request.body)); return { ok: true }; });
  app.get('/api/console/incidents', async (request) => { await all(request); return { ...(await listIncidents()), agencies: await query(`select id as value, name as label from agency where status <> 'closed' order by name`) }; });
  app.post('/api/console/incidents', async (request) => ({ id: await openIncident(await all(request, 'operations.manage'), z.object({ title: words('Title', 200), severity: z.number().int().min(1).max(3), component: z.enum(keys(COMPONENTS)), everyone: z.boolean().default(false), agencies: z.array(z.uuid()).max(1000).default([]), public: z.boolean().default(false), text: words('First update', 2000), started_at: z.iso.datetime({ offset: true }).nullish(), alert_id: z.uuid().nullish() }).parse(request.body) as Parameters<typeof openIncident>[1] & { component: Component }) }));
  app.post<P>('/api/console/incidents/:id/updates', async (request) => ({ told: await updateIncident(await all(request, 'operations.manage'), z.uuid().parse(request.params.id), z.object({ state: z.enum(keys(STATES)), text: words('Update', 2000), tell: z.boolean().default(false), cause: z.string().max(2000).nullish(), follow_up: z.string().max(2000).nullish() }).parse(request.body) as { state: State; text: string; tell: boolean }) }));
  app.post<P>('/api/console/incidents/:id/privacy', async (request) => { const b = z.object({ answer: z.enum(['yes', 'no']), note: words('Explanation', 1000) }).parse(request.body); await answerPrivacy(await all(request, 'operations.manage'), z.uuid().parse(request.params.id), b.answer, b.note); return { ok: true }; });
  app.get('/api/console/wording', async (request) => { await all(request); return { reviews: await currentReviews() }; });
  app.post('/api/console/wording', async (request) => {
    const o = await all(request, 'operations.manage'); const b = z.object({ part: z.enum(keys(PARTS) as [Part, ...Part[]]), fingerprint: z.string().regex(/^[0-9a-f]{14}$/), words: z.array(z.object({ key: z.string().max(80), en: z.string().max(4000), es: z.string().max(4000) })).min(1).max(300), reviewer: words('Reviewer', 160), qualification: words('Qualification', 300), reviewed_on: day }).parse(request.body);
    if (b.reviewed_on > dayIn('America/Los_Angeles', now())) throw badRequest('The day of the review cannot be later than today.');
    await recordReview({ id: o.user.id, name: o.user.name }, b); await consoleAudit(o, { action: 'wording.review', area: 'operations', summary: `Recorded that ${b.reviewer} read the Spanish of “${PARTS[b.part]}”.` }); return { ok: true };
  });
  app.get('/api/console/release-notes', async (request) => { await requireOperator(request); return { notes: await listNotes(), without_note: await releasesWithoutNote() }; });
  app.post('/api/console/release-notes', async (request) => ({ id: await saveNote(await all(request, 'operations.manage'), z.object({ id: z.uuid().nullish(), title: words('Title', 200), text: words('Text', 5000), modules: z.array(z.string().max(60)).max(60).default([]), path: z.string().max(200).nullish(), publish: z.boolean().default(false) }).parse(request.body)) }));
  // Maintenance, targets, who is on call, and restore drills.
  app.get('/api/console/service', async (request) => { await all(request); return { ...(await serviceLevels()), windows: await listWindows(), drills: await listDrills() }; });
  app.post<P>('/api/console/service/targets/:key', async (request) => { const b = z.object({ value: z.number(), confirmed: z.boolean() }).parse(request.body); await saveTarget(await all(request, 'operations.manage'), z.enum(keys(TARGETS)).parse(request.params.key) as TargetKey, b.value, b.confirmed); return { ok: true }; });
  app.post('/api/console/service/on-call', async (request) => { await saveOnCall(await all(request, 'operations.manage'), z.object({ people: z.array(z.object({ user_id: z.string().max(80), phone: z.string().max(30).nullable() })).max(20), again_minutes: z.number().int().min(5).max(60) }).parse(request.body)); return { ok: true }; });
  app.post('/api/console/service/maintenance', async (request) => ({ id: await planWindow(await all(request, 'operations.manage'), z.object({ id: z.uuid().nullish(), title: words('Title', 120), text: z.string().trim().max(500).nullish(), starts_at: z.iso.datetime({ offset: true }), ends_at: z.iso.datetime({ offset: true }), closed: z.boolean().default(false) }).parse(request.body)) }));
  app.post<P>('/api/console/service/maintenance/:id/end', async (request) => { await endWindow(await all(request, 'operations.manage'), z.uuid().parse(request.params.id), z.object({ how: z.enum(['done', 'cancelled']) }).parse(request.body).how); return { ok: true }; });
  app.post('/api/console/service/drills', async (request) => { const at = z.iso.datetime({ offset: true }); return recordDrill(await all(request, 'operations.manage'), z.object({ kind: z.enum(['database', 'files', 'full']), started_at: at, ready_at: at, wanted_at: at, restored_to: at, notes: z.string().max(2000).nullish(), owner_id: z.string().max(80).nullish() }).parse(request.body)); });
  app.post<P>('/api/console/service/drills/:id/correct', async (request) => { await correctDrill(await all(request, 'operations.manage'), z.uuid().parse(request.params.id), z.object({ text: words('Correction', 2000) }).parse(request.body).text); return { ok: true }; });
  // The register of services that carry or work on members' information.
  app.get('/api/console/processors', async (request) => { await all(request); return { services: Object.entries(SERVICES).map(([value, label]) => ({ value, label })), data: Object.entries(DATA).map(([value, label]) => ({ value, label })), providers: await offered(), processors: await listProcessors() }; });
  app.post('/api/console/processors', async (request) => { const o = await all(request, 'operations.manage'); return { id: await saveProcessor(o, processorInput.parse(request.body)) }; });
  app.post<P>('/api/console/processors/:id/remove', async (request) => { await removeProcessor(await all(request, 'operations.manage'), z.uuid().parse(request.params.id), z.object({ reason: words('Reason', 300) }).parse(request.body).reason); return { ok: true }; });
  app.get<P>('/api/console/agencies/:id/services', async (request) => { const o = await requireOperator(request); assertAgencyScope(o, z.uuid().parse(request.params.id)); return { list: await listDifference(request.params.id!) }; });
  app.post<P>('/api/console/agencies/:id/services', async (request) => { const o = await requireOperator(request, 'operations.manage'); assertAgencyScope(o, z.uuid().parse(request.params.id)); await saveList(o, request.params.id!, z.object({ attached_on: maybeDay }).parse(request.body).attached_on); return { ok: true }; });
  app.get<P>('/api/console/audit/evidence', async (request, reply) => { const o = await requireOperator(request, 'audit.view'); const q = z.object({ from: day, to: day, agency: z.uuid().optional() }).parse(request.query); if (q.from > q.to) throw badRequest('The end date must be after the start date.'); const e = await evidence(q.from, q.to, o.scopeAgencyId ?? q.agency ?? null); await consoleAudit(o, { action: 'audit.evidence', area: 'operators', agencyId: o.scopeAgencyId ?? q.agency ?? null, summary: `Exported the evidence from ${q.from} to ${q.to}.` }); return reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="console-evidence-${q.from}-${q.to}.csv"`).send(`\uFEFF${[e.head, ...e.rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}`); });
  // Anybody may read these.
  // The backup job of the server reports here, with the server's own key (CONS-241). Without a key set, nothing is accepted.
  app.post('/api/public/ops/backup', async (request) => { limitTries(request, 'ops-backup', 20);
    const key = process.env.BACKUP_REPORT_TOKEN ?? ''; const sent = String(request.headers['x-backup-token'] ?? '');
    if (key.length < 24 || sent.length !== key.length || !timingSafeEqual(Buffer.from(sent), Buffer.from(key))) throw forbidden('This needs the server’s backup key.');
    await reportBackup(z.object({ kind: z.enum(['backup', 'restore_test']), ok: z.boolean(), detail: z.string().max(300).nullish() }).parse(request.body)); return { ok: true };
  });
  // A monitor outside our network reports whether it reached the public address (PLAT-205). Closed until the server has a key for it.
  app.post('/api/public/ops/uptime', async (request) => { limitTries(request, 'ops-uptime', 60);
    const key = process.env.UPTIME_REPORT_TOKEN ?? ''; const sent = String(request.headers['x-uptime-token'] ?? '');
    if (key.length < 24 || sent.length !== key.length || !timingSafeEqual(Buffer.from(sent), Buffer.from(key))) throw forbidden('This needs the server’s monitoring key.');
    await reportOutside(z.object({ up: z.boolean(), detail: z.string().max(300).nullish() }).parse(request.body)); return { ok: true };
  });
  app.get('/api/status', async () => publicStatus());
  /** What the member website and the sign-in page show at their top. Small, and asked often. */
  app.get('/api/status/notice', async () => noticeFor(null));
  app.post('/api/release-notes/seen', async (request) => { const ctx = await requireMember(request); await markNotesSeen(ctx.agency.id, ctx.user.id); return { ok: true }; });
  app.addHook('onReady', async () => { if (process.env.DISABLE_JOBS === 'true' || process.env.NODE_ENV === 'test') return; startHealthJobs(app.log); });
}
