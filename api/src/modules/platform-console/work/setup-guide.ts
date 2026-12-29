// Sets up an agency from a few answers: package, setup packs, health plans, rules, first administrator and onboarding steps, with a receipt. Also the practice run, the onboarding clock and what waits
// for the agency. This file holds the routes; the plan is made in setup-plan.ts and carried out in setup-run.ts. Precedents: Stripe Atlas and Rocketlane's onboarding templates.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../../../db/client.js';
import { addDays, dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { notFound } from '../../../lib/errors.js';
import { count, usDay } from '../../../lib/words.js';
import { STARTER_PROGRAMS } from '../../programs/starter-catalog.js';
import { assertAgencyScope, requireOperator, type Operator } from '../access.js';
import { listInstalls } from '../packs/store.js';
import { PLANS, STAFF_SIZE_OPTIONS } from '../registry.js';
import { counties } from './profile-places.js';
import { clocks } from './setup-clock.js';
import { practiceRun, waitingOnAgency } from './setup-practice.js';
import { AGENCY_KINDS, answersShape, openQuestions, RECORDS_TODAY, WHO_BILLS } from './setup-plan.js';
import { draftOf, dropDraft, getDraft, mayMakeReal, notScoped, openDrafts, planFor, plansByCounty, runSetup, saveDraft, skipPart, startDraft, type Draft } from './setup-run.js';
import { addWaiting, type Waiting } from './waiting.js';

const today = () => dayIn(DEFAULT_ZONE, now());
const shown = (d: Draft) => ({ id: d.id, state: d.state, step: d.step, version: d.version, answers: d.answers, leftOut: d.left_out, agencyId: d.agency_id, parts: d.parts, createdBy: d.created_by_name, createdAt: d.created_at, updatedBy: d.updated_by_name, updatedAt: d.updated_at, startedBy: d.started_by_name, startedAt: d.started_at, finishedAt: d.finished_at, open: d.state === 'draft' ? openQuestions(d.answers, today()) : [] });
/** What was agreed and what was done, from the setup itself; which pack in which version, from the list of installations, so that it is never written down twice. */
async function receipt(o: Operator, agencyId: string) {
  const d = await draftOf(agencyId); if (!d) return null; const p = d.plan!; const installs = (await listInstalls(o, { agencyId })) as Array<{ pack_name: string; version: number; status: string; installed_at: Date }>;
  return { ...shown(d), package: p.package, roles: p.roles, notes: p.notes, startOn: p.startOn, left: p.left, notConfirmed: p.lines.filter((l) => l.group === 'rules' && !l.out && l.notConfirmed?.length).map((l) => ({ title: l.title, rules: l.notConfirmed! })), takenOut: p.lines.filter((l) => l.out).map((l) => l.title), packs: installs.filter((i) => i.status !== 'rolled_back').map((i) => ({ name: i.pack_name, version: i.version, at: i.installed_at })) };
}

type P = { Params: { id: string } };
const save = z.object({ version: z.number().int(), step: z.number().int().min(0).max(4), answers: z.unknown(), leftOut: z.array(z.string().max(120)).max(300).default([]) });
export async function setupGuideRoutes(app: FastifyInstance): Promise<void> {
  const maker = async (request: FastifyRequest) => { const o = await requireOperator(request, 'tenants.manage'); notScoped(o); return o; };
  const forAgency = async (request: FastifyRequest<P>, key?: string) => { const o = await requireOperator(request, key); assertAgencyScope(o, request.params.id); if (!(await query(`select 1 from agency where id::text = $1`, [request.params.id])).length) throw notFound('Agency'); return o; };

  app.get('/api/console/guided-setup', async (request) => {
    await maker(request); const byCounty = await plansByCounty();
    return { today: today(), drafts: (await openDrafts()).map(shown), questions: { kinds: AGENCY_KINDS, counties: counties().map((c) => ({ value: c.key, label: c.short })), programs: STARTER_PROGRAMS.map((p) => ({ value: p.type, label: p.name })), plans: PLANS.map((p) => ({ value: p.id, label: p.shortName })), plansByCounty: byCounty, staff: STAFF_SIZE_OPTIONS, records: RECORDS_TODAY, billing: WHO_BILLS } };
  });
  app.post('/api/console/guided-setup', async (request, reply) => { const o = await maker(request); reply.code(201); const b = z.object({ answers: z.unknown().optional(), requestId: z.uuid().nullish() }).parse(request.body ?? {}); return shown(await startDraft(o, b.answers, b.requestId)); });
  app.get<P>('/api/console/guided-setup/:id', async (request) => { await maker(request); return shown(await getDraft(request.params.id)); });
  app.put<P>('/api/console/guided-setup/:id', async (request) => { const o = await maker(request); const b = save.parse(request.body); return shown(await saveDraft(request.params.id, o, b)); });
  app.delete<P>('/api/console/guided-setup/:id', async (request) => { const o = await maker(request); await dropDraft(request.params.id, o); return { ok: true }; });
  app.get<P>('/api/console/guided-setup/:id/plan', async (request) => { await maker(request); const d = await getDraft(request.params.id); return { draft: shown(d), plan: d.plan ?? await planFor(answersShape.parse(d.answers), d.left_out) }; });
  app.post<P>('/api/console/guided-setup/:id/run', async (request) => { const o = await maker(request); const b = z.object({ version: z.number().int() }).parse(request.body); const r = await runSetup(request.params.id, o, request, { version: b.version }); return { ...shown(r.draft), signIn: r.signIn }; });

  app.get<P>('/api/console/agencies/:id/guided-setup', async (request) => ({ receipt: await receipt(await forAgency(request), request.params.id) }));
  app.post<P>('/api/console/agencies/:id/guided-setup/continue', async (request) => { const o = await forAgency(request, 'tenants.manage'); const d = await draftOf(request.params.id); if (!d) throw notFound('Setup'); const r = await runSetup(d.id, o, request, { again: true }); return shown(r.draft); });
  app.post<P>('/api/console/agencies/:id/guided-setup/skip', async (request) => { const o = await forAgency(request, 'tenants.manage'); const b = z.object({ part: z.string().max(200), reason: z.string({ error: 'Reason is required.' }).trim().min(3, 'Reason is required.').max(500) }).parse(request.body); if ((await draftOf(request.params.id))?.answers.real === 'real') await mayMakeReal(o, request); await skipPart(request.params.id, b.part, b.reason, o); return { ok: true }; });
  app.get<P>('/api/console/agencies/:id/practice-run', async (request) => { await forAgency(request); return practiceRun(request.params.id); });
  app.get<P>('/api/console/agencies/:id/onboarding-clock', async (request) => { await forAgency(request); return { clock: (await clocks(request.params.id))[0] ?? null, waiting: await waitingOnAgency(request.params.id) }; });
}

const OLD_DAYS = 3;
addWaiting('guided-setup', { label: 'Agency setups', needs: 'tenants.manage', read: async () => {
  // A draft has no agency yet, so an Operator of one agency never sees it; the list itself drops it for them.
  const old = addDays(today(), -OLD_DAYS); const stuck = now().getTime() - 10 * 60_000;
  return (await openDrafts()).flatMap((d): Waiting[] => {
    const name = d.answers.name ?? 'Agency without a name'; const to = d.agency_id ? `/console/agencies/${d.agency_id}?tab=setup` : `/console/agencies/setup?draft=${d.id}`; const base = { to, agencyId: d.agency_id, agency: d.agency_id ? d.answers.name : null, owner: d.created_by_name, ownerId: d.created_by, since: d.updated_at };
    if (d.state === 'draft') return dayIn(DEFAULT_ZONE, new Date(d.updated_at)) < old ? [{ ...base, key: `setup:${d.id}:draft`, group: 'now' as const, title: `Finish the setup of ${name}`, why: `Draft, last changed on ${usDay(dayIn(DEFAULT_ZONE, new Date(d.updated_at)))}`, tone: 'warn' as const }] : [];
    const failed = d.parts.filter((x) => x.state === 'failed'); if (d.state === 'partly' && failed.length) return [{ ...base, key: `setup:${d.id}:failed`, group: 'now' as const, title: `Repair the setup of ${name}`, why: `${count(failed.length, 'part')} failed: ${failed.map((x) => x.title).slice(0, 3).join(', ')}`, tone: 'bad' as const }];
    // Work that nobody has moved for ten minutes was interrupted. While it runs, every part writes the time.
    return d.state === 'partly' || new Date(d.updated_at).getTime() < stuck ? [{ ...base, key: `setup:${d.id}:stopped`, group: 'now' as const, title: `Continue the setup of ${name}`, why: 'The setup was interrupted', tone: 'bad' as const }] : [];
  });
} });
addWaiting('start-dates', { label: 'Start dates', needs: 'readiness.manage', read: async (o) => (await clocks(o.scopeAgencyId ?? null)).filter((c) => c.status !== 'complete' && c.forecast.risk).map((c) => ({
  key: `start-date:${c.agencyId}`, group: 'week' as const, title: `Start date at risk: ${c.agency}`, why: `${c.targetOn ? `Agreed ${usDay(c.targetOn)}${c.forecast.on ? `, now ${usDay(c.forecast.on)}` : ''}. ` : ''}${c.forecast.why}`, to: `/console/agencies/${c.agencyId}?tab=onboarding`, agencyId: c.agencyId, agency: c.agency, due: c.targetOn, owner: c.owner, ownerId: c.ownerId, tone: 'warn' as const })) });
