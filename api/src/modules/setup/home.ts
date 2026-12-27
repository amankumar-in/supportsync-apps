// The setup home: the steps from an empty agency to a working one, each finished by the setup that proves it, and the version every open window compares with its own.
// Precedents: Stripe and Shopify (a short setup guide that ticks itself off and links to the page of each step); Google Workspace Admin for the single place.
import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query, queryAs } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { type Ctx, requireMember } from '../../lib/context.js';
import { forbidden, badRequest } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { invalidateAgencySetup } from '../../platform/engine.js';
import { messagingSettings } from '../messaging/settings.js';
import { templateCounts } from '../messaging/template-versions.js';
import { agencyCounts, profileLacks } from './agency-facts.js';
import { ableTo } from '../../platform/by-role.js';
import { ownAssessmentOn, setupOf } from '../planforms/assessment-choice.js';
import { agencyClearance } from '../workforce/clearance.js';

interface Facts { sites: number; programs: number; payers: number; staff: number; invited: number; roles: number; layouts: number; lists: number; fields: number; templates: number; approved: number; rules: number; workflows: number; holidays: number; referrers: number; packages: string[]; security: boolean; clearance: Awaited<ReturnType<typeof agencyClearance>>; /** Whether the agency has our own assessment (release flag). */ ownAssessment: boolean }
interface Step { key: string; group: string; label: string; to: string; permission: string; /** Left out of the list while this is false. */ when?: (f: Facts) => boolean; /** What stands there now, and whether that finishes the step. A step without proof is finished by the person. */ now: (ctx: Ctx, f: Facts) => { done: boolean; words: string; to?: string } }
const lacks = (ctx: Ctx) => profileLacks(ctx.agency);
const some = (n: number, noun: string, zero: string) => ({ done: n > 0, words: n ? count(n, noun) : zero });
export const STEPS: Step[] = [
  { key: 'profile', group: 'Your agency', label: 'Agency profile', to: '/setup/agency', permission: 'setup.agency', now: (ctx) => { const l = lacks(ctx); return { done: !l.length, words: l.length ? `Missing: ${l.join(', ')}` : 'Complete' }; } },
  { key: 'hours', group: 'Your agency', label: 'Office hours and holidays', to: '/setup/agency#hours', permission: 'setup.agency', now: (ctx, f) => { const h = messagingSettings(ctx.agency).officeHours; const l = [!h && 'office hours', !f.holidays && 'holidays'].filter(Boolean); return { done: !l.length, words: l.length ? `Missing: ${l.join(', ')}` : count(f.holidays, 'holiday') }; } },
  { key: 'sites', group: 'Your agency', label: 'Sites', to: '/o/site', permission: 'site.view', now: (_c, f) => some(f.sites, 'site', 'No sites') },
  { key: 'branding', group: 'Your agency', label: 'Logo, color and letterhead', to: '/setup/agency#branding', permission: 'setup.agency', now: (ctx) => { const b = (ctx.agency.branding ?? {}) as { logoUrl?: string; primaryColor?: string }; return { done: Boolean(b.logoUrl), words: b.logoUrl ? 'Logo uploaded' : b.primaryColor ? 'No logo' : 'SupportSync colors, no logo' }; } },
  { key: 'packages', group: 'Your services', label: 'Starter packages', to: '/setup/packages', permission: 'setup.customize', now: (_c, f) => ({ done: f.packages.length > 0, words: f.packages.join(', ') || 'None installed' }) },
  { key: 'programs', group: 'Your services', label: 'Programs', to: '/o/program', permission: 'program.view', now: (_c, f) => some(f.programs, 'active program', 'No active programs') },
  { key: 'payers', group: 'Your services', label: 'Health plans and other payers', to: '/o/payer', permission: 'payer.view', now: (_c, f) => some(f.payers, 'payer', 'No payers') },
  { key: 'assessment', group: 'Your services', label: 'Comprehensive assessment', to: '/setup/screening?tab=which', permission: 'setup.customize', when: (f) => f.ownAssessment, now: (ctx) => { const s = setupOf(ctx.agency.settings); return { done: s.chosen, words: s.chosen ? { own: 'Our assessment', plan: 'The health plan’s form', ask: 'Staff choose each time' }[s.default] : 'Not chosen yet: our assessment opens' }; } },
  { key: 'staff', group: 'Your team', label: 'Staff', to: '/workforce/staff', permission: 'setup.users', now: (_c, f) => ({ done: f.staff + f.invited > 1, words: `${count(f.staff, 'person', 'people')}${f.invited ? `, ${f.invited} invited` : ''}` }) },
  { key: 'clearance', group: 'Your team', label: 'Clearance of staff', to: '/workforce/settings', permission: 'workforce.manage', now: (_c, f) => {
    const { enforced, blocked } = f.clearance; const names = blocked.map((b) => b.name).join(', ');
    if (!enforced) return { done: false, words: blocked.length ? `Not enforced. Not cleared: ${names}` : 'Not enforced' };
    return blocked.length ? { done: false, words: `Not cleared, so they open no member: ${names}`, to: `/workforce/staff/${blocked[0]!.user_id}` } : { done: true, words: 'Enforced, nobody is stopped' };
  } },
  { key: 'referral_backup', group: 'Your team', label: 'Two people for referrals', to: '/workforce/staff', permission: 'setup.users', now: (_c, f) => ({ done: f.referrers > 1, words: f.referrers > 1 ? `${f.referrers} people` : 'A referral has no backup owner' }) },
  { key: 'roles', group: 'Your team', label: 'Roles and permissions', to: '/setup/roles', permission: 'setup.roles', now: (_c, f) => ({ done: f.roles > 0, words: f.roles ? `${count(f.roles, 'role')} changed or added` : 'Shipped roles' }) },
  { key: 'security', group: 'Your team', label: 'Sign-in and sessions', to: '/admin/security', permission: 'setup.users', now: (_c, f) => ({ done: f.security, words: f.security ? 'Set by your agency' : 'Shipped rules' }) },
  { key: 'names', group: 'Your words and forms', label: 'Names for members, cases and staff', to: '/setup/names', permission: 'setup.customize', now: (ctx) => { const own = Object.keys((ctx.agency.settings?.words ?? {}) as object).length > 0; return { done: own, words: own ? 'Your agency’s own words' : 'Shipped words' }; } },
  { key: 'layouts', group: 'Your words and forms', label: 'Fields, picklists and page layouts', to: '/setup/objects', permission: 'setup.customize', now: (_c, f) => { const n = f.layouts + f.lists + f.fields; return { done: n > 0, words: n ? [f.fields && count(f.fields, 'own field'), f.layouts && count(f.layouts, 'changed layout'), f.lists && count(f.lists, 'changed picklist')].filter(Boolean).join(', ') : 'Shipped layouts' }; } },
  { key: 'templates', group: 'Your words and forms', label: 'Message and document templates', to: '/messages/templates', permission: 'message_template.view', now: (_c, f) => ({ done: f.approved > 0, words: f.templates ? `${f.approved} of ${count(f.templates, 'message template')} approved` : 'No message templates' }) },
  { key: 'automation', group: 'Your words and forms', label: 'Workflows and automation rules', to: '/setup/automation', permission: 'automation.build', now: (_c, f) => ({ done: f.workflows > 0, words: `${count(f.workflows, 'published workflow')}, ${count(f.rules, 'rule')} on` }) },
  { key: 'defaults', group: 'Your words and forms', label: 'Agency defaults', to: '/setup/defaults', permission: 'setup.agency', now: (ctx) => { const own = ['formats', 'numbering'].some((k) => (ctx.agency.settings as Record<string, unknown> | null)?.[k]); return { done: own, words: own ? 'Changed by your agency' : 'Shipped defaults' }; } },
];

async function factsOf(ctx: Ctx): Promise<Facts> {
  const n = (sql: string) => `(select count(*)::int ${sql})`; const live = (t: string, more = '') => n(`from o_${t} where agency_id = $1 and deleted_at is null ${more}`);
  const [r] = await query<Pick<Facts, 'roles' | 'layouts' | 'lists' | 'fields' | 'rules' | 'workflows' | 'holidays'>>(`select
    (select count(distinct item)::int from setup_change where agency_id = $1 and kind = 'role' and user_id is not null) as roles, ${n('from object_override where agency_id = $1')} as layouts, ${n('from picklist_override where agency_id = $1')} as lists, ${n('from custom_field where agency_id = $1 and deleted_at is null')} as fields,
    ${n('from auto_rule where agency_id = $1 and deleted_at is null and enabled')} as rules, ${n(`from wf_definition where agency_id = $1 and status = 'active' and published_version is not null`)} as workflows, ${live('agency_holiday')} as holidays`, [ctx.agency.id]);
  const packages = (await queryAs<{ name: string }>('controls', `select distinct p.name from pc_pack_install i join pc_pack p on p.id = i.pack_id where i.agency_id = $1 and i.status = 'applied' order by 1`, [ctx.agency.id])).map((x) => x.name);
  return { ...r!, ...(await agencyCounts(ctx.agency.id, ['sites', 'programs', 'payers', 'staff', 'invited'])), ...(await templateCounts(ctx)), packages, referrers: (await ableTo(ctx.agency.id, 'referral.edit')).length, security: Boolean((ctx.agency.settings as Record<string, unknown> | null)?.security), clearance: await agencyClearance(ctx.agency.id), ownAssessment: await ownAssessmentOn(ctx.agency.id) };
}
const marks = (ctx: Ctx) => ((ctx.agency.settings as { setup_steps?: Record<string, { by: string; at: string }> } | null)?.setup_steps ?? {});
export async function setupSteps(ctx: Ctx) {
  const f = await factsOf(ctx); const mine = marks(ctx);
  const steps = STEPS.filter((s) => ctx.can(s.permission) && (s.when?.(f) ?? true)).map((s) => { const at = s.now(ctx, f); const mark = at.done ? null : mine[s.key] ?? null; return { key: s.key, group: s.group, label: s.label, to: at.to ?? s.to, done: at.done || Boolean(mark), words: at.words, kept_by: mark?.by ?? null, kept_at: mark?.at ?? null, can_mark: !at.done }; });
  return { steps, done: steps.filter((s) => s.done).length, total: steps.length, next: steps.find((s) => !s.done)?.key ?? null };
}
const admins = (ctx: Ctx) => { if (!['setup.agency', 'setup.customize', 'setup.users', 'setup.roles'].some((p) => ctx.can(p))) throw forbidden('Only administrators can open Admin.'); };
defineAction({ name: 'show_setup_steps', title: 'View the setup steps', effect: 'read', permission: [], description: 'The steps to set up an agency: profile, hours, sites, branding, starter packages, programs, payers, staff, roles, sign-in, names, layouts, templates, automation and defaults, with what stands there now and what is still open.', input: z.object({}), run: async (ctx) => { admins(ctx); return setupSteps(ctx); } });
defineAction({
  name: 'mark_setup_step', title: 'Mark a setup step as done', effect: 'change', permission: [], description: 'Marks an open setup step as done although nothing was changed there, because the agency keeps what SupportSync shipped, or opens it again. It changes no setup.',
  input: z.object({ step: z.enum(STEPS.map((s) => s.key) as [string, ...string[]]).describe('The step, from show_setup_steps'), done: z.boolean().describe('false: open it again') }),
  run: async (ctx, i) => {
    admins(ctx); const s = STEPS.find((x) => x.key === i.step)!; if (!ctx.can(s.permission)) throw forbidden();
    if (i.done && i.step === 'profile' && lacks(ctx).length) throw badRequest(`Agency profile still misses: ${lacks(ctx).join(', ')}.`);
    const next = { ...marks(ctx) }; if (i.done) next[i.step] = { by: ctx.user.name, at: now().toISOString() }; else delete next[i.step];
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{setup_steps}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]); ctx.agency.settings = { ...ctx.agency.settings, setup_steps: next }; invalidateAgencySetup(ctx.agency.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `${i.done ? 'Marked as done' : 'Opened again'}: setup step ${s.label}`, ip: ctx.ip }); return setupSteps(ctx);
  },
});

/** A short mark of everything that decides what a person sees: the agency, their role and the last change of setup. Every open window asks for it and loads its setup again when it differs. */
export async function setupMark(ctx: Ctx): Promise<string> {
  const [r] = await query<{ v: string }>(`select concat_ws('|', (select updated_at from agency where id = $1), (select max(at) from setup_change where agency_id = $1), (select max(updated_at) from role where agency_id = $1), (select max(updated_at) from custom_field where agency_id = $1), (select max(updated_at) from object_override where agency_id = $1), (select max(updated_at) from picklist_override where agency_id = $1)) as v`, [ctx.agency.id]);
  return createHash('sha256').update(`${r!.v}|${ctx.role.id}|${ctx.permissions.size}`).digest('hex').slice(0, 16);
}
export async function setupHomeRoutes(app: FastifyInstance) {
  app.get('/api/setup-mark', async (request) => { const ctx = await requireMember(request); return { mark: await setupMark(ctx) }; });
}
