// How the agency answers leads: how fast, whom to tell, and what happens to closed ones. One setting per question, used by the lead record itself.
import { z } from 'zod';
import { query, queryAs } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { audit } from '../../platform/audit.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import type { Ctx } from '../../lib/context.js';

export interface ResponseRule { source?: string | null; priority?: string | null; hours: number }
export interface CrmSettings { lead_response_hours: number; response_rules: ResponseRule[]; agreement_reminder_days: number; closed_lead_months: number | null; /** Messages to this address become leads. */ intake_email: string | null; /** SupportSync's own sales: days before an agency's term ends that its renewal is opened. Null opens it with the agency. */ renewal_days?: number | null; /** A referrer may be sent a link that shows where their referral stands. */ referrer_updates?: boolean }
export const DEFAULTS: CrmSettings = { lead_response_hours: 24, response_rules: [], agreement_reminder_days: 60, closed_lead_months: null, intake_email: null, referrer_updates: false };

export function crmSettings(settings: Record<string, unknown> | null | undefined): CrmSettings {
  const own = (settings?.crm ?? {}) as Partial<CrmSettings>;
  return { ...DEFAULTS, ...own, response_rules: Array.isArray(own.response_rules) ? own.response_rules : [] };
}

/** Hours until someone should have answered: the first rule that fits the lead, else the general time. 0 means no target. */
export function responseHours(s: CrmSettings, lead: { source?: unknown; rating?: unknown }): number {
  const rule = s.response_rules.find((r) => (!r.source || r.source === lead.source) && (!r.priority || r.priority === lead.rating));
  return rule?.hours ?? s.lead_response_hours;
}

/** Only an address that reaches us, and that nothing else uses. */
async function checkIntake(ctx: Ctx, address: string): Promise<void> {
  const inbound = (ctx.agency.settings.messaging as { inboundEmail?: string | null } | undefined)?.inboundEmail?.toLowerCase();
  if (!inbound) throw fieldError('intake_email', 'Set the inbound email under SMS and email providers first.');
  if (inbound === address) throw fieldError('intake_email', 'This address already receives messages for the Inbox. Use another one.');
  if (inbound.split('@')[1] !== address.split('@')[1]) throw fieldError('intake_email', `Use an address that ends in @${inbound.split('@')[1]}.`);
  const taken = await queryAs('public', `select 1 from agency where id <> $1 and (lower(settings->'crm'->>'intake_email') = $2 or lower(settings->'messaging'->>'inboundEmail') = $2)`, [ctx.agency.id, address]);
  if (taken.length || (await queryAs('sign-in', `select 1 from "user" where lower(email) = $1`, [address])).length) throw fieldError('intake_email', 'This address is in use. Use another one.');
}

const input = z.object({
  lead_response_hours: z.number().min(0).max(720).describe('Hours in which a new lead should get a first response. 0 turns it off.'),
  response_rules: z.array(z.object({ source: z.string().max(60).nullable().optional(), priority: z.string().max(60).nullable().optional(), hours: z.number().min(0).max(720) })).max(20).describe('Other times for a lead source or priority. The first one that fits is used.'),
  agreement_reminder_days: z.number().int().min(1).max(365).describe('Days before a BAA or MOU ends that the renewal task is made.'),
  closed_lead_months: z.number().int().min(1).max(240).nullable().describe('Months after closing that the personal details of a lead that did not become a member are removed. Empty keeps them.'),
  renewal_days: z.number().int().min(1).max(365).nullable().optional().describe('SupportSync sales workspace only: days before an agency’s term ends that its renewal opportunity is opened. Empty opens it when the agency is made.'),
  referrer_updates: z.boolean().optional().describe('Let staff send the person who referred a secure link that shows where the referral stands.'),
  intake_email: z.email('Enter a valid email address.').max(120).nullable().optional().describe('Email address whose messages become leads. It is on the same domain as the inbound email of the agency. Empty turns it off.'),
});
defineAction({ name: 'get_crm_settings', title: 'Get CRM settings', effect: 'read', permission: ['lead.view'], description: 'Response times for leads, agreement reminders and how long closed leads are kept.', input: z.object({}), run: async (ctx) => crmSettings(ctx.agency.settings) });
defineAction({
  name: 'get_lead_distribution', title: 'Get leads by owner', effect: 'read', permission: ['setup.customize'], description: 'How many leads each person got in the last 30 days, and how many are open now.', input: z.object({}),
  run: async (ctx) => ({ people: await query(`select l.owner_id as user_id, u.name, count(*) filter (where l.created_at >= $2::timestamptz - interval '30 days')::int as given, count(*) filter (where l.result = 'open')::int as open
     from o_lead l join "user" u on u.id = l.owner_id where l.agency_id = $1 and l.deleted_at is null group by 1, 2 order by 3 desc, 2`, [ctx.agency.id, now()]) }),
});
/** Leads about people that this person's role cannot open: how many there are, and only from 11 up, so that nobody can be told from it. */
defineAction({
  name: 'get_hidden_lead_count', title: 'Get number of hidden leads', effect: 'read', permission: ['lead.view'], description: 'How many open leads about people exist that the role of this person cannot open. Below 11 nothing is said.', input: z.object({}),
  run: async (ctx) => {
    if (ctx.can('member.view')) return { count: null };
    const [row] = await query<{ n: number }>(`select count(*)::int as n from o_lead where agency_id = $1 and deleted_at is null and result = 'open' and type = 'member' and owner_id is distinct from $2 and created_by is distinct from $2`, [ctx.agency.id, ctx.user.id]);
    return { count: row && row.n >= 11 ? row.n : null };
  },
});
defineAction({
  name: 'save_crm_settings', title: 'Save CRM settings', effect: 'change', permission: ['setup.customize'], description: 'Saves response times for leads, agreement reminders and how long closed leads are kept.', input,
  run: async (ctx, { intake_email, ...rest }) => {
    const now_ = crmSettings(ctx.agency.settings); const next = { ...rest, intake_email: intake_email === undefined ? now_.intake_email : intake_email?.toLowerCase() ?? null }; if (next.intake_email && next.intake_email !== now_.intake_email) await checkIntake(ctx, next.intake_email);
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{crm}', coalesce(settings->'crm', '{}'::jsonb) || $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify(next)]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'lead', summary: 'Changed the CRM settings', ip: ctx.ip });
    return crmSettings({ crm: next });
  },
});
