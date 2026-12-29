// What the console controls for one agency or for all: single modules, a change of package before it is made, off switches, flags, the
// payers that stand for a health plan, and the owner's go-ahead for real sending.
import { specialPermissions } from '../../platform/permissions.js';
import { allObjects } from '../../platform/registry.js';
import { agencyDomains, prepareDomain, present } from '../messaging/own-domain.js';
import { gatesOf } from './gates.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { across } from '../../db/scope.js';
import { CASES, KINDS } from '../ai/evaluation-cases.js';
import { approveEvaluation, currentVersion, evaluateChange, listEvaluations, startEvaluation } from '../ai/evaluation.js';
import { aiAway, AWAY_WORDS } from '../assistant/away.js';
import { processor, providerReady } from '../assistant/provider.js';
import { DEFAULT_ZONE, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { requireMember } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { every, once } from '../../lib/jobs.js';
import { assertAgencyScope, consoleAudit, requireOperator, type Operator } from './access.js';
import { confirmOperator, requireConfirmed } from './confirm.js';
import { capabilityList, catalogEntry, entitlementsOf, MODULE_CATALOG } from './entitlements.js';
import { STATUSES, holding, moduleOfObject, moduleOfPermission } from './holdings.js';
import { planById, PLANS, programByKey } from './registry.js';
import { planOfPayer } from './send-gate.js';
import { stateRuleRoutes } from './state-rules.js';
import { upkeepRoutes } from './upkeep.js';
import { AI_FEATURES, archiveFlag, FLAG_SCOPES, FLAG_TYPES, listFlags, listSwitches, saveFlag, setSwitch, SWITCHES, type AiFeature, type SwitchKey } from './switches.js';
import { loadAgency, patchPlatformInfo, platformInfo } from './tenant-info.js';
import { cancelScheduled, comparePackages, grantModule, packageVersions, previewPackage } from './tenants/packages.js';

type P = { Params: Record<string, string>; Querystring: Record<string, string | undefined> }; const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.'); const keys = <T extends object>(o: T) => Object.keys(o) as [string, ...string[]];
const flagBody = z.object({ name: z.string().trim().min(2, 'Name is required.').max(120), description: z.string().max(1000).nullish(), type: z.enum(keys(FLAG_TYPES)), owner_name: z.string().trim().min(2, 'Owner is required.').max(120), on_for_all: z.boolean().default(false), percent: z.number().int().min(0).max(100).default(0), remove_by: day.nullish(), rules: z.array(z.object({ scope: z.enum(keys(FLAG_SCOPES)), value: z.string().trim().min(1).max(200), is_on: z.boolean() })).max(500).default([]) });
const cellName = (plan: string, program: string) => `${planById(plan)?.shortName ?? plan}, ${programByKey(program)?.name ?? program}`;
export async function controlRoutes(app: FastifyInstance) {
  await app.register(stateRuleRoutes); await app.register((await import('./sales/bridge.js')).bridgeRoutes); await app.register(upkeepRoutes);
  const forAgency = async (request: FastifyRequest<P>, key?: string): Promise<Operator> => { const o = await requireOperator(request, key); assertAgencyScope(o, z.uuid().parse(request.params.id)); return o; }; const sure = async (request: FastifyRequest<P>, key: string) => { const o = await forAgency(request, key); await requireConfirmed(request, o); return o; };
  app.post('/api/console/confirm', async (request) => { const o = await requireOperator(request); await confirmOperator(request, o, z.object({ password: z.string().min(1, 'Password is required.').max(200) }).parse(request.body).password); return { ok: true }; });

  // ---- packages ----
  app.get<P>('/api/console/agencies/:id/package/preview', async (request) => { await forAgency(request, 'entitlements.edit'); return previewPackage(request.params.id!, { packageKey: String(request.query.package ?? ''), from: request.query.from || null }); });
  app.delete<P>('/api/console/agencies/:id/package/scheduled', async (request) => { await cancelScheduled(request.params.id!, await sure(request, 'entitlements.edit')); return { ok: true }; });
  app.post<P>('/api/console/agencies/:id/modules/:key', async (request) => { const o = await sure(request, 'entitlements.edit'); await grantModule(request.params.id!, request.params.key!, z.object({ on: z.boolean(), from: day.nullish(), to: day.nullish(), orderRef: z.string().max(200).nullish(), reason: z.string().max(1000).nullish() }).parse(request.body), o); return { ok: true }; });
  app.get<P>('/api/console/packages/:key/versions', async (request) => { await requireOperator(request); return { versions: await packageVersions(request.params.key!) }; });
  app.get<P>('/api/console/packages/:key/compare', async (request) => { await requireOperator(request); return comparePackages(request.params.key!, Number(request.query.a), Number(request.query.b)); });

  // ---- off switches and flags ----
  app.get('/api/console/controls', async (request) => { const o = await requireOperator(request); const mine = o.scopeAgencyId; return { switches: Object.entries(SWITCHES).map(([key, [name]]) => ({ key, name })), features: Object.entries(AI_FEATURES).map(([value, [label]]) => ({ value, label })), cells: (await query<{ id: string; agency_id: string; plan_id: string; program: string }>(`select id, agency_id, plan_id, program from pc_cell where $1::uuid is null or agency_id = $1 order by plan_id, program`, [mine ?? null])).map((c) => ({ ...c, name: cellName(c.plan_id, c.program) })), history: (await listSwitches()).filter((s) => !mine || s.agency_id === null || s.agency_id === mine).map((s) => ({ ...s, cell: s.plan_id ? cellName(s.plan_id, s.program!) : null })), flags: mine ? [] : await listFlags(), types: Object.entries(FLAG_TYPES).map(([value, label]) => ({ value, label })), scopes: Object.entries(FLAG_SCOPES).map(([value, label]) => ({ value, label })), denied: await query(`select d.key, a.name as agency, d.agency_id, d.role, sum(d.n)::int as n, max(d.day) as last from pc_denied d join agency a on a.id = d.agency_id and a.settings->'platform'->>'company' is distinct from 'true' where d.day > $1::date - 30 and ($2::uuid is null or d.agency_id = $2) group by 1, 2, 3, 4 order by n desc limit 200`, [dayIn(DEFAULT_ZONE), mine ?? null]) }; });
  // What each agency holds and which sending gates stand open, on the one screen with switches and flags (CONS-212).
  app.get('/api/console/controls/holdings', async (request) => {
    const o = await requireOperator(request); const agencies = await query<{ id: string; name: string; timezone: string; settings: Record<string, unknown> }>(`select id, name, timezone, settings from agency where status <> 'closed' and settings->'platform'->>'company' is distinct from 'true' and ($1::uuid is null or id = $1) order by name`, [o.scopeAgencyId ?? null]);
    const packages = agencies.flatMap((a) => Object.entries(entitlementsOf(a)?.modules ?? {}).map(([module, g]) => ({ key: `${a.id}:${module}`, agency: a.name, agencyId: a.id, name: catalogEntry(module)?.name ?? module, on: g.on, from: g.from ?? null, to: g.to ?? null, order: g.orderRef ?? null })));
    const gates = (await Promise.all(agencies.map(async (a) => (await gatesOf(a)).map((g) => ({ ...g, key: `${a.id}:${g.key}`, agency: a.name, agencyId: a.id }))))).flat();
    return { packages, gates };
  });
  app.post('/api/console/switches', async (request) => { const o = await requireOperator(request, 'flags.change'); const b = z.object({ key: z.enum(keys(SWITCHES)), agencyId: z.uuid().nullable(), feature: z.enum(keys(AI_FEATURES)).nullish(), cell: z.object({ plan_id: z.string().max(60), program: z.string().max(60) }).nullish(), on: z.boolean(), reason: z.string().max(500) }).parse(request.body); if (o.scopeAgencyId && b.agencyId !== o.scopeAgencyId) throw badRequest('Your Operator account is limited to one agency.'); await requireConfirmed(request, o); await setSwitch(o, b.key as SwitchKey, { ...b, feature: (b.feature ?? null) as AiFeature | null }); return { ok: true }; });
  const flags = async (request: FastifyRequest) => { const o = await requireOperator(request, 'flags.change'); if (o.scopeAgencyId) throw badRequest('Your Operator account is limited to one agency.'); await requireConfirmed(request, o); return o; };
  app.post('/api/console/flags', async (request) => { const o = await flags(request); const b = flagBody.extend({ key: z.string().trim().min(3, 'Key is required.').max(61) }).parse(request.body); await saveFlag(o, b.key, b as never, true); return { ok: true }; });
  app.put<P>('/api/console/flags/:key', async (request) => { await saveFlag(await flags(request), request.params.key!, flagBody.parse(request.body) as never, false); return { ok: true }; });
  app.delete<P>('/api/console/flags/:key', async (request) => { await archiveFlag(await flags(request), request.params.key!); return { ok: true }; });

  // ---- versions of the AI ----
  const awayNow = () => { const a = aiAway(); return a && { why: AWAY_WORDS[a.why], since: a.since, next: a.next }; };
  app.get('/api/console/ai', async (request) => { await requireOperator(request); const v = await currentVersion(); const runs = await listEvaluations(); return { current: { ...v, provider: processor().name, connected: providerReady(), away: awayNow(), approved: runs.find((r) => r.model === v.model && r.config === v.config && r.approved_at) ?? null }, runs, cases: CASES.map(({ key, name, kind, must }) => ({ key, name, kind: KINDS[kind], must })) }; });
  const forAll = async (request: FastifyRequest, key: string) => { const o = await requireOperator(request, key); if (o.scopeAgencyId) throw badRequest('Your Operator account is limited to one agency.'); return o; };
  app.post('/api/console/ai/evaluations', async (request, reply) => { const o = await forAll(request, 'readiness.manage'); const id = await startEvaluation(app, o.user.name); await consoleAudit(o, { action: 'ai.evaluate', area: 'ai', target: id, summary: 'Started an evaluation of the AI' }); return reply.code(201).send({ id }); });
  app.post<P>('/api/console/ai/evaluations/:id/approve', async (request) => { const o = await forAll(request, 'readiness.manage'); await requireConfirmed(request, o); await approveEvaluation(o, z.uuid().parse(request.params.id), z.object({ note: z.string().max(1000).default('') }).parse(request.body ?? {}).note); return { ok: true }; });
  // A new version, or a change of the guidance library, is run by itself.
  app.addHook('onReady', async () => { if (process.env.DISABLE_JOBS === 'true' || process.env.NODE_ENV === 'test') return; const look = () => across('jobs', () => evaluateChange(app)).catch((e) => console.error('AI evaluation:', e)); once(look, 5 * 60_000); every(look, 60 * 60_000); });

  // ---- sending ----
  app.get<P>('/api/console/agencies/:id/sending', async (request) => { await forAgency(request); const a = await loadAgency(request.params.id!); const info = platformInfo(a); const payers = await query<{ id: string; name: string; type: string | null }>(`select id, name, type from o_payer where agency_id = $1 and deleted_at is null order by name`, [a.id]); return { goAhead: info.goAhead, gates: await gatesOf(a), plans: PLANS.map((p) => ({ value: p.id, label: p.name })), payers: await Promise.all(payers.map(async (p) => ({ ...p, plan: await planOfPayer(a, p.id), chosen: p.id in info.payerPlans }))), domains: (await agencyDomains(a.id)).map((d) => ({ id: d.id, records: d.records, ready_by: d.ready_by, ready_at: d.ready_at, ...present(d, a) })) }; });
  app.put<P>('/api/console/agencies/:id/sending/payers/:payer', async (request) => {
    const o = await sure(request, 'production.switch'); const a = await loadAgency(request.params.id!); const { plan } = z.object({ plan: z.string().max(20).nullable() }).parse(request.body); if (plan && plan !== 'other' && !PLANS.some((p) => p.id === plan)) throw badRequest('Choose a health plan from the list.'); const [p] = await query<{ name: string }>(`select name from o_payer where agency_id = $1 and id = $2 and deleted_at is null`, [a.id, z.uuid().parse(request.params.payer)]); if (!p) throw notFound('Payer'); const info = platformInfo(a);
    await patchPlatformInfo(a.id, { payerPlans: { ...info.payerPlans, [request.params.payer!]: plan ?? '' } }); await consoleAudit(o, { action: 'sending.payer', area: 'readiness', agencyId: a.id, target: request.params.payer, summary: `${a.name}: ${p.name} ${plan ? `stands for ${plan === 'other' ? 'a payer outside the health plan list' : PLANS.find((x) => x.id === plan)!.name}` : 'is not set up for electronic sending'}.`, before: info.payerPlans[request.params.payer!] ?? null, after: plan }); return { ok: true };
  });
  // The records of an agency's own domain, as the email provider or the web server gives them (messaging/own-domain.ts).
  app.put<P>('/api/console/agencies/:id/sending/domains/:domain', async (request) => {
    const o = await sure(request, 'production.switch'); const a = await loadAgency(request.params.id!); const text = z.string().max(1000).nullish();
    const b = z.object({ dkimHost: text, dkimValue: text, bounceHost: text, bounceTarget: text, spfInclude: text, webTarget: text, ready: z.boolean() }).parse(request.body); const { before, after } = await prepareDomain(a.id, z.uuid().parse(request.params.domain), b, o.user.name);
    await consoleAudit(o, { action: 'sending.domain', area: 'readiness', agencyId: a.id, target: before.id, summary: `${a.name}: ${after.domain} ${after.ready_at ? 'is set up' : 'is not set up yet'}.`, before: { ...before.records, ready: Boolean(before.ready_at) }, after: { ...after.records, ready: Boolean(after.ready_at) } }); return { ok: true };
  });
  app.put<P>('/api/console/agencies/:id/sending/go-ahead', async (request) => {
    const o = await sure(request, 'production.switch'); const a = await loadAgency(request.params.id!); const b = z.object({ on: z.boolean(), reference: z.string().trim().max(200).nullish(), reason: z.string().trim().max(500).nullish() }).parse(request.body); if (b.on && !b.reference) throw badRequest('The reference of the owner’s written go-ahead is required.'); if (!b.on && !b.reason) throw badRequest('Reason is required.'); const info = platformInfo(a); if (b.on && (info.kind !== 'production' || !info.baaReference)) throw badRequest('Real sending needs a production agency with a business associate agreement on file.');
    const next = b.on ? { reference: b.reference!, by: o.user.name, at: now().toISOString() } : null; await patchPlatformInfo(a.id, { goAhead: next }); await consoleAudit(o, { action: b.on ? 'sending.on' : 'sending.off', area: 'readiness', agencyId: a.id, summary: `Real sending ${b.on ? `allowed for ${a.name}, reference ${b.reference}` : `stopped for ${a.name}`}.`, before: info.goAhead, after: next, reason: b.reason ?? null, agencySummary: `SupportSync ${b.on ? 'allowed' : 'stopped'} real sending for your agency.` }); return { ok: true };
  });

  // ---- what the agency's administrator sees ----
  app.get('/api/package', async (request) => {
    const ctx = await requireMember(request); const a = ctx.agency; const e = entitlementsOf(a); const [pack] = e?.packageKey ? await query<{ name: string }>(`select name from pc_package where key = $1 order by version desc limit 1`, [e.packageKey]) : []; const next = (a.settings.entitlements as { next?: { from: string; packageKey?: string; modules: Record<string, { on: boolean }> } } | undefined)?.next; const nextOn = next && next.from > dayIn(a.timezone) ? next : null;
    const all = allObjects().map((x) => x.key); const roles = await query<{ id: string; name: string; permissions: string[] }>(`select id, name, permissions from role where agency_id = $1 order by name`, [a.id]);
    // A role sees a module when it may open a record type of it or holds one of its special permissions. A part that no permission opens is for everybody.
    const opens = roles.map((r) => ({ id: r.id, name: r.name, everything: r.permissions.includes('*'), parts: new Set(r.permissions.map(moduleOfPermission)) })); const guarded = new Set([...all.map(moduleOfObject), ...specialPermissions.map((p) => moduleOfPermission(p.key))]);
    const rolesOf = (key: string) => (guarded.has(key) ? opens.filter((r) => r.everything || r.parts.has(key)).map((r) => ({ id: r.id, name: r.name })) : null);
    return { package: pack?.name ?? (e?.packageKey === 'full' ? 'Full platform' : null), status: a.status, status_label: STATUSES[a.status as keyof typeof STATUSES] ?? a.status, reason: platformInfo(a).suspendedReason, next: nextOn ? { from: nextOn.from, ends: MODULE_CATALOG.filter((m) => m.scope === 'tenant' && e?.modules[m.key]?.on && !nextOn.modules[m.key]?.on).map((m) => m.name) } : null, may_ask: ctx.can('setup.agency'), modules: capabilityList(a).filter((m) => MODULE_CATALOG.find((x) => x.key === m.key)!.scope === 'tenant').map((m) => ({ key: m.key, name: m.name, description: MODULE_CATALOG.find((x) => x.key === m.key)!.description, always: m.reason === 'never_gated', state: holding(a, m.key), starts: e?.modules[m.key]?.from ?? null, roles: rolesOf(m.key), ends: e?.modules[m.key]?.to ?? null, open: [] })), endings: await query(`select module, ended_on, open from pc_ending where agency_id = $1 order by ended_on desc`, [a.id]) };
  });
  app.post('/api/package/ask', async (request) => { const ctx = await requireMember(request); const { assertCan } = await import('../../lib/context.js'); assertCan(ctx, 'setup.agency'); const b = z.object({ text: z.string().trim().min(3, 'What you need is required.').max(2000) }).parse(request.body); await (await import('./setup-requests.js')).askSupportSync(ctx, { area: 'package', page: '/setup/package', title: 'Change of the package', text: b.text }); return { ok: true }; });
}
