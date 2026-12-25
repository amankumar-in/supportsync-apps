// The people of a campaign, how each of them responded, and what came of it: leads, new partners, opportunities and referrals, against the cost.
// Precedent: Salesforce campaign members and campaign influence. A lead or opportunity that names the campaign was started by it; one of a person in the campaign,
// made after they were added, was influenced by it.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord, listRecords, onRecordEvent, picklistOptions, registerListFilter, visibleIds, visibleNames, type ListOptions, assertFilterValues } from '../../platform/engine.js';
import { bandOf } from './partners.js';

registerDdl(
  `create table if not exists crm_campaign_person (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, campaign_id uuid not null, object text not null, record_id uuid not null, from_lead_id uuid,
     status text not null default 'added', responded_on date, added_by text, added_at timestamptz not null, updated_at timestamptz not null, unique (campaign_id, object, record_id))`,
  `create index if not exists crm_campaign_person_record_idx on crm_campaign_person (agency_id, record_id)`,
);

/** In the lists of contacts and leads, and so in a broadcast: whoever is in the campaign. */
registerListFilter('campaign_member', { objects: ['contact', 'lead'], sql: (ids, agency, object) => `t.id in (select p.record_id from crm_campaign_person p where p.agency_id = ${agency} and p.object = '${object === 'lead' ? 'lead' : 'contact'}' and p.campaign_id = any(${ids}))` });

/** The answers that count as a response. */
export const RESPONSES = ['responded', 'attended'];
const MOST = 5000;
const OBJECTS = ['contact', 'lead'] as const; type PersonObject = (typeof OBJECTS)[number];
const campaignId = z.uuid('Campaign is required.').describe('The campaign');
interface PersonRow { id: string; object: PersonObject; record_id: string; status: string; responded_on: string | null; added_at: Date }
const ROW = `id, object, record_id, status, to_char(responded_on, 'YYYY-MM-DD') as responded_on, added_at`;

/** A number of people on the care side: exact for whoever may open them, a range for everyone else. */
const careCount = (n: number, exact: boolean) => ({ band: bandOf(n), ...(exact ? { count: n } : {}) });

/** The people of a campaign this person may open, by name. */
async function peopleOf(ctx: Ctx, id: string): Promise<Array<PersonRow & { name: string }>> {
  const rows = await query<PersonRow>(`select ${ROW} from crm_campaign_person where agency_id = $1 and campaign_id = $2`, [ctx.agency.id, id]); const names = new Map<string, string>();
  for (const object of OBJECTS) if (ctx.can(`${object}.view`)) for (const [k, v] of await visibleNames(ctx, object, rows.filter((r) => r.object === object).map((r) => r.record_id))) names.set(k, v);
  return rows.filter((r) => names.has(r.record_id)).map((r) => ({ ...r, name: names.get(r.record_id)! })).sort((a, b) => a.name.localeCompare(b.name, 'en-US'));
}

/** Why bulk email skips a contact or lead: the address bounced, was reported as unwanted, or the person unsubscribed (SCRM-154). */
const EXCLUDED: Record<string, string> = { bounce: 'The email bounced: the address does not accept mail.', complaint: 'This person marked an email as unwanted.' };
defineAction({
  name: 'email_exclusion', title: 'Why email is stopped', effect: 'read', permission: [], description: 'Says why a contact or lead gets no bulk email: a bounce, a complaint or an unsubscribe, and when.',
  input: z.object({ object: z.enum(OBJECTS).describe('contact or lead'), id: z.uuid().describe('The contact or lead.') }),
  run: async (ctx, i) => {
    const record = await getRecord(ctx, i.object, i.id);
    if (!record.email) return { reason: null, at: null };
    const [row] = await query<{ source: string; opted_out_at: Date }>(`select source, opted_out_at from msg_optout where agency_id = $1 and channel = 'email' and address = lower($2) limit 1`, [ctx.agency.id, String(record.email)]);
    return row ? { reason: EXCLUDED[row.source] ?? 'This person unsubscribed.', at: row.opted_out_at } : { reason: null, at: null };
  },
});

defineAction({
  name: 'list_campaign_people', title: 'List campaign people', effect: 'read', permission: ['campaign.view'], description: 'The contacts and leads in a campaign with their status, by name, and how many there are in each status.',
  input: z.object({ campaign_id: campaignId, status: z.string().max(60).optional().describe('Only people with this status'), q: z.string().trim().max(100).optional().describe('Part of a name'), page: z.number().int().min(1).default(1).describe('Page, 50 people each') }),
  run: async (ctx, i) => {
    await getRecord(ctx, 'campaign', i.campaign_id); const all = await peopleOf(ctx, i.campaign_id); const counts: Record<string, number> = {}; for (const p of all) counts[p.status] = (counts[p.status] ?? 0) + 1;
    const words = i.q?.toLowerCase(); const found = all.filter((p) => (!i.status || p.status === i.status) && (!words || p.name.toLowerCase().includes(words))); const shown = found.slice((i.page - 1) * 50, i.page * 50);
    const orgs = new Map((await query<{ id: string; name: string | null }>(`select c.id, o.name from o_contact c join o_organization o on o.id = c.organization_id and o.deleted_at is null where c.agency_id = $1 and c.id = any($2::uuid[]) union all select id, company from o_lead where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, shown.map((p) => p.record_id)])).map((r) => [r.id, r.name]));
    return { people: shown.map((p) => ({ ...p, organization: orgs.get(p.record_id) ?? null })), found: found.length, total: all.length, counts };
  },
});

defineAction({
  name: 'add_campaign_people', title: 'Add campaign people', effect: 'change', permission: ['campaign.edit'], description: 'Adds contacts or leads to a campaign, one by one or everyone a filter finds. People marked Do not contact are left out.',
  input: z.object({
    campaign_id: campaignId, object: z.enum(OBJECTS).describe('contact or lead'), ids: z.array(z.uuid()).max(MOST).optional().describe('The people to add'),
    filters: z.array(z.object({ field: z.string(), op: z.string(), value: z.unknown().optional() })).max(20).optional().describe('Instead of ids: filters as in the list'), match: z.enum(['and', 'or']).default('and').describe('and: all filters. or: any filter'),
    status: z.string().max(60).default('added').describe('Their status'),
  }),
  run: async (ctx, i) => {
    const campaign = await getRecord(ctx, 'campaign', i.campaign_id); await checkStatus(ctx, i.status); let ids: string[];
    if (i.ids?.length) { const seen = await visibleIds(ctx, i.object, i.ids); if (seen.size < new Set(i.ids).size) throw badRequest('Some of these records do not exist or are not open to you.'); ids = [...seen]; }
    else {
      if (!i.filters?.length) throw fieldError('filters', 'Add at least one filter.'); await assertFilterValues(ctx, i.object, i.filters);
      const { records, total } = await listRecords(ctx, i.object, { filters: i.filters as ListOptions['filters'], match: i.match, pageSize: MOST }); if (total > MOST) throw fieldError('filters', `These filters find ${total.toLocaleString('en-US')} people. Add at most ${MOST.toLocaleString('en-US')} at a time.`);
      ids = records.map((r) => r.id);
    }
    if (!ids.length) throw fieldError('filters', 'No one matches these filters.');
    const open = await query<{ id: string }>(`select id from o_${i.object} where agency_id = $1 and id = any($2::uuid[]) and do_not_contact is not true`, [ctx.agency.id, ids]); const at = now(); const answered = RESPONSES.includes(i.status) ? agencyToday(ctx) : null;
    const added = await query(`insert into crm_campaign_person (agency_id, campaign_id, object, record_id, status, responded_on, added_by, added_at, updated_at) select $1, $2, $3, x, $5, $6, $7, $8, $8 from unnest($4::uuid[]) x on conflict do nothing returning 1`, [ctx.agency.id, campaign.id, i.object, open.map((r) => r.id), i.status, answered, ctx.user.id, at]);
    if (added.length) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'campaign', recordId: campaign.id, recordLabel: String(campaign.name), summary: `${added.length} ${added.length === 1 ? 'person' : 'people'} added`, ip: ctx.ip });
    return { added: added.length, already: open.length - added.length, do_not_contact: ids.length - open.length };
  },
});

async function checkStatus(ctx: Ctx, status: string): Promise<void> { if (!(await picklistOptions(ctx.agency.id, 'campaign_response')).some((o) => o.value === status)) throw fieldError('status', 'Choose a status from the list.'); }
/** Only people the person may open: the ids of others are refused, not skipped in silence. */
async function chosen(ctx: Ctx, id: string, ids: string[]) { const all = new Set((await peopleOf(ctx, id)).map((p) => p.id)); if (ids.some((x) => !all.has(x))) throw badRequest('Some of these people are no longer in the campaign.'); }
const personIds = z.array(z.uuid()).min(1, 'Choose at least one person.').max(MOST).describe('The people in the campaign, by the ids of the list');

defineAction({
  name: 'set_campaign_status', title: 'Change campaign status of people', effect: 'change', permission: ['campaign.edit'], description: 'Changes the status of people in a campaign, such as Responded or Attended.',
  input: z.object({ campaign_id: campaignId, ids: personIds, status: z.string().max(60).describe('The new status'), responded_on: z.iso.date().nullable().optional().describe('The day they responded. Left out: today') }),
  run: async (ctx, i) => {
    const campaign = await getRecord(ctx, 'campaign', i.campaign_id); await checkStatus(ctx, i.status); await chosen(ctx, campaign.id, i.ids); const today = agencyToday(ctx); if (i.responded_on && i.responded_on > today) throw fieldError('responded_on', 'Choose today or an earlier day.');
    // The first day somebody responded stands when only the kind of response changes.
    const rows = await query(`update crm_campaign_person set status = $4, responded_on = case when $5 then coalesce($6::date, responded_on, $7::date) end, updated_at = $8 where agency_id = $1 and campaign_id = $2 and id = any($3::uuid[]) returning 1`, [ctx.agency.id, campaign.id, i.ids, i.status, RESPONSES.includes(i.status), i.responded_on ?? null, today, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'campaign', recordId: campaign.id, recordLabel: String(campaign.name), summary: `Status of ${rows.length} ${rows.length === 1 ? 'person' : 'people'} changed`, ip: ctx.ip });
    return { changed: rows.length };
  },
});

defineAction({
  name: 'remove_campaign_people', title: 'Remove campaign people', effect: 'change', permission: ['campaign.edit'], description: 'Takes people out of a campaign. Their own records stay.', input: z.object({ campaign_id: campaignId, ids: personIds }),
  run: async (ctx, i) => {
    const campaign = await getRecord(ctx, 'campaign', i.campaign_id); await chosen(ctx, campaign.id, i.ids); const rows = await query(`delete from crm_campaign_person where agency_id = $1 and campaign_id = $2 and id = any($3::uuid[]) returning 1`, [ctx.agency.id, campaign.id, i.ids]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'campaign', recordId: campaign.id, recordLabel: String(campaign.name), summary: `${rows.length} ${rows.length === 1 ? 'person' : 'people'} removed`, ip: ctx.ip }); return { removed: rows.length };
  },
});

defineAction({
  name: 'list_campaigns_of_person', title: 'List campaigns of a person', effect: 'read', permission: ['campaign.view'], description: 'The campaigns a contact or lead is in, newest first, with their status in each.', input: z.object({ object: z.enum(OBJECTS).describe('contact or lead'), id: z.uuid().describe('The contact or lead') }),
  run: async (ctx, i) => {
    await getRecord(ctx, i.object, i.id); const rows = await query<{ campaign_id: string; status: string; responded_on: string | null; added_at: Date }>(`select campaign_id, status, to_char(responded_on, 'YYYY-MM-DD') as responded_on, added_at from crm_campaign_person where agency_id = $1 and object = $2 and record_id = $3 order by added_at desc`, [ctx.agency.id, i.object, i.id]);
    const names = await visibleNames(ctx, 'campaign', rows.map((r) => r.campaign_id)); return { campaigns: rows.filter((r) => names.has(r.campaign_id)).map((r) => ({ ...r, name: names.get(r.campaign_id)! })) };
  },
});

defineAction({
  name: 'get_campaign_results', title: 'Get campaign results', effect: 'read', permission: ['campaign.view'], description: 'Who was reached, responses, leads, new partners, opportunities and referrals of a campaign. Referrals are a range for whoever may not open them.', input: z.object({ campaign_id: campaignId }),
  run: async (ctx, i) => {
    const campaign = await getRecord(ctx, 'campaign', i.campaign_id); const at = [ctx.agency.id, campaign.id]; const people = await peopleOf(ctx, campaign.id); const responses = people.filter((p) => RESPONSES.includes(p.status)).length; const reached = people.filter((p) => p.status !== 'added').length;
    const own = [{ field: 'campaign_id', op: 'eq', value: campaign.id }] as NonNullable<ListOptions['filters']>; const many = async (more: NonNullable<ListOptions['filters']> = []) => (ctx.can('lead.view') ? (await listRecords(ctx, 'lead', { filters: [...own, ...more], pageSize: 1 })).total : null);
    const leads = await many(); const converted = await many([{ field: 'status', op: 'in', value: ['converted'] }]);
    const IN = `(l.campaign_id = $2 or exists (select 1 from crm_campaign_person p where p.agency_id = $1 and p.campaign_id = $2 and ((p.object = 'lead' and p.record_id = l.id) or p.from_lead_id = l.id) and l.converted_on >= agency_day($1, p.added_at)))`;
    const [partners] = await query<{ n: number }>(`select count(distinct l.converted_organization_id)::int as n from o_lead l where l.agency_id = $1 and l.deleted_at is null and l.converted_organization_id is not null and ${IN}`, at);
    const [referrals] = await query<{ n: number }>(
      `select count(*)::int as n from o_referral r where r.agency_id = $1 and r.deleted_at is null and coalesce(r.direction, 'in') <> 'out' and (
         exists (select 1 from crm_campaign_person p where p.agency_id = $1 and p.campaign_id = $2 and p.object = 'contact' and p.record_id = r.source_contact_id and r.received_at >= p.added_at)
         or exists (select 1 from o_lead l where l.agency_id = $1 and l.deleted_at is null and l.converted_referral_id = r.id and ${IN}))`, at);
    let opportunities: { started: number; influenced: number; open: number; won: number; won_amount: number } | null = null;
    if (ctx.can('opportunity.view')) {
      const rows = await query<{ id: string; started: boolean; result: string | null; amount: string | null }>(
        `select o.id, coalesce(o.campaign_id = $2, false) as started, o.result, o.amount from o_opportunity o where o.agency_id = $1 and o.deleted_at is null
            and (o.campaign_id = $2 or exists (select 1 from crm_campaign_person p where p.agency_id = $1 and p.campaign_id = $2 and p.object = 'contact' and p.record_id = o.contact_id and o.created_at >= p.added_at))`, at);
      const seen = await visibleIds(ctx, 'opportunity', rows.map((r) => r.id)); const mine = rows.filter((r) => seen.has(r.id)); const own = mine.filter((r) => r.started); const won = own.filter((r) => r.result === 'won'); // Open and won are of those the campaign started.
      opportunities = { started: own.length, influenced: mine.length - own.length, open: own.filter((r) => r.result === 'open').length, won: won.length, won_amount: won.reduce((s, r) => s + Number(r.amount ?? 0), 0) };
    }
    const cost = campaign.actual_cost === null || campaign.actual_cost === undefined ? null : Number(campaign.actual_cost);
    return {
      people: people.length, reached, responses, response_rate: people.length ? Math.round((responses / people.length) * 100) : null, leads, converted, partners: partners?.n ?? 0, referrals: careCount(referrals?.n ?? 0, ctx.can('referral.view')), opportunities,
      cost, budget: campaign.budget === null || campaign.budget === undefined ? null : Number(campaign.budget), cost_per_response: cost !== null && responses ? Math.round((cost / responses) * 100) / 100 : null, cost_per_lead: cost !== null && leads ? Math.round((cost / leads) * 100) / 100 : null,
    };
  },
});

/** Someone who becomes a contact stays in the campaigns they were in as a lead, once: the lead's place becomes the contact's. */
export async function carryCampaigns(ctx: Ctx, leadId: string, contactId: string): Promise<void> {
  const at = [ctx.agency.id, leadId, contactId, now()];
  await query(`update crm_campaign_person c set from_lead_id = $2, updated_at = $4, status = case when c.status = 'added' then l.status else c.status end, responded_on = coalesce(c.responded_on, l.responded_on) from crm_campaign_person l where c.agency_id = $1 and c.object = 'contact' and c.record_id = $3 and l.agency_id = $1 and l.campaign_id = c.campaign_id and l.object = 'lead' and l.record_id = $2`, at);
  await query(`delete from crm_campaign_person l using crm_campaign_person c where l.agency_id = $1 and l.object = 'lead' and l.record_id = $2 and c.campaign_id = l.campaign_id and c.object = 'contact' and c.record_id = $3`, at.slice(0, 3));
  await query(`update crm_campaign_person set object = 'contact', record_id = $3, from_lead_id = $2, updated_at = $4 where agency_id = $1 and object = 'lead' and record_id = $2`, at);
}

/** A lead that names a campaign answered it, so it is one of its people. */
const FROM_LEADS = `insert into crm_campaign_person (agency_id, campaign_id, object, record_id, status, responded_on, added_by, added_at, updated_at)
  select l.agency_id, l.campaign_id, 'lead', l.id, 'responded', agency_day(l.agency_id, l.created_at), l.created_by, l.created_at, l.created_at from o_lead l join o_campaign c on c.id = l.campaign_id and c.agency_id = l.agency_id
   where l.deleted_at is null and coalesce(l.status, '') <> 'converted'`;
export const addLeadsOfCampaigns = () => query(`${FROM_LEADS} on conflict do nothing`);
export function installCampaigns(): void {
  onRecordEvent(async ({ type, ctx, object, record, changes }) => {
    if (object === 'lead' && record.campaign_id && (type === 'created' || (type === 'updated' && changes.campaign_id))) await query(`${FROM_LEADS} and l.agency_id = $1 and l.id = $2 on conflict do nothing`, [ctx.agency.id, record.id]);
  });
}
