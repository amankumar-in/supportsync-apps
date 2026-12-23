import { z } from 'zod';
import { query } from '../../db/client.js';
import { DEFAULT_ZONE, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { requireMember } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { assertAgencyScope, consoleAudit, requireOperator } from './access.js';
import { confirmOperator, requireConfirmed } from './confirm.js';
import { capabilityList, entitlementsOf, MODULE_CATALOG } from './entitlements.js';
import { holding, STATUSES } from './holdings.js';
import { PLANS } from './registry.js';
import { planOfPayer } from './send-gate.js';
import { archiveFlag, FLAG_SCOPES, FLAG_TYPES, listFlags, listSwitches, saveFlag, setSwitch, SWITCHES } from './switches.js';
import { loadAgency, patchPlatformInfo, platformInfo } from './tenant-info.js';
import { cancelScheduled, comparePackages, grantModule, packageVersions, previewPackage } from './tenants/packages.js';
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.');
const keys = (o) => Object.keys(o);
const flagBody = z.object({ name: z.string().trim().min(2, 'Name is required.').max(120), description: z.string().max(1000).nullish(), type: z.enum(keys(FLAG_TYPES)), owner_name: z.string().trim().min(2, 'Owner is required.').max(120), on_for_all: z.boolean().default(false), percent: z.number().int().min(0).max(100).default(0), remove_by: day.nullish(), rules: z.array(z.object({ scope: z.enum(keys(FLAG_SCOPES)), value: z.string().trim().min(1).max(200), is_on: z.boolean() })).max(500).default([]) });
export async function controlRoutes(app) {
    const forAgency = async (request, key) => { const o = await requireOperator(request, key); assertAgencyScope(o, z.uuid().parse(request.params.id)); return o; };
    const sure = async (request, key) => { const o = await forAgency(request, key); await requireConfirmed(request, o); return o; };
    app.post('/api/console/confirm', async (request) => { const o = await requireOperator(request); await confirmOperator(request, o, z.object({ password: z.string().min(1, 'Password is required.').max(200) }).parse(request.body).password); return { ok: true }; });
    // ---- packages ----
    app.get('/api/console/agencies/:id/package/preview', async (request) => { await forAgency(request, 'entitlements.edit'); return previewPackage(request.params.id, { packageKey: String(request.query.package ?? ''), from: request.query.from || null }); });
    app.delete('/api/console/agencies/:id/package/scheduled', async (request) => { await cancelScheduled(request.params.id, await sure(request, 'entitlements.edit')); return { ok: true }; });
    app.post('/api/console/agencies/:id/modules/:key', async (request) => { const o = await sure(request, 'entitlements.edit'); await grantModule(request.params.id, request.params.key, z.object({ on: z.boolean(), from: day.nullish(), to: day.nullish(), orderRef: z.string().max(200).nullish(), reason: z.string().max(1000).nullish() }).parse(request.body), o); return { ok: true }; });
    app.get('/api/console/packages/:key/versions', async (request) => { await requireOperator(request); return { versions: await packageVersions(request.params.key) }; });
    app.get('/api/console/packages/:key/compare', async (request) => { await requireOperator(request); return comparePackages(request.params.key, Number(request.query.a), Number(request.query.b)); });
    // ---- off switches and flags ----
    app.get('/api/console/controls', async (request) => { const o = await requireOperator(request); const mine = o.scopeAgencyId; return { switches: Object.entries(SWITCHES).map(([key, [name]]) => ({ key, name })), history: (await listSwitches()).filter((s) => !mine || s.agency_id === null || s.agency_id === mine), flags: mine ? [] : await listFlags(), types: Object.entries(FLAG_TYPES).map(([value, label]) => ({ value, label })), scopes: Object.entries(FLAG_SCOPES).map(([value, label]) => ({ value, label })), denied: await query(`select d.key, a.name as agency, d.agency_id, d.role, sum(d.n)::int as n, max(d.day) as last from pc_denied d join agency a on a.id = d.agency_id where d.day > $1::date - 30 and ($2::uuid is null or d.agency_id = $2) group by 1, 2, 3, 4 order by n desc limit 200`, [dayIn(DEFAULT_ZONE), mine ?? null]) }; });
    app.post('/api/console/switches', async (request) => { const o = await requireOperator(request, 'flags.change'); const b = z.object({ key: z.enum(keys(SWITCHES)), agencyId: z.uuid().nullable(), on: z.boolean(), reason: z.string().max(500) }).parse(request.body); if (o.scopeAgencyId && b.agencyId !== o.scopeAgencyId)
        throw badRequest('Your Operator account is limited to one agency.'); await requireConfirmed(request, o); await setSwitch(o, b.key, b); return { ok: true }; });
    const flags = async (request) => { const o = await requireOperator(request, 'flags.change'); if (o.scopeAgencyId)
        throw badRequest('Your Operator account is limited to one agency.'); await requireConfirmed(request, o); return o; };
    app.post('/api/console/flags', async (request) => { const o = await flags(request); const b = flagBody.extend({ key: z.string().trim().min(3, 'Key is required.').max(61) }).parse(request.body); await saveFlag(o, b.key, b, true); return { ok: true }; });
    app.put('/api/console/flags/:key', async (request) => { await saveFlag(await flags(request), request.params.key, flagBody.parse(request.body), false); return { ok: true }; });
    app.delete('/api/console/flags/:key', async (request) => { await archiveFlag(await flags(request), request.params.key); return { ok: true }; });
    // ---- sending ----
    app.get('/api/console/agencies/:id/sending', async (request) => { await forAgency(request); const a = await loadAgency(request.params.id); const info = platformInfo(a); const payers = await query(`select id, name, type from o_payer where agency_id = $1 and deleted_at is null order by name`, [a.id]); return { goAhead: info.goAhead, plans: PLANS.map((p) => ({ value: p.id, label: p.name })), payers: await Promise.all(payers.map(async (p) => ({ ...p, plan: await planOfPayer(a, p.id), chosen: p.id in info.payerPlans }))) }; });
    app.put('/api/console/agencies/:id/sending/payers/:payer', async (request) => {
        const o = await sure(request, 'production.switch');
        const a = await loadAgency(request.params.id);
        const { plan } = z.object({ plan: z.string().max(20).nullable() }).parse(request.body);
        if (plan && plan !== 'other' && !PLANS.some((p) => p.id === plan))
            throw badRequest('Choose a health plan from the list.');
        const [p] = await query(`select name from o_payer where agency_id = $1 and id = $2 and deleted_at is null`, [a.id, z.uuid().parse(request.params.payer)]);
        if (!p)
            throw notFound('Payer');
        const info = platformInfo(a);
        await patchPlatformInfo(a.id, { payerPlans: { ...info.payerPlans, [request.params.payer]: plan ?? '' } });
        await consoleAudit(o, { action: 'sending.payer', area: 'readiness', agencyId: a.id, target: request.params.payer, summary: `${a.name}: ${p.name} ${plan ? `stands for ${plan === 'other' ? 'a payer outside the health plan list' : PLANS.find((x) => x.id === plan).name}` : 'is not set up for electronic sending'}.`, before: info.payerPlans[request.params.payer] ?? null, after: plan });
        return { ok: true };
    });
    app.put('/api/console/agencies/:id/sending/go-ahead', async (request) => {
        const o = await sure(request, 'production.switch');
        const a = await loadAgency(request.params.id);
        const b = z.object({ on: z.boolean(), reference: z.string().trim().max(200).nullish(), reason: z.string().trim().max(500).nullish() }).parse(request.body);
        if (b.on && !b.reference)
            throw badRequest('The reference of the owner’s written go-ahead is required.');
        if (!b.on && !b.reason)
            throw badRequest('Reason is required.');
        const info = platformInfo(a);
        if (b.on && (info.kind !== 'production' || !info.baaReference))
            throw badRequest('Real sending needs a production agency with a business associate agreement on file.');
        const next = b.on ? { reference: b.reference, by: o.user.name, at: now().toISOString() } : null;
        await patchPlatformInfo(a.id, { goAhead: next });
        await consoleAudit(o, { action: b.on ? 'sending.on' : 'sending.off', area: 'readiness', agencyId: a.id, summary: `Real sending ${b.on ? `allowed for ${a.name}, reference ${b.reference}` : `stopped for ${a.name}`}.`, before: info.goAhead, after: next, reason: b.reason ?? null, agencySummary: `SupportSync ${b.on ? 'allowed' : 'stopped'} real sending for your agency.` });
        return { ok: true };
    });
    // ---- what the agency's administrator sees ----
    app.get('/api/package', async (request) => {
        const ctx = await requireMember(request);
        const a = ctx.agency;
        const e = entitlementsOf(a);
        const [pack] = e?.packageKey ? await query(`select name from pc_package where key = $1 order by version desc limit 1`, [e.packageKey]) : [];
        const next = a.settings.entitlements?.next;
        const nextOn = next && next.from > dayIn(a.timezone) ? next : null;
        return { package: pack?.name ?? (e?.packageKey === 'full' ? 'Full platform' : null), status: a.status, status_label: STATUSES[a.status] ?? a.status, reason: platformInfo(a).suspendedReason, next: nextOn ? { from: nextOn.from, ends: MODULE_CATALOG.filter((m) => m.scope === 'tenant' && e?.modules[m.key]?.on && !nextOn.modules[m.key]?.on).map((m) => m.name) } : null, may_ask: ctx.can('setup.agency'), modules: capabilityList(a).filter((m) => MODULE_CATALOG.find((x) => x.key === m.key).scope === 'tenant').map((m) => ({ key: m.key, name: m.name, description: MODULE_CATALOG.find((x) => x.key === m.key).description, always: m.reason === 'never_gated', state: holding(a, m.key), ends: e?.modules[m.key]?.to ?? null, open: [] })), endings: await query(`select module, ended_on, open from pc_ending where agency_id = $1 order by ended_on desc`, [a.id]) };
    });
    app.post('/api/package/ask', async (request) => { const ctx = await requireMember(request); const { assertCan } = await import('../../lib/context.js'); assertCan(ctx, 'setup.agency'); const b = z.object({ text: z.string().trim().min(3, 'What you need is required.').max(2000) }).parse(request.body); await query(`insert into pc_package_request (agency_id, text, asked_by_name, asked_at) values ($1,$2,$3,$4)`, [ctx.agency.id, b.text, ctx.user.name, now()]); await consoleAudit(null, { action: 'package.ask', area: 'entitlements', agencyId: ctx.agency.id, summary: `${ctx.agency.name} asked for a change of its package.`, agencySummary: 'Asked SupportSync for a change of the package.' }); return { ok: true }; });
    app.get('/api/console/package-requests', async (request) => { const o = await requireOperator(request, 'entitlements.edit'); return { requests: await query(`select r.*, a.name as agency from pc_package_request r join agency a on a.id = r.agency_id where ($1::uuid is null or r.agency_id = $1) order by r.done_at is not null, r.asked_at desc limit 300`, [o.scopeAgencyId ?? null]) }; });
    app.post('/api/console/package-requests/:id/done', async (request) => { const o = await requireOperator(request, 'entitlements.edit'); const b = z.object({ answer: z.string().trim().min(3, 'Answer is required.').max(2000) }).parse(request.body); const [r] = await query(`update pc_package_request set done_at = $2, done_by_name = $3, answer = $4 where id = $1 and done_at is null and ($5::uuid is null or agency_id = $5) returning agency_id`, [z.uuid().parse(request.params.id), now(), o.user.name, b.answer, o.scopeAgencyId ?? null]); if (!r)
        throw notFound('Request'); await consoleAudit(o, { action: 'package.answer', area: 'entitlements', agencyId: r.agency_id, summary: 'Answered a request about the package.', agencySummary: `SupportSync answered your request: ${b.answer}` }); return { ok: true }; });
}
