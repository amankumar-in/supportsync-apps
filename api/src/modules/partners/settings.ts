// How the agency works with the organizations it refers to: how long a secure link stays open, when a listing must be checked again, which outside referral networks it uses, and the one
// question of law nobody here may answer: whether an organization without a signed agreement may see member information through a secure link on the member's consent alone (EXCH-199).
import { assertOurs } from '../../platform/ours.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { recordSetupChange, registerSetupItem, type SetupState } from '../../platform/setup-history.js';

export const NETWORK_STATES = ['not_offered', 'planned', 'pending', 'verified'] as const;
export interface ReferralSettings {
  link_days: number; /** Null: nobody set it, and nothing is marked. There is no research default (EXCH-187). */ verify_days: number | null; agreement_days: number;
  without_agreement: { answer: 'not_confirmed' | 'allowed' | 'not_allowed'; source: string | null; by: string | null; on: string | null };
  networks: Record<string, (typeof NETWORK_STATES)[number]>;
  /** Programs that partner users may refer to on the partner page. None: the page takes no referrals (EXCH-200). */ programs: string[];
}
export const DEFAULTS: ReferralSettings = { link_days: 14, verify_days: null, agreement_days: 60, without_agreement: { answer: 'not_confirmed', source: null, by: null, on: null }, networks: {}, programs: [] };
export function referralSettings(settings: Record<string, unknown> | null | undefined): ReferralSettings {
  const own = (settings?.referrals ?? {}) as Partial<ReferralSettings>; const crm = (settings?.crm ?? {}) as { agreement_reminder_days?: number };
  return { ...DEFAULTS, ...own, without_agreement: { ...DEFAULTS.without_agreement, ...(own.without_agreement ?? {}) }, networks: own.networks ?? {}, programs: own.programs ?? [], agreement_days: Number(crm.agreement_reminder_days ?? DEFAULTS.agreement_days) };
}

async function put(ctx: Ctx, next: Omit<ReferralSettings, 'agreement_days'>): Promise<void> {
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{referrals}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]);
}
const stateOf = async (ctx: Ctx): Promise<SetupState> => { const [a] = await query<{ s: Record<string, unknown> | null }>(`select settings->'referrals' as s from agency where id = $1`, [ctx.agency.id]); return a?.s ?? null; };
registerSetupItem({ kind: 'referral_settings', label: 'Referral settings', permission: 'partners.manage', read: (ctx) => stateOf(ctx), apply: async (ctx, item, state, how) => { const before = await stateOf(ctx); const { agreement_days: _, ...d } = DEFAULTS; await put(ctx, { ...d, ...(state ?? {}) } as ReferralSettings); await recordSetupChange(ctx, { kind: 'referral_settings', item, label: 'Referral settings', before, after: state, ...how }); } });

defineAction({ name: 'get_referral_settings', title: 'Get referral settings', effect: 'read', permission: [], description: 'How long secure referral links stay open, when directory listings must be verified again, the state of outside referral networks, and whether counsel confirmed links without an agreement.', input: z.object({}), run: async (ctx) => referralSettings((await query<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [ctx.agency.id]))[0]?.settings) });
defineAction({
  name: 'save_referral_settings', title: 'Change referral settings', effect: 'change', permission: ['partners.manage'], description: 'Changes secure referral links, the listing check and the outside referral networks. The legal answer needs its source.',
  input: z.object({
    link_days: z.number().int().min(1).max(90).describe('Days a secure referral link stays open.'), verify_days: z.number().int().min(1).max(1095).nullable().describe('Days after which a directory listing must be verified again. Empty turns it off.'),
    without_agreement: z.object({ answer: z.enum(['not_confirmed', 'allowed', 'not_allowed']), source: z.string().trim().max(300).nullish() }).describe('Whether an organization without a signed agreement may open a referral through a secure link on the member’s consent alone, as answered by the agency’s counsel.'),
    networks: z.record(z.string().max(60), z.enum(NETWORK_STATES)).describe('Integration state of each outside referral network.'),
    programs: z.array(z.uuid()).max(50).optional().describe('Programs that partner organizations may refer to on the partner page. Left out: unchanged.'),
  }),
  run: async (ctx, i) => {
    if (i.without_agreement.answer !== 'not_confirmed' && !i.without_agreement.source) throw fieldError('source', 'Name of who answered and where it’s documented are required.');
    await assertOurs(ctx.agency.id, 'programs', 'program', i.programs);
    const before = await stateOf(ctx); const was = referralSettings({ referrals: before }).without_agreement; const same = was.answer === i.without_agreement.answer && was.source === (i.without_agreement.source ?? null);
    const next = { link_days: i.link_days, verify_days: i.verify_days, networks: i.networks, programs: i.programs ?? referralSettings({ referrals: before }).programs, without_agreement: i.without_agreement.answer === 'not_confirmed' ? DEFAULTS.without_agreement : same ? was : { answer: i.without_agreement.answer, source: i.without_agreement.source!, by: ctx.user.name, on: agencyToday(ctx) } };
    await put(ctx, next); await recordSetupChange(ctx, { kind: 'referral_settings', item: 'referrals', label: 'Referral settings', before, after: next }); return next;
  },
});
