// Whether the assistant works for an agency, for whom, and how much it may use (PLAT-261, 269, 270, 276, 277).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { HttpError } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { featureOf } from '../ai/gate.js';
import { aiText } from '../ai/texts.js';
import { registerDdl } from '../../platform/ddl.js';
import { notifyUsers } from '../scheduling/notify.js';
import { PLANS, PROGRAMS } from '../platform-console/registry.js';
import { aiSwitchesOf, AI_FEATURES, setOwnAiSwitch, type AiFeature } from '../platform-console/switches.js';
import { VERSION_WAITS, versionProblem } from '../ai/evaluation.js';
import { aiVersion } from '../ai/version.js';
import { processorProblem } from '../platform-console/processors.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { isAway } from './away.js';
import { processor, providerReady } from './provider.js';

export interface AssistantSettings { on: boolean; roles_off: string[]; monthly_tokens: number }
export const DEFAULT_ASSISTANT: AssistantSettings = { on: true, roles_off: [], monthly_tokens: 200_000_000 };
/** One person's share of a day, so that a runaway conversation cannot use the agency's month. */
export const DAILY_TOKENS_PER_PERSON = 20_000_000;
export const assistantSettings = (agency: { settings: Record<string, unknown> }): AssistantSettings => ({ ...DEFAULT_ASSISTANT, ...((agency.settings.assistant as Partial<AssistantSettings> | undefined) ?? {}) });
export async function usedTokens(agencyId: string, since: Date, userId?: string): Promise<number> { const [r] = await query<{ n: string }>(`select coalesce(sum(input_tokens + output_tokens), 0)::text as n from assistant_run where agency_id = $1 and started_at >= $2 and ($3::text is null or user_id = $3)`, [agencyId, since, userId ?? null]); return Number(r!.n); }
const monthStart = () => { const d = now(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); };

// ---------- The monthly limit ----------

/** Reading messages for danger never stops at a limit. */
const ALL = (Object.keys(AI_FEATURES) as AiFeature[]).filter((f) => f !== 'danger');
/** As the month's use nears the limit, what nobody asked for stops first and what people ask for last (PLAT-270). “Why?” is written by people and never stops. */
export const STAGES: Array<{ at: number; stops: AiFeature[] }> = [{ at: 0.8, stops: [] }, { at: 0.9, stops: ['drafts'] }, { at: 0.95, stops: ['drafts', 'writing'] }, { at: 1, stops: ALL }];
export const stageOf = (used: number, limit: number) => STAGES.findLast((s) => used >= s.at * limit) ?? null;
registerDdl(`create table if not exists ai_budget_notice (agency_id uuid not null references agency(id) on delete cascade, month date not null, share int not null, told_at timestamptz not null, primary key (agency_id, month, share))`);
/** Tells whoever can raise the limit, once at each stage. */
export async function tellBudget(agency: { id: string; settings: Record<string, unknown> }): Promise<void> {
  const s = assistantSettings(agency); if (!s.on) return; const stage = stageOf(await usedTokens(agency.id, monthStart()), s.monthly_tokens); if (!stage) return; const share = Math.round(stage.at * 100);
  const [fresh] = await query(`insert into ai_budget_notice (agency_id, month, share, told_at) values ($1, $2, $3, $4) on conflict do nothing returning 1`, [agency.id, monthStart().toISOString().slice(0, 10), share, now()]); if (!fresh) return;
  const who = await query<{ user_id: string }>(`select m.user_id from membership m where m.agency_id = $1 and m.status = 'active' and 'setup.agency' = any(held_permissions(m.agency_id, m.user_id))`, [agency.id]); const stopped = stage.stops.filter((f) => !(STAGES[STAGES.indexOf(stage) - 1]?.stops ?? []).includes(f)).map((f) => AI_FEATURES[f][0]);
  await notifyUsers(agency.id, who.map((w) => w.user_id), { kind: 'action', title: share >= 100 ? 'AI features stopped: monthly limit reached' : `${share}% of the monthly AI limit is used`, body: share >= 100 ? 'They start again next month, or when you raise the limit.' : stopped.length ? `Stopped until next month: ${stopped.join(', ')}. Raise the limit to turn this on again.` : 'Prepared drafts stop at 90%, writing with AI at 95%.', link: '/admin/assistant' });
}

/** Why the assistant cannot be used here, or null. Checked before every call to the provider. */
export async function assistantProblem(ctx: Ctx, feature: AiFeature = 'assistant'): Promise<string | null> {
  const s = assistantSettings(ctx.agency);
  if (!providerReady()) return 'The assistant is off.'; if (!s.on) return 'Your agency has turned the assistant off.'; if (feature !== 'danger' && s.roles_off.includes(ctx.role.key)) return 'The assistant is off for your role.';
  // Real member data goes only to a provider with an agreement for it. Every other agency holds fictional records.
  if (!processor().approvedForMemberData && !isFictionalOnly(ctx.agency)) return 'The assistant is off until it is approved for member data. Ask your administrator.';
  const register = await processorProblem(ctx.agency, 'ai', processor().name.toLowerCase()); if (register) return `The assistant is off. ${register}`;
  // Real members meet only a version that was evaluated and approved (PLAT-278).
  if (!isFictionalOnly(ctx.agency)) { const v = await versionProblem(); if (v) return v; }
  const stage = stageOf(await usedTokens(ctx.agency.id, monthStart()), s.monthly_tokens); if (stage?.stops.includes(feature)) return stage.at >= 1 ? 'Your agency has reached its monthly limit for the assistant. An administrator can raise it.' : `${AI_FEATURES[feature][0]} stopped for this month, because ${Math.round(stage.at * 100)}% of the limit is used. An administrator can raise the limit.`;
  if (feature !== 'danger' && await usedTokens(ctx.agency.id, new Date(now().getTime() - 86_400_000), ctx.user.id) >= DAILY_TOKENS_PER_PERSON) return 'You have reached today’s limit for the assistant.';
  return null;
}
/** Off is a choice or a rule (`assistant_off`). Away passes by itself (`ai_away`): what must not be missed is asked again, and a person is told meanwhile. */
export async function assertAssistant(ctx: Ctx, feature: AiFeature = 'assistant'): Promise<void> { const why = await assistantProblem(ctx, feature); if (why) throw why === VERSION_WAITS ? new HttpError(503, 'ai_away', why) : new HttpError(403, 'assistant_off', why); if (isAway()) throw new HttpError(503, 'ai_away', aiText('away')); }

defineAction({
  name: 'get_assistant_settings', title: 'Get assistant settings', effect: 'read', permission: ['setup.agency'], description: 'Whether AI is on, for which roles, each AI feature and the health plans and programs it is off for, the monthly limit and use, and the AI provider.', input: z.object({}),
  run: async (ctx) => {
    const roles = await query<{ key: string; name: string }>(`select key, name from role where agency_id = $1 and retired_at is null order by name`, [ctx.agency.id]); const by = await query(`select u.name, sum(r.input_tokens + r.output_tokens)::float as tokens, count(*)::int as requests from assistant_run r left join "user" u on u.id = r.user_id where r.agency_id = $1 and r.started_at >= $2 group by u.name order by tokens desc limit 50`, [ctx.agency.id, monthStart()]);
    const kinds = await query<{ kind: string | null; tokens: number; requests: number }>(`select kind, sum(input_tokens + output_tokens)::float as tokens, count(*)::int as requests from assistant_run where agency_id = $1 and started_at >= $2 group by kind`, [ctx.agency.id, monthStart()]); const cells = await cellsOf(ctx.agency.id); const off = await aiSwitchesOf(ctx.agency.id);
    const features = Object.entries(AI_FEATURES).map(([key, [name]]) => { const mine = kinds.filter((k) => featureOf(k.kind ?? 'assistant') === key); const here = off.filter((s) => s.feature === null || s.feature === key); const ours = here.find((s) => !s.own && !s.plan_id);
      return { key, name, on: !here.some((s) => s.own && !s.plan_id), off_cells: here.filter((s) => s.own && s.plan_id).map((s) => `${s.plan_id}:${s.program}`), paused: ours?.reason ?? null, paused_cells: here.filter((s) => !s.own && s.plan_id).map((s) => `${s.plan_id}:${s.program}`), tokens: mine.reduce((n, k) => n + k.tokens, 0), requests: mine.reduce((n, k) => n + k.requests, 0) }; });
    return { settings: assistantSettings(ctx.agency), problem: await assistantProblem(ctx), used: await usedTokens(ctx.agency.id, monthStart()), roles, people: by, features, cells, version: aiVersion(), provider: processor(), fictional_only: isFictionalOnly(ctx.agency) };
  },
});
defineAction({
  name: 'save_assistant_settings', title: 'Save assistant settings', effect: 'final', permission: ['setup.agency'], description: 'Turns the assistant on or off for the agency or for roles, and sets the monthly limit. It applies to the next request.',
  input: z.object({ on: z.boolean().describe('Whether staff can use the assistant.'), roles_off: z.array(z.string().max(80)).max(60).describe('Keys of the roles that cannot use it.'), monthly_tokens: z.number().int().min(1_000_000, 'Use at least 1 million.').max(5_000_000_000).describe('Most tokens the agency may use in a calendar month.') }),
  run: async (ctx, i) => {
    const known = new Set((await query<{ key: string }>(`select key from role where agency_id = $1`, [ctx.agency.id])).map((r) => r.key)); if (i.roles_off.some((r) => !known.has(r))) throw fieldError('roles_off', 'Choose roles from the list.'); const before = assistantSettings(ctx.agency);
    await query(`update agency set settings = settings || $2::jsonb, updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify({ assistant: i }), now()]); (await import('../workflow/store.js')).forgetAgency(ctx.agency.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: before.on !== i.on ? `Turned the assistant ${i.on ? 'on' : 'off'}` : 'Changed the assistant’s settings', changes: Object.fromEntries((['on', 'roles_off', 'monthly_tokens'] as const).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(i[k])).map((k) => [k, { from: before[k], to: i[k] }])), ip: ctx.ip });
    return { settings: i };
  },
});

/** The health plans and programs of this agency, as the console set them up. */
const cellsOf = async (agencyId: string) => (await query<{ plan_id: string; program: string }>(`select plan_id, program from pc_cell where agency_id = $1 order by plan_id, program`, [agencyId])).map((c) => ({ value: `${c.plan_id}:${c.program}`, label: `${PLANS.find((p) => p.id === c.plan_id)?.name ?? c.plan_id}, ${PROGRAMS.find((p) => p.key === c.program)?.name ?? c.program}` }));
defineAction({
  name: 'save_ai_feature', title: 'Turn an AI feature on or off', effect: 'final', permission: ['setup.agency'], description: 'Turns one AI feature on or off for the agency, or off for some of its health plans and programs. It applies to the next request.',
  input: z.object({ feature: z.enum(ALL as [AiFeature, ...AiFeature[]]).describe('The AI feature.'), on: z.boolean().describe('Whether staff can use it.'), off_for: z.array(z.string().max(120)).max(100).default([]).describe('Health plans and programs it stays off for, from the list of the settings.') }),
  run: async (ctx, i) => {
    const cells = await cellsOf(ctx.agency.id); const unknown = i.off_for.find((c) => !cells.some((x) => x.value === c)); if (unknown) throw fieldError('off_for', 'Choose health plans and programs from the list.');
    const own = (await aiSwitchesOf(ctx.agency.id)).filter((s) => s.own && s.feature === i.feature); const words = (on: boolean, off: string[]) => (!on ? 'Off' : off.length ? `On, except ${off.map((c) => cells.find((x) => x.value === c)?.label ?? c).join('; ')}` : 'On');
    const from = words(!own.some((s) => !s.plan_id), own.filter((s) => s.plan_id).map((s) => `${s.plan_id}:${s.program}`)); const to = words(i.on, i.off_for); if (from === to) return { ok: true };
    await setOwnAiSwitch(ctx.agency.id, ctx.user.name, i.feature, !i.on, i.off_for.map((c) => { const [plan_id, ...program] = c.split(':'); return { plan_id: plan_id!, program: program.join(':') }; }));
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Changed an AI feature: ${AI_FEATURES[i.feature][0]}`, changes: { [AI_FEATURES[i.feature][0]]: { from, to } }, ip: ctx.ip, userAgent: ctx.userAgent }); return { ok: true };
  },
});
