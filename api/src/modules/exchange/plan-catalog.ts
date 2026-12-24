// Health plans are set up once, by SupportSync, and every agency with a plan gets that setup: the payer with the plan's own numbers and
// the settings of its files. The plans are the ones of the console's registry (platform-console/registry.ts, P01 to P24 and those an
// Operator added); this table only adds what belongs to a plan and to no agency. An agency adds what is its own: its provider ID with
// the plan, its rates, its route and the plan's confirmation. Nothing is invented for a plan nobody has documents of: its files start
// from the state's layout and say "not confirmed". Precedent: the payer list of a clearinghouse (the payer is chosen, never typed again).
import { atOnce, query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { badRequest, conflict, fieldError, logFailure, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { consoleAudit, requireOperator } from '../platform-console/access.js';
import { ensureLayouts } from './layouts.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import { registerDdl } from '../../platform/ddl.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { PLANS, planById, planNamed } from '../platform-console/registry.js';
import { systemCtx } from '../scheduling/booking.js';
import { cencalStarter, checkProfile, statewideDefault, type FilePackaging, type Profile } from './packaging.js';
import { createProfile, ensureDefaults, updateProfile } from './profiles.js';
import { FILE_KINDS, FILE_NAMES, versionInForce, type FileKind } from './schema.js';
import { dayIn } from '../../lib/agency-date.js';

registerDdl(
  `create table if not exists plan_catalog (
     plan_id text primary key, payer jsonb not null default '{}', files jsonb, notes text, version integer not null default 1, changed_by text not null, changed_at timestamptz not null
   )`,
  // Which agencies took a plan from the catalog, so that a change of the plan finds them. A fact about the agency's setup, about no member.
  `create table if not exists plan_catalog_agency (
     agency_id uuid not null references agency(id) on delete cascade, plan_id text not null, added_at timestamptz not null, primary key (agency_id, plan_id)
   )`,
);

/** What a payer record takes from the plan and not from the agency. Empty means not known: the agency's payer then says nothing, never a guess. */
export const PAYER_KEYS = ['payer_id', 'eligibility_payer_id', 'edi_receiver_id', 'dhcs_plan_code'] as const;
export type PlanPayer = Partial<Record<(typeof PAYER_KEYS)[number], string>>;
/** What stays the agency's own in a file's settings when the plan's setup changes: whether it exchanges the file, and how it reaches the plan. */
const OWN_KEYS = ['enabled', 'route'] as const satisfies ReadonlyArray<keyof FilePackaging>;

export interface PlanEntry { planId: string; name: string; shortName: string; payer: PlanPayer; /** null: nothing known beyond the state's layout. */ files: Profile['files'] | null; notes: string | null; /** 0: as shipped, nobody changed it. */ version: number; changedBy: string | null; changedAt: string | null }
interface Row { plan_id: string; payer: PlanPayer; files: Profile['files'] | null; notes: string | null; version: number; changed_by: string; changed_at: string }

/** What is known of a plan before anybody set it up: only for the plan whose public guide the product was built from. */
const shipped = (planId: string): Profile['files'] | null => (planId === 'P06' ? cencalStarter().files : null);
const entry = (planId: string, row?: Row): PlanEntry => { const plan = planById(planId); if (!plan) throw notFound('The health plan'); return { planId, name: plan.name, shortName: plan.shortName, payer: row?.payer ?? {}, files: row ? row.files : shipped(planId), notes: row?.notes ?? null, version: row?.version ?? 0, changedBy: row?.changed_by ?? null, changedAt: row?.changed_at ?? null }; };
const rows = (): Promise<Row[]> => query<Row>(`select plan_id, payer, files, notes, version, changed_by, changed_at from plan_catalog`);

export async function planEntry(planId: string): Promise<PlanEntry> { return entry(planId, (await rows()).find((r) => r.plan_id === planId)); }
export async function planEntries(): Promise<PlanEntry[]> { const by = new Map((await rows()).map((r) => [r.plan_id, r])); return PLANS.map((p) => entry(p.id, by.get(p.id))); }

const clean = (payer: PlanPayer): PlanPayer => Object.fromEntries(PAYER_KEYS.map((k) => [k, String(payer[k] ?? '').trim()]).filter(([, v]) => v)) as PlanPayer;
/** The one way a plan's setup changes. Every agency with the plan gets it at once. */
export async function savePlanEntry(planId: string, input: { payer?: PlanPayer; files?: Profile['files'] | null; notes?: string | null }, by: string): Promise<{ entry: PlanEntry; agencies: number; refused: string[] }> {
  const before = await planEntry(planId); const payer = input.payer ? clean(input.payer) : before.payer; const files = input.files === undefined ? before.files : input.files;
  if (files) { const editions = Object.fromEntries(FILE_KINDS.map((k) => [k, versionInForce(k, dayIn(null))])); const problems = checkProfile({ status: 'not_confirmed', files, editions }); if (problems.length) throw badRequest(problems[0]!); }
  const notes = input.notes === undefined ? before.notes : input.notes?.trim() || null;
  await query(`insert into plan_catalog (plan_id, payer, files, notes, version, changed_by, changed_at) values ($1, $2, $3, $4, $5, $6, $7)
    on conflict (plan_id) do update set payer = excluded.payer, files = excluded.files, notes = excluded.notes, version = excluded.version, changed_by = excluded.changed_by, changed_at = excluded.changed_at`,
    [planId, JSON.stringify(payer), files ? JSON.stringify(files) : null, notes, before.version + 1, by, now()]);
  const next = await planEntry(planId); const refused: string[] = []; let agencies = 0;
  for (const id of await agenciesWith(planId)) { try { if (await inAgency(id, () => bring(id, next))) agencies += 1; } catch (e) { logFailure('A plan’s setup could not be brought to an agency')(e); refused.push(id); } }
  return { entry: next, agencies, refused };
}

/** Agencies that took the plan from the catalog. */
const agenciesWith = async (planId: string): Promise<string[]> => (await query<{ agency_id: string }>(`select agency_id from plan_catalog_agency where plan_id = $1`, [planId])).map((r) => r.agency_id);
/** How many agencies have each plan, for the console. A number, never a record. */
export async function agenciesByPlan(): Promise<Record<string, number>> { return Object.fromEntries((await query<{ plan_id: string; n: number }>(`select plan_id, count(*)::int as n from plan_catalog_agency group by plan_id`)).map((r) => [r.plan_id, r.n])); }

const ctxOf = async (agencyId: string): Promise<Ctx | null> => { const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [agencyId]); return agency && agency.status !== 'closed' ? systemCtx(agency, 'SupportSync') : null; };
/** The agency's payer for a plan: the one that arrived from the catalog, or the one the agency made itself under the plan's name. */
async function payerOf(ctx: Ctx, planId: string): Promise<{ id: string; catalog_plan_id: string | null } | null> {
  const all = await query<{ id: string; name: string; short_name: string | null; catalog_plan_id: string | null }>(`select id, name, short_name, catalog_plan_id from o_payer where agency_id = $1 and deleted_at is null order by created_at`, [ctx.agency.id]);
  return all.find((p) => p.catalog_plan_id === planId) ?? all.find((p) => !p.catalog_plan_id && (planNamed(p.name) === planId || planNamed(p.short_name) === planId)) ?? null;
}
/** The plan's settings of a file with what is the agency's own kept. */
const merged = (mine: Profile['files'], plan: Profile['files']): Profile['files'] => Object.fromEntries(Object.entries(plan).map(([kind, spec]) => { const own = mine[kind as FileKind]; return [kind, { ...spec, ...Object.fromEntries(OWN_KEYS.filter((k) => own?.[k] !== undefined).map((k) => [k, own![k]])) }]; })) as Profile['files'];

/**
 * A plan arrives at an agency: its payer, with the plan's numbers, and the setup of its files. An agency that has the payer already keeps
 * it as it is and is only told which plan it is; a setup it made itself is never replaced.
 */
export async function arrivePlan(agencyId: string, planId: string): Promise<{ payerId: string; made: boolean } | null> {
  const plan = await planEntry(planId); const ctx = await ctxOf(agencyId); if (!ctx) return null;
  return atOnce(async () => {
    await query('select pg_advisory_xact_lock(hashtext($1))', [`plan-arrives:${agencyId}:${planId}`]);
    const had = await payerOf(ctx, planId); let payerId = had?.id; const made = !had;
    if (!had) payerId = (await createRecord(ctx, 'payer', { name: plan.name, short_name: plan.shortName, type: 'medi_cal_mcp', status: 'active', catalog_plan_id: planId, ...plan.payer }, { system: true })).id;
    else if (!had.catalog_plan_id) await updateRecord(ctx, 'payer', had.id, { catalog_plan_id: planId }, { system: true });
    await query(`insert into plan_catalog_agency (agency_id, plan_id, added_at) values ($1, $2, $3) on conflict do nothing`, [agencyId, planId, now()]);
    await ensureDefaults(ctx);
    const [setup] = await query<{ id: string; catalog_plan_id: string | null }>(`select id, catalog_plan_id from o_exchange_profile where agency_id = $1 and payer_id = $2 and deleted_at is null`, [agencyId, payerId]);
    if (!setup) {
      // From the plan's own settings where SupportSync has them, otherwise from the state's layout: createProfile takes timing and agreements out of a copy.
      const record = await createProfile(ctx, { name: `${plan.shortName} files`, payerId: payerId!, from: 'statewide' });
      await updateRecord(ctx, 'exchange_profile', record.id, { catalog_plan_id: planId, catalog_version: plan.version, ...(plan.files ? { files: plan.files } : {}), notes: plan.notes ?? (plan.files ? null : 'SupportSync has no documents of this plan’s files yet. The state’s layout stands in until the plan sends its templates.') }, { system: true });
    }
    return { payerId: payerId!, made };
  });
}

/** A changed plan reaches one agency: the plan's numbers on its payer, and a new version of the file setup that came from the catalog. */
async function bring(agencyId: string, plan: PlanEntry): Promise<boolean> {
  const ctx = await ctxOf(agencyId); if (!ctx) return false; const payer = await payerOf(ctx, plan.planId); if (!payer?.catalog_plan_id) return false;
  if (Object.keys(plan.payer).length) await updateRecord(ctx, 'payer', payer.id, plan.payer, { system: true, reason: 'SupportSync changed the setup of this health plan' });
  const [setup] = await query<{ id: string; catalog_version: number | null }>(`select id, catalog_version from o_exchange_profile where agency_id = $1 and payer_id = $2 and catalog_plan_id = $3 and deleted_at is null`, [agencyId, payer.id, plan.planId]);
  if (setup && plan.files && Number(setup.catalog_version ?? -1) < plan.version) {
    const record = await getRecord(ctx, 'exchange_profile', setup.id, { system: true });
    await updateProfile(ctx, setup.id, { files: merged((record.files ?? {}) as Profile['files'], plan.files), reason: `SupportSync changed the setup of ${plan.shortName}'s files (version ${plan.version})` });
    await updateRecord(ctx, 'exchange_profile', setup.id, { catalog_version: plan.version }, { system: true });
  }
  return true;
}

/** The plans an agency's administrator can still add: the catalog without the ones the agency has. */
export async function plansToAdd(ctx: Ctx): Promise<Array<{ planId: string; name: string; shortName: string; filesKnown: boolean }>> {
  const all = await planEntries(); const has = new Set<string>(); for (const p of all) if (await payerOf(ctx, p.planId)) has.add(p.planId);
  return all.filter((p) => !has.has(p.planId)).map((p) => ({ planId: p.planId, name: p.name, shortName: p.shortName, filesKnown: Boolean(p.files) }));
}

// ---------- what the agency's administrator does ----------
defineAction({
  name: 'list_health_plans_to_add', title: 'List health plans to add', effect: 'read', permission: 'payer.create', description: 'Lists the health plans of SupportSync’s catalog that the agency does not have yet. Each arrives as a payer with its file setup.',
  input: z.object({}), run: async (ctx) => ({ plans: await plansToAdd(ctx) }),
});
defineAction({
  name: 'add_health_plan', title: 'Add a health plan', effect: 'change', permission: 'payer.create', description: 'Adds a health plan from SupportSync’s catalog: its payer, with the plan’s numbers where they are known, and the setup of its files. The agency then adds only what is its own, such as its provider ID with the plan.',
  input: z.object({ plan_id: z.string().trim().min(1, 'Health plan is required.').max(20).describe('The plan’s ID in the catalog, from list_health_plans_to_add.') }),
  run: async (ctx, i) => { if (!planById(i.plan_id)) throw fieldError('plan_id', 'Choose a health plan from the list.'); if (await payerOf(ctx, i.plan_id)) throw conflict('Your agency already has this health plan.'); const r = await arrivePlan(ctx.agency.id, i.plan_id); if (!r) throw badRequest('The health plan could not be added.'); return { payer_id: r.payerId }; },
});

// ---------- the console ----------
const Files = z.record(z.string(), z.record(z.string(), z.unknown()));
export async function planCatalogRoutes(app: FastifyInstance) {
  app.get('/api/console/health-plans', async (request) => { await requireOperator(request); await ensureLayouts(); const n = await agenciesByPlan(); return { plans: (await planEntries()).map((p) => ({ planId: p.planId, name: p.name, shortName: p.shortName, version: p.version, changedBy: p.changedBy, changedAt: p.changedAt, filesKnown: Boolean(p.files), payerKnown: PAYER_KEYS.filter((k) => p.payer[k]).length, agencies: n[p.planId] ?? 0 })) }; });
  app.get<{ Params: { id: string } }>('/api/console/health-plans/:id', async (request) => { await requireOperator(request); await ensureLayouts(); const p = await planEntry(request.params.id); return { plan: p, agencies: (await agenciesByPlan())[p.planId] ?? 0, statewide: statewideDefault().files, kinds: FILE_KINDS.map((k) => ({ kind: k, name: FILE_NAMES[k].name })) }; });
  app.put<{ Params: { id: string } }>('/api/console/health-plans/:id', async (request) => {
    const o = await requireOperator(request, 'readiness.manage'); const b = z.object({ payer: z.object(Object.fromEntries(PAYER_KEYS.map((k) => [k, z.string().max(80).nullish()]))).optional(), files: Files.nullish(), notes: z.string().max(2000).nullish() }).parse(request.body);
    const r = await savePlanEntry(request.params.id, { payer: b.payer as PlanPayer | undefined, files: b.files === undefined ? undefined : (b.files as Profile['files'] | null), notes: b.notes }, o.user.name);
    await consoleAudit(o, { action: 'health_plan.change', area: 'forms', summary: `Changed the setup of ${r.entry.name} to version ${r.entry.version}; ${count(r.agencies, 'agency', 'agencies')} got it` }); return { plan: r.entry, agencies: r.agencies, refused: r.refused.length };
  });
}
