// How the agency answers leads: how fast, whom to tell, and what happens to closed ones. One setting per question, used by the lead record itself.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { audit } from '../../platform/audit.js';
import { defineAction } from '../../platform/actions.js';

export interface ResponseRule { source?: string | null; priority?: string | null; hours: number }
export interface CrmSettings { lead_response_hours: number; response_rules: ResponseRule[]; agreement_reminder_days: number; closed_lead_months: number | null }
export const DEFAULTS: CrmSettings = { lead_response_hours: 24, response_rules: [], agreement_reminder_days: 60, closed_lead_months: null };

export function crmSettings(settings: Record<string, unknown> | null | undefined): CrmSettings {
  const own = (settings?.crm ?? {}) as Partial<CrmSettings>;
  return { ...DEFAULTS, ...own, response_rules: Array.isArray(own.response_rules) ? own.response_rules : [] };
}

/** Hours until someone should have answered: the first rule that fits the lead, else the general time. 0 means no target. */
export function responseHours(s: CrmSettings, lead: { source?: unknown; rating?: unknown }): number {
  const rule = s.response_rules.find((r) => (!r.source || r.source === lead.source) && (!r.priority || r.priority === lead.rating));
  return rule?.hours ?? s.lead_response_hours;
}

const input = z.object({
  lead_response_hours: z.number().min(0).max(720).describe('Hours in which a new lead should get a first response. 0 turns it off.'),
  response_rules: z.array(z.object({ source: z.string().max(60).nullable().optional(), priority: z.string().max(60).nullable().optional(), hours: z.number().min(0).max(720) })).max(20).describe('Other times for a lead source or priority. The first one that fits is used.'),
  agreement_reminder_days: z.number().int().min(1).max(365).describe('Days before a BAA or MOU ends that the renewal task is made.'),
  closed_lead_months: z.number().int().min(1).max(240).nullable().describe('Months after closing that the personal details of a lead that did not become a member are removed. Empty keeps them.'),
});
defineAction({ name: 'get_crm_settings', title: 'Get CRM settings', effect: 'read', permission: ['lead.view'], description: 'Response times for leads, agreement reminders and how long closed leads are kept.', input: z.object({}), run: async (ctx) => crmSettings(ctx.agency.settings) });
defineAction({
  name: 'get_lead_distribution', title: 'Get leads by owner', effect: 'read', permission: ['setup.customize'], description: 'How many leads each person got in the last 30 days, and how many are open now.', input: z.object({}),
  run: async (ctx) => ({ people: await query(`select l.owner_id as user_id, u.name, count(*) filter (where l.created_at >= $2::timestamptz - interval '30 days')::int as given, count(*) filter (where l.status not in ('converted','unqualified','lost'))::int as open
     from o_lead l join "user" u on u.id = l.owner_id where l.agency_id = $1 and l.deleted_at is null group by 1, 2 order by 3 desc, 2`, [ctx.agency.id, now()]) }),
});
defineAction({
  name: 'save_crm_settings', title: 'Save CRM settings', effect: 'change', permission: ['setup.customize'], description: 'Saves response times for leads, agreement reminders and how long closed leads are kept.', input,
  run: async (ctx, next) => {
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{crm}', coalesce(settings->'crm', '{}'::jsonb) || $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify(next)]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'lead', summary: 'Changed the CRM settings', ip: ctx.ip });
    return crmSettings({ crm: next });
  },
});
