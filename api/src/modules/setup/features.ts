// What an agency may use, and what decides it. The answer is worked out in one fixed order and the first "no" wins: an emergency off switch, the package, an agreement or license that
// must be on file, go-live with a health plan, the person's role, and last the agency's own switch. Rules that protect people are not in this list: nothing turns them off (guardrails.ts).
// Precedents: Salesforce (org edition, then permission, then feature settings); LaunchDarkly shows which rule gave the answer.
import { z } from 'zod';
import { query, transaction } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, fieldError } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { invalidateAgencySetup } from '../../platform/engine.js';
import { FEATURES, featureOf, featureState, type FeatureState } from '../../platform/features.js';
import { recordSetupChange, registerSetupItem, sameState, type SetupSource, type SetupState } from '../../platform/setup-history.js';
import { assistantSettings } from '../assistant/settings.js';
import { processor, providerReady } from '../assistant/provider.js';
import { resolveFoster } from '../foster/settings.js';
import { resolveMeds } from '../meds/settings.js';
import { catalogEntry } from '../platform-console/entitlements.js';
import { holding } from '../platform-console/holdings.js';
import { processorProblem } from '../platform-console/processors.js';
import { sendGate, type Sending } from '../platform-console/send-gate.js';
import { switchedOff, type SwitchKey } from '../platform-console/switches.js';
import { agreementProblem, resolveRx } from '../rx/settings.js';
import { resolveTime } from '../time/settings.js';
import { dayIn } from '../../lib/agency-date.js';

export const STEPS = { off_switch: 'Emergency off switch', package: 'Your package', agreement: 'Agreement or license', go_live: 'Go-live with the health plan', role: 'Your role', agency: 'Your agency’s switch' } as const;
export type Step = keyof typeof STEPS;
export interface Check { step: Step; ok: boolean; words: string }
export interface Availability { on: boolean; /** The first step that says no. */ stopped_by: Step | null; message: string | null; checks: Check[] }
/** The one order. Whoever adds a step adds it here. */
export const ORDER = Object.keys(STEPS) as Step[];
export function decide(checks: Partial<Record<Step, string | null>>): Availability {
  const list = ORDER.filter((s) => s in checks).map((step): Check => ({ step, ok: checks[step] === null, words: checks[step] ?? 'Yes' })); const no = list.find((c) => !c.ok);
  return { on: !no, stopped_by: no?.step ?? null, message: no?.words ?? null, checks: list };
}

/** Features with a switch and rules on a page of their own. They are listed here and changed there. */
interface OwnPage { key: string; name: string; about: string; module: string; to: string; permission?: string; off?: SwitchKey; isOn: (ctx: Ctx) => boolean; agreement?: (ctx: Ctx) => Promise<string | null> | string | null }
const settingsOf = (ctx: Ctx) => (ctx.agency.settings ?? {}) as Record<string, unknown>;
const OWN: OwnPage[] = [
  { key: 'assistant', name: 'Assistant and AI writing', about: 'The chat beside every page, writing help and drafts', module: 'assistant', to: '/admin/assistant', off: 'ai', isOn: (ctx) => assistantSettings(ctx.agency).on, agreement: async (ctx) => (providerReady() ? processorProblem(ctx.agency, 'ai', processor().name.toLowerCase()) : 'The AI service is not connected.') },
  { key: 'medications', name: 'Medication administration', about: 'Medication orders, passes and counts, by program', module: 'clinical', to: '/admin/medications', isOn: (ctx) => resolveMeds(settingsOf(ctx)).on },
  { key: 'prescribing', name: 'Prescribing', about: 'Prescriptions to pharmacies through a certified service', module: 'clinical', to: '/admin/medications', isOn: (ctx) => resolveRx(settingsOf(ctx)).on, agreement: (ctx) => agreementProblem(resolveRx(settingsOf(ctx)), dayIn(ctx.agency.timezone, now())) },
  { key: 'foster_care', name: 'Foster care', about: 'Homes, placements and court dates', module: 'foster', to: '/admin/foster-care', isOn: (ctx) => resolveFoster(settingsOf(ctx)).on, agreement: (ctx) => { const f = resolveFoster(settingsOf(ctx)); return f.on || f.license_number ? null : 'The foster family agency license is not on file.'; } },
  { key: 'time_clock', name: 'Time clock', about: 'Clock in and out, time cards and payroll files', module: 'workforce', to: '/admin/time-cards', isOn: (ctx) => resolveTime(settingsOf(ctx)).on },
  { key: 'expenses', name: 'Expenses and mileage', about: 'Expense claims of staff', module: 'workforce', to: '/admin/time-cards', isOn: (ctx) => resolveTime(settingsOf(ctx)).expenses },
];
/** What leaves for a payer or a registry. Nobody at the agency switches it; the go-live page says what is missing. */
const SENDING: Array<{ key: string; name: string; about: string; what: Sending; module: string }> = [
  { key: 'send_claims', name: 'Electronic claims', about: 'Claims sent straight to payers', what: 'claims', module: 'billing' }, { key: 'send_eligibility', name: 'Electronic eligibility checks', about: 'Coverage asked of payers', what: 'eligibility', module: 'eligibility' },
  { key: 'send_authorizations', name: 'Electronic authorization requests', about: 'Requests sent straight to plans', what: 'authorizations', module: 'eligibility' }, { key: 'send_plan_files', name: 'Health plan files', about: 'Return files and trackers', what: 'plan_files', module: 'exchange' }, { key: 'send_immunizations', name: 'Immunization registry', about: 'Doses reported to the state registry', what: 'immunizations', module: 'clinical' },
];

const base = async (ctx: Ctx, module: string, off?: SwitchKey): Promise<Partial<Record<Step, string | null>>> => {
  const stop = (off ? await switchedOff(off, ctx.agency.id) : null) ?? await switchedOff('read_only', ctx.agency.id); const h = holding(ctx.agency, module);
  return { off_switch: stop?.message ?? null, package: h === 'held' || h === 'closing' ? null : `${catalogEntry(module)?.name ?? 'This'} ${h === 'read_only' ? 'ended for your agency' : 'is not in your package'}.` };
};
/** Whether this person can use a feature now, in this program and at this site, and what decides it. */
export async function availability(ctx: Ctx, key: string, where: { programId?: string | null; siteId?: string | null } = {}): Promise<Availability> {
  const own = OWN.find((f) => f.key === key); if (own) return decide({ ...(await base(ctx, own.module, own.off)), ...(own.agreement ? { agreement: await own.agreement(ctx) } : {}), agency: own.isOn(ctx) ? null : 'Turned off by your agency.' });
  const send = SENDING.find((f) => f.key === key); if (send) { const g = await sendGate(ctx.agency, { what: send.what }); const chain = await base(ctx, send.module); const plan = g.go === 'stop' && !['switched_off', 'not_in_package', 'suspended'].includes(g.code ?? ''); return decide({ ...chain, go_live: g.go === 'simulate' ? 'Fictional records only: it is simulated.' : g.code === 'payer_not_set' ? null : plan ? (g.message ?? '').replace(' Nothing was sent.', '') : null }); }
  const f = featureOf(key); if (!f) throw badRequest('There is no such feature.'); const s = featureState(ctx.agency, key); const missing = f.objects.every((o) => ctx.can(`${o}.create`)) ? null : 'Your role cannot add these.';
  // The agency's own switch also takes the right away, so a role that is only missing because of it is not blamed on the role.
  const byAgency = f.objects.some((o) => ctx.withheld?.get(`${o}.create`)?.code === 'switched_off'); const here = !s.on ? 'Turned off by your agency.' : where.programId && s.programs_off.includes(where.programId) ? 'Turned off in this program.' : where.siteId && s.sites_off.includes(where.siteId) ? 'Turned off at this site.' : null;
  return decide({ ...(await base(ctx, f.module)), role: byAgency ? null : missing, agency: here });
}

// ---------- Changing a switch ----------
const stateNow = async (ctx: Ctx, key: string): Promise<SetupState> => { const [row] = await query<{ v: Record<string, unknown> | null }>(`select settings #> array['features', $2] as v from agency where id = $1`, [ctx.agency.id, key]); return row?.v ?? null; };
async function apply(ctx: Ctx, key: string, state: SetupState, how: { source: SetupSource; note?: string | null }): Promise<void> {
  const f = featureOf(key); if (!f) throw badRequest('This feature no longer exists.');
  await transaction(async (q) => {
    const [row] = await q<{ v: SetupState }>(`select settings #> array['features', $2] as v from agency where id = $1 for update`, [ctx.agency.id, key]); const [names, before] = [new Map((await q<{ id: string; name: string }>(`select id::text, name from o_program where agency_id = $1 union all select id::text, name from o_site where agency_id = $1`, [ctx.agency.id])).map((r) => [r.id, r.name])), row?.v ?? null];
    await q(`update agency set settings = jsonb_set(settings, '{features}', case when $3::jsonb is null then coalesce(settings -> 'features', '{}') - $2::text else coalesce(settings -> 'features', '{}') || jsonb_build_object($2::text, $3::jsonb) end), updated_at = $4 where id = $1`, [ctx.agency.id, key, state === null ? null : JSON.stringify(state), now()]);
    const named = (s: SetupState): SetupState => ({ on: s?.on !== false, programs_off: ((s?.programs_off ?? []) as string[]).map((id) => ({ id, name: names.get(id) ?? 'A deleted program' })), sites_off: ((s?.sites_off ?? []) as string[]).map((id) => ({ id, name: names.get(id) ?? 'A deleted site' })) });
    await recordSetupChange(ctx, { kind: 'feature', item: key, label: f.name, before: named(before), after: named(state), ...how }, q);
  });
  const all = { ...((ctx.agency.settings?.features ?? {}) as Record<string, unknown>) }; if (state) all[key] = state; else delete all[key]; ctx.agency.settings = { ...ctx.agency.settings, features: all }; invalidateAgencySetup(ctx.agency.id);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: `Changed the feature ${f.name}`, ip: ctx.ip });
}
/** The history keeps names beside the IDs, so that it reads well; going back uses the IDs. */
const ofHistory = (s: SetupState): SetupState => (s ? { on: s.on !== false, programs_off: ((s.programs_off ?? []) as Array<{ id: string } | string>).map((x) => (typeof x === 'string' ? x : x.id)), sites_off: ((s.sites_off ?? []) as Array<{ id: string } | string>).map((x) => (typeof x === 'string' ? x : x.id)) } : null);
registerSetupItem({ kind: 'feature', label: 'Feature', permission: 'setup.customize', read: stateNow, apply: (ctx, key, state, how) => apply(ctx, key, ofHistory(state), how) });

export async function featureList(ctx: Ctx) {
  const places = async (object: 'program' | 'site') => query<{ id: string; name: string }>(`select id, name from o_${object} where agency_id = $1 and deleted_at is null and coalesce(status, '') <> 'inactive' order by name`, [ctx.agency.id]); const [programs, sites] = await Promise.all([places('program'), places('site')]);
  const line = async (f: { key: string; name: string; about: string }, more: Record<string, unknown>) => ({ key: f.key, name: f.name, about: f.about, ...(await availability(ctx, f.key)), ...more });
  return {
    programs, sites, can_edit: ctx.can('setup.customize'), order: ORDER.map((s) => STEPS[s]),
    features: await Promise.all([...FEATURES.map((f) => { const s = featureState(ctx.agency, f.key); return line(f, { kind: 'switch', by: f.by, state: s, changed: !s.on || s.programs_off.length + s.sites_off.length > 0, to: null }); }), ...OWN.map((f) => line(f, { kind: 'page', by: [], state: { on: f.isOn(ctx), programs_off: [], sites_off: [] }, changed: false, to: f.to })), ...SENDING.map((f) => line(f, { kind: 'sending', by: [], state: null, changed: false, to: '/readiness' }))]),
  };
}
defineAction({ name: 'list_features', title: 'View features', effect: 'read', permission: ['setup.customize'], description: 'Every feature that an agency can turn on or off, everywhere or in single programs and sites, and for each what decides whether it can be used: off switch, package, agreement or license, go-live, role, and the agency’s own switch.', input: z.object({}), run: (ctx) => featureList(ctx) });
defineAction({
  name: 'set_feature', title: 'Turn a feature on or off', effect: 'final', permission: ['setup.customize'], description: 'Turns a feature on or off for the whole agency, or only in some programs or sites. Off: nobody starts a new one, and records on file can still be opened. It counts at once for everybody.',
  input: z.object({ feature: z.enum(FEATURES.map((f) => f.key) as [string, ...string[]]).describe('The feature, from list_features'), on: z.boolean().describe('false: off for the whole agency'), programs_off: z.array(z.uuid()).max(200).default([]).describe('Programs where it is off, by ID from list_features'), sites_off: z.array(z.uuid()).max(200).default([]).describe('Sites where it is off, by ID from list_features'), note: z.string().trim().max(300).nullish().describe('Why, for the setup history') }),
  run: async (ctx, i) => {
    const f = featureOf(i.feature)!; if (i.programs_off.length && !f.by.includes('program')) throw fieldError('programs_off', `${f.name} cannot be turned off by program.`); if (i.sites_off.length && !f.by.includes('site')) throw fieldError('sites_off', `${f.name} cannot be turned off by site.`);
    for (const [object, ids] of [['program', i.programs_off], ['site', i.sites_off]] as const) if (ids.length && (await query(`select 1 from o_${object} where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null`, [ctx.agency.id, ids])).length < new Set(ids).size) throw fieldError(`${object}s_off`, `Choose ${object}s of this agency.`);
    const next: FeatureState = { on: i.on, programs_off: [...new Set(i.programs_off)].sort(), sites_off: [...new Set(i.sites_off)].sort() }; const was = featureState(ctx.agency, i.feature); if (sameState(next, { on: was.on, programs_off: [...was.programs_off].sort(), sites_off: [...was.sites_off].sort() })) throw badRequest('Nothing to change.');
    const shipped = next.on && !next.programs_off.length && !next.sites_off.length; await apply(ctx, i.feature, shipped ? null : next as unknown as SetupState, { source: 'change', note: i.note ?? null }); return { ...(await availability(ctx, i.feature)), state: next };
  },
});
