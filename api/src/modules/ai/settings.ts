// Each kind of draft prepared ahead that an agency uses (Admin › Assistant). “Write with AI” is the feature “writing” of the AI switches.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { assistantProblem } from '../assistant/settings.js';
import { switchedOff } from '../platform-console/switches.js';

export const DRAFT_KINDS = {
  care_plan: 'Care plan updates', visit: 'Visit summaries', reply: 'Replies to messages', renewal: 'Renewal forms', stay: 'Hospital follow-up', denial: 'Denied and rejected claims', closing: 'Closing summaries', report: 'Required reports',
  since: 'Since you were last here', missed: 'Messages after a missed visit',
} as const;
export type DraftKind = keyof typeof DRAFT_KINDS; const KEYS = Object.keys(DRAFT_KINDS) as [DraftKind, ...DraftKind[]];
export interface AiSettings { drafts: Record<DraftKind, boolean> }
export function aiSettings(agency: { settings: Record<string, unknown> }): AiSettings { const s = (agency.settings.ai ?? {}) as Partial<{ drafts: Partial<Record<DraftKind, boolean>> }>; return { drafts: Object.fromEntries(KEYS.map((k) => [k, s.drafts?.[k] !== false])) as Record<DraftKind, boolean> }; }

defineAction({ name: 'get_ai_settings', title: 'Get AI settings', effect: 'read', permission: [], description: 'Whether “Write with AI” and each kind of prepared draft are on.', input: z.object({}), run: async (ctx) => ({ buttons: !(await switchedOff('ai', ctx.agency.id, 'writing')) && !(await assistantProblem(ctx, 'writing')), ...aiSettings(ctx.agency), kinds: KEYS.map((key) => ({ key, label: DRAFT_KINDS[key] })) }) });
defineAction({
  name: 'save_ai_settings', title: 'Save AI settings', effect: 'final', permission: ['setup.agency'], description: 'Turns each kind of prepared draft on or off for the agency.',
  input: z.object({ drafts: z.array(z.enum(KEYS)).describe('Kinds of drafts to prepare.') }),
  run: async (ctx, i) => {
    const before = aiSettings(ctx.agency); const after: AiSettings = { drafts: Object.fromEntries(KEYS.map((k) => [k, i.drafts.includes(k)])) as Record<DraftKind, boolean> };
    await query(`update agency set settings = settings || $2::jsonb, updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify({ ai: after }), now()]); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: 'Changed the AI settings', changes: { ai: { from: before, to: after } }, ip: ctx.ip, userAgent: ctx.userAgent }); return after;
  },
});
