// The console's side of the form library: every plan's and state form with its editions, the map of its boxes, and the check for new editions.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { badRequest, conflict } from '../../../lib/errors.js';
import { requireOperator } from '../../platform-console/access.js';
import { PLANS, PROGRAMS } from '../../platform-console/registry.js';
import { getPicklist } from '../../../platform/registry.js';
import { PLAN_SERVICES } from '../../programs/services-list.js';
import { RECORD_FIELDS } from './fields.js';
import { approveRule, DUE_FROM, listRules, retireRule, RuleInput, saveRule, syncRules } from '../selection.js';
import { ELEMENTS } from './matcher.js';
import { freshLibrary, mapsOf, syncBuiltIn, template, templateBytes } from './store.js';
import { assertClean } from '../../documents/storage.js';
import { check, compareFile, verifyFiles, visited } from './watch.js';
import { addTemplate, approve, checkMap, decide, detail, Details, editDetails, KINDS, list, nextVersion, retire, sendBack, submit, trial } from './work.js';

const id = z.object({ id: z.uuid() }); const idOf = (r: FastifyRequest) => id.parse(r.params).id; const LIMIT = 40 * 1024 * 1024;
async function upload(request: FastifyRequest): Promise<{ meta: unknown; bytes: Buffer }> {
  if (!request.isMultipart()) throw badRequest('Choose the PDF.'); let bytes: Buffer | null = null; let meta: unknown = {};
  for await (const part of request.parts({ limits: { fileSize: LIMIT, files: 1 } })) { if (part.type === 'file') { bytes = await part.toBuffer(); } else if (part.fieldname === 'meta') { try { meta = JSON.parse(String(part.value)); } catch { throw badRequest('The details could not be read.'); } } } if (!bytes?.length) throw badRequest('Choose the PDF.'); await assertClean(bytes); return { meta, bytes };
}
const optionsOf = (list: string) => (getPicklist(list)?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
export async function formLibraryRoutes(app: FastifyInstance) {
  app.addHook('onReady', async () => { await syncBuiltIn().then(() => syncRules()).then(() => freshLibrary(true)).catch((error: unknown) => app.log.warn({ err: String(error) }, 'The library of plan forms could not be brought up to date')); });
  const base = '/api/console/plan-forms';
  app.get(base, async (request) => { await requireOperator(request); return { forms: await list(), kinds: KINDS, plans: PLANS.map((p) => ({ value: p.id, label: p.shortName })), programs: PROGRAMS.map((p) => ({ value: p.recordType, label: p.name })), counties: optionsOf('county_ca'), products: optionsOf('payer_type'), services: PLAN_SERVICES.map((s) => ({ value: s.key, label: s.label, program: s.program })) }; });
  app.get(`${base}/fields`, async (request) => { await requireOperator(request); return { fields: RECORD_FIELDS.map(({ sample: _s, ...f }) => f), elements: ELEMENTS.map((e) => ({ id: e.id, label: e.label, table: e.table })) }; });
  // Which form a plan asks for and when. Put before the address of one form, which would take it otherwise.
  app.get(`${base}/rules`, async (request) => { await requireOperator(request); return { rules: await listRules(), dueFrom: Object.entries(DUE_FROM).map(([value, label]) => ({ value, label })) }; });
  app.post(`${base}/rules`, async (request) => { const o = await requireOperator(request, 'forms.map'); return saveRule(o, null, RuleInput.parse(request.body)); });
  app.put(`${base}/rules/:id`, async (request) => { const o = await requireOperator(request, 'forms.map'); return saveRule(o, idOf(request), RuleInput.parse(request.body)); });
  app.post(`${base}/rules/:id/approve`, async (request) => { const o = await requireOperator(request, 'forms.approve'); return approveRule(o, idOf(request)); });
  app.post(`${base}/rules/:id/retire`, async (request) => { const o = await requireOperator(request, 'forms.approve'); return retireRule(o, idOf(request)); });
  app.get(`${base}/:id`, async (request) => { await requireOperator(request); return detail(idOf(request)); });
  app.get(`${base}/:id/file`, async (request, reply) => { await requireOperator(request); const t = await template(idOf(request)); const bytes = await templateBytes(t.sha256); if (!bytes) throw conflict('The file of this edition is not stored here.'); return reply.header('content-type', 'application/pdf').header('cache-control', 'private, max-age=600').send(bytes); });
  /** The form with made-up values, to look at before it is submitted. */
  app.get(`${base}/:id/trial`, async (request, reply) => { await requireOperator(request, 'forms.map'); const t = await template(idOf(request)); const m = (await mapsOf(t.id)).find((x) => x.status !== 'retired'); if (!m) throw conflict('This form has no map yet.'); const made = await trial(t, m); return reply.header('content-type', 'application/pdf').header('cache-control', 'no-store').send(Buffer.from(made.bytes)); });
  app.post(base, async (request, reply) => { const o = await requireOperator(request, 'forms.map'); const { meta, bytes } = await upload(request); const { replaces } = z.object({ replaces: z.uuid().nullish() }).parse(meta); return reply.code(201).send(await addTemplate(o, Details.parse(meta), bytes, { replaces, how: 'person' })); });
  app.patch(`${base}/:id`, async (request) => { const o = await requireOperator(request, 'forms.map'); await editDetails(o, idOf(request), Details.parse(request.body)); return detail(idOf(request)); });
  app.post(`${base}/:id/decide`, async (request) => { const o = await requireOperator(request, 'forms.map'); await decide(o, idOf(request), z.object({ key: z.string().min(1).max(300), action: z.enum(['accept', 'change', 'clear']), use: z.enum(['record', 'attested', 'staff', 'plan']).optional(), field: z.string().max(80).nullish(), value: z.string().max(80).nullish(), attests: z.string().max(40).nullish(), element: z.string().max(12).nullish() }).parse(request.body)); return detail(idOf(request)); });
  app.post(`${base}/:id/checks`, async (request) => { await requireOperator(request, 'forms.map'); const t = await template(idOf(request)); const m = (await mapsOf(t.id)).find((x) => x.status !== 'retired'); if (!m) throw conflict('This form has no map yet.'); return { checks: await checkMap(t, m) }; });
  app.post(`${base}/:id/submit`, async (request) => { const o = await requireOperator(request, 'forms.map'); await submit(o, idOf(request)); return detail(idOf(request)); });
  app.post(`${base}/:id/return`, async (request) => { const o = await requireOperator(request, 'forms.map'); await sendBack(o, idOf(request), z.object({ note: z.string().max(1000) }).parse(request.body).note); return detail(idOf(request)); });
  app.post(`${base}/:id/approve`, async (request) => { const o = await requireOperator(request, 'forms.approve'); await approve(o, idOf(request)); return detail(idOf(request)); });
  app.post(`${base}/:id/version`, async (request) => { const o = await requireOperator(request, 'forms.map'); await nextVersion(o, idOf(request)); return detail(idOf(request)); });
  app.post(`${base}/:id/retire`, async (request) => { const o = await requireOperator(request, 'forms.approve'); await retire(o, idOf(request), z.object({ reason: z.string().max(500) }).parse(request.body).reason); return detail(idOf(request)); });
  app.post(`${base}/:id/check`, async (request) => { const o = await requireOperator(request, 'forms.map'); return check(o, idOf(request)); });
  app.post(`${base}/:id/compare`, async (request) => { const o = await requireOperator(request, 'forms.map'); const { bytes } = await upload(request); return compareFile(o, idOf(request), bytes); });
  app.post(`${base}/:id/visited`, async (request) => { const o = await requireOperator(request, 'forms.map'); await visited(o, idOf(request), z.object({ linked: z.boolean() }).parse(request.body).linked); return detail(idOf(request)); });
  app.post(`${base}/verify`, async (request) => { await requireOperator(request, 'forms.map'); return verifyFiles(); });
}
