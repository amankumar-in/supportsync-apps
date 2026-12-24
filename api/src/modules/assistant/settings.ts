// Whether the assistant works for an agency, for whom, and how much it may use (PLAT-261, 269, 270, 276, 277).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { HttpError } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { featureOf } from '../ai/gate.js';
import { AI_FEATURES } from '../platform-console/switches.js';
import { processorProblem } from '../platform-console/processors.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { processor, providerReady } from './provider.js';

export interface AssistantSettings { on: boolean; roles_off: string[]; monthly_tokens: number }
export const DEFAULT_ASSISTANT: AssistantSettings = { on: true, roles_off: [], monthly_tokens: 200_000_000 };
/** One person's share of a day, so that a runaway conversation cannot use the agency's month. */
export const DAILY_TOKENS_PER_PERSON = 20_000_000;
export const assistantSettings = (agency: { settings: Record<string, unknown> }): AssistantSettings => ({ ...DEFAULT_ASSISTANT, ...((agency.settings.assistant as Partial<AssistantSettings> | undefined) ?? {}) });
export async function usedTokens(agencyId: string, since: Date, userId?: string): Promise<number> { const [r] = await query<{ n: string }>(`select coalesce(sum(input_tokens + output_tokens), 0)::text as n from assistant_run where agency_id = $1 and started_at >= $2 and ($3::text is null or user_id = $3)`, [agencyId, since, userId ?? null]); return Number(r!.n); }
const monthStart = () => { const d = now(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); };

/** Why the assistant cannot be used here, or null. Checked before every call to the provider. */
export async function assistantProblem(ctx: Ctx): Promise<string | null> {
  const s = assistantSettings(ctx.agency);
  if (!providerReady()) return 'The assistant is off.'; if (!s.on) return 'Your agency has turned the assistant off.'; if (s.roles_off.includes(ctx.role.key)) return 'The assistant is off for your role.';
  // Real member data goes only to a provider with an agreement for it. Every other agency holds fictional records.
  if (!processor().approvedForMemberData && !isFictionalOnly(ctx.agency)) return 'The assistant is off until it is approved for member data. Ask your administrator.';
  const register = await processorProblem(ctx.agency, 'ai', processor().name.toLowerCase()); if (register) return `The assistant is off. ${register}`;
  if (await usedTokens(ctx.agency.id, monthStart()) >= s.monthly_tokens) return 'Your agency has reached its monthly limit for the assistant. An administrator can raise it.';
  if (await usedTokens(ctx.agency.id, new Date(now().getTime() - 86_400_000), ctx.user.id) >= DAILY_TOKENS_PER_PERSON) return 'You have reached today’s limit for the assistant.';
  return null;
}
export async function assertAssistant(ctx: Ctx): Promise<void> { const why = await assistantProblem(ctx); if (why) throw new HttpError(403, 'assistant_off', why); }

defineAction({
  name: 'get_assistant_settings', title: 'Get assistant settings', effect: 'read', permission: ['setup.agency'], description: 'Whether the assistant is on, for which roles, its monthly limit and use, and the AI provider.', input: z.object({}),
  run: async (ctx) => {
    const roles = await query<{ key: string; name: string }>(`select key, name from role where agency_id = $1 and retired_at is null order by name`, [ctx.agency.id]); const by = await query(`select u.name, sum(r.input_tokens + r.output_tokens)::float as tokens, count(*)::int as requests from assistant_run r left join "user" u on u.id = r.user_id where r.agency_id = $1 and r.started_at >= $2 group by u.name order by tokens desc limit 50`, [ctx.agency.id, monthStart()]);
    const kinds = await query<{ kind: string | null; tokens: number; requests: number }>(`select kind, sum(input_tokens + output_tokens)::float as tokens, count(*)::int as requests from assistant_run where agency_id = $1 and started_at >= $2 group by kind`, [ctx.agency.id, monthStart()]); const features = Object.entries(AI_FEATURES).map(([key, [name]]) => { const mine = kinds.filter((k) => featureOf(k.kind ?? 'assistant') === key); return { name, tokens: mine.reduce((n, k) => n + k.tokens, 0), requests: mine.reduce((n, k) => n + k.requests, 0) }; }).filter((f) => f.requests > 0).sort((a, b) => b.tokens - a.tokens);
    return { settings: assistantSettings(ctx.agency), problem: await assistantProblem(ctx), used: await usedTokens(ctx.agency.id, monthStart()), roles, people: by, features, provider: processor(), fictional_only: isFictionalOnly(ctx.agency) };
  },
});
defineAction({
  name: 'save_assistant_settings', title: 'Save assistant settings', effect: 'final', permission: ['setup.agency'], description: 'Turns the assistant on or off for the agency or for roles, and sets the monthly limit. It applies to the next request.',
  input: z.object({ on: z.boolean().describe('Whether staff can use the assistant.'), roles_off: z.array(z.string().max(80)).max(60).describe('Keys of the roles that cannot use it.'), monthly_tokens: z.number().int().min(1_000_000, 'Use at least 1 million.').max(5_000_000_000).describe('Most tokens the agency may use in a calendar month.') }),
  run: async (ctx, i) => {
    const known = new Set((await query<{ key: string }>(`select key from role where agency_id = $1`, [ctx.agency.id])).map((r) => r.key)); if (i.roles_off.some((r) => !known.has(r))) throw fieldError('roles_off', 'Choose roles from the list.'); const before = assistantSettings(ctx.agency);
    await query(`update agency set settings = settings || $2::jsonb, updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify({ assistant: i }), now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: before.on !== i.on ? `Turned the assistant ${i.on ? 'on' : 'off'}` : 'Changed the assistant’s settings', changes: Object.fromEntries((['on', 'roles_off', 'monthly_tokens'] as const).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(i[k])).map((k) => [k, { from: before[k], to: i[k] }])), ip: ctx.ip });
    return { settings: i };
  },
});
