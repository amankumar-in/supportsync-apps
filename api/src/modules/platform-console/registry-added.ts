// Health plans and programs an operator added in the console, beside the lists the product ships with (PROG-249). They take the same place everywhere: readiness, plan forms,
// workflows, rules and sending. A new one starts with nothing researched, so nothing can be sent for it until its go-live is done.
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { conflict, notFound } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { getPicklist, slug } from '../../platform/registry.js';
import { consoleAudit, requireOperator } from './access.js';
import { getSetting, setSetting } from './readiness/cells.js';
import { PLANS, PROGRAMS, type PlanEntry, type ProgramEntry } from './registry.js';
import { every, type Job } from '../../lib/jobs.js';

interface AddedPlan { id: string; name: string; shortName: string } interface AddedProgram { key: string; name: string; recordType: string }
interface Added { plans: AddedPlan[]; programs: AddedProgram[] }
const KEY = 'added_registry'; const NONE: Added = { plans: [], programs: [] }; const shipped = { plans: new Set(PLANS.map((p) => p.id)), programs: new Set(PROGRAMS.map((p) => p.key)) };
const same = (a: string, b: string) => slug(a) === slug(b);

function apply(added: Added): void {
  for (const p of added.plans) { const entry: PlanEntry = { ...p, formsCollected: false }; const at = PLANS.findIndex((x) => x.id === p.id); if (at < 0) PLANS.push(entry); else Object.assign(PLANS[at]!, entry); }
  const types = getPicklist('program_type')!.options;
  for (const p of added.programs) {
    const entry: ProgramEntry = { ...p, statewide: null }; const at = PROGRAMS.findIndex((x) => x.key === p.key); if (at < 0) PROGRAMS.push(entry); else Object.assign(PROGRAMS[at]!, entry);
    const option = types.find((o) => o.value === p.recordType); if (option) option.label = p.name; else types.splice(Math.max(0, types.findIndex((o) => o.value === 'grant')), 0, { value: p.recordType, label: p.name, added: true });
  }
}
export const loadAdded = async (): Promise<void> => apply(await getSetting<Added>(KEY, NONE));

const words = (max: number, label: string) => z.string().trim().min(1, `${label} is required.`).max(max);
const planBody = z.object({ name: words(160, 'Name'), shortName: words(40, 'Short name') }); const programBody = z.object({ name: words(120, 'Name') });
type P = { Params: { id: string } };

export async function addedRegistryRoutes(app: FastifyInstance) {
  // Another server sees a new plan or program within half a minute.
  let timer: Job | null = null; const again = () => void loadAdded().catch((error: unknown) => app.log.warn({ err: String(error) }, 'The added health plans and programs could not be read'));
  app.addHook('onReady', async () => { await loadAdded().catch(() => app.log.warn('The added health plans and programs could not be read')); if (process.env.NODE_ENV !== 'test') { timer = every(again, 30_000); } });
  app.addHook('onClose', async () => { if (timer) timer.stop(); });

  const change = async <T,>(work: (now: Added) => T): Promise<T> => { const now = structuredClone(await getSetting<Added>(KEY, NONE)); return work(now); };
  app.post('/api/console/readiness/plans', async (request, reply) => {
    const o = await requireOperator(request, 'readiness.manage'); const b = planBody.parse(request.body);
    const plan = await change(async (now) => {
      apply(now); if (PLANS.some((p) => same(p.name, b.name) || same(p.shortName, b.shortName) || same(p.name, b.shortName) || same(p.shortName, b.name))) throw conflict('This health plan is already on the list.');
      const id = `P${String(Math.max(...PLANS.map((p) => Number(p.id.slice(1)))) + 1).padStart(2, '0')}`; const added = { id, ...b }; now.plans.push(added); await setSetting(KEY, now, o); apply(now); return added;
    });
    await consoleAudit(o, { action: 'registry.plan', area: 'readiness', target: plan.id, summary: `Added the health plan ${plan.name}.`, after: plan }); return reply.code(201).send(plan);
  });
  app.post('/api/console/readiness/programs', async (request, reply) => {
    const o = await requireOperator(request, 'readiness.manage'); const b = programBody.parse(request.body);
    const program = await change(async (now) => {
      apply(now); const type = slug(b.name).slice(0, 40); if (PROGRAMS.some((p) => same(p.name, b.name)) || getPicklist('program_type')!.options.some((x) => x.value === type || same(x.label, b.name))) throw conflict('This program is already on the list.');
      const added = { key: type.toUpperCase(), name: b.name, recordType: type }; now.programs.push(added); await setSetting(KEY, now, o); apply(now); return added;
    });
    await consoleAudit(o, { action: 'registry.program', area: 'readiness', target: program.key, summary: `Added the program ${program.name}.`, after: program }); return reply.code(201).send(program);
  });
  // The name of an added entry can be corrected. Its key stays, because records and files carry it.
  app.put<P>('/api/console/readiness/plans/:id', async (request) => {
    const o = await requireOperator(request, 'readiness.manage'); const b = planBody.parse(request.body); if (shipped.plans.has(request.params.id)) throw conflict('This health plan came with SupportSync and keeps its name.');
    return change(async (now) => { const at = now.plans.find((p) => p.id === request.params.id); if (!at) throw notFound('Health plan'); const before = { ...at }; Object.assign(at, b); await setSetting(KEY, now, o); apply(now); await consoleAudit(o, { action: 'registry.plan', area: 'readiness', target: at.id, summary: `Renamed the health plan ${before.name} to ${at.name}.`, before, after: at }); return at; });
  });
  app.put<P>('/api/console/readiness/programs/:id', async (request) => {
    const o = await requireOperator(request, 'readiness.manage'); const b = programBody.parse(request.body); if (shipped.programs.has(request.params.id)) throw conflict('This program came with SupportSync and keeps its name.');
    return change(async (now) => { const at = now.programs.find((p) => p.key === request.params.id); if (!at) throw notFound('Program'); const before = { ...at }; at.name = b.name; await setSetting(KEY, now, o); apply(now); await consoleAudit(o, { action: 'registry.program', area: 'readiness', target: at.key, summary: `Renamed the program ${before.name} to ${at.name}.`, before, after: at }); return at; });
  });
  // How many agencies use each added entry, for the list.
  app.get('/api/console/readiness/added', async (request) => {
    await requireOperator(request, 'readiness.manage'); const now = await getSetting<Added>(KEY, NONE); const used = await query<{ plan_id: string; program: string; agency_id: string }>(`select distinct plan_id, program, agency_id from pc_cell`);
    const count = (of: (u: { plan_id: string; program: string }) => boolean) => new Set(used.filter(of).map((u) => u.agency_id)).size;
    return { plans: now.plans.map((p) => ({ ...p, agencies: count((u) => u.plan_id === p.id) })), programs: now.programs.map((p) => ({ ...p, agencies: count((u) => u.program === p.key) })) };
  });
}
