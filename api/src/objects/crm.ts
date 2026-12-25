// Relationship management: the organizations and people an agency works with, the people who ask
// for help (leads), partnership and contract opportunities, and outreach campaigns.
import { now } from '../lib/clock.js';
import { badRequest, fieldError } from '../lib/errors.js';
import { checkOpportunity } from '../modules/crm/pipelines.js';
import { myQueuesSql, waitInQueue } from '../modules/crm/queues.js';
import { ownLead } from '../modules/intake/restricted.js';
import { crmSettings, responseHours } from '../modules/crm/settings.js';
import { defineObject } from '../platform/registry.js';
import { resultOf } from '../platform/stages.js';
import type { HookContext } from '../platform/types.js';
import { address, addressKeys, area, bool, date, datetime, email, money, multi, num, pct, phone, pick, ref, tags, text, url, user } from './helpers.js';

const dayOf = async (ctx: HookContext) => { const { todayAt } = await import('../lib/agency-date.js'); return todayAt(ctx.query as Parameters<typeof todayAt>[0], ctx.agencyId); };
/** Who recorded it, and when, goes with every yes or no. */
async function stampConsent(ctx: HookContext, next: Record<string, unknown>, existing: Record<string, unknown> | null): Promise<void> {
  if (!['consent_to_contact', 'sms_ok', 'ok_voicemail', 'ok_mail'].some((k) => next[k] !== undefined && next[k] !== null && next[k] !== (existing?.[k] ?? null))) return;
  next.consent_by = ctx.system ? next.consent_by ?? null : ctx.userId; next.consent_on ??= await dayOf(ctx);
}

defineObject({
  key: 'organization', label: 'Organization', plural: 'Organizations', group: 'crm', icon: 'bank',
  description: 'Partner organizations',
  nameField: 'name',
  fields: [
    text('name', 'Organization name', { required: true, searchable: true }),
    pick('type', 'Type', 'org_type'), /** Inactive: no longer offered in pickers, and its partner users and secure links stop working (modules/partners/access.ts). */ pick('status', 'Status', 'active_status', { default: 'active' }),
    multi('relationships', 'Relationship', 'org_relationship'),
    pick('tier', 'Tier', 'org_tier'),
    ref('parent_id', 'Parent organization', 'organization'),
    phone('phone', 'Main phone'), phone('fax', 'Fax'), email('email', 'General email'), url('website', 'Website'),
    ...address(),
    pick('county', 'County', 'county_ca'),
    text('npi', 'NPI', { format: 'npi' }), text('tax_id', 'Tax ID (EIN)', { format: 'ein', sensitive: true }),
    text('service_area', 'Service area'),
    multi('programs', 'Referral programs', 'lead_interest'),
    bool('baa_on_file', 'BAA on file'), date('baa_expires', 'BAA expiration'),
    bool('mou_on_file', 'MOU on file'), date('mou_expires', 'MOU expiration'),
    date('last_contact_date', 'Last contact', { readOnly: true }), date('next_follow_up', 'Next follow-up'),
    num('visit_every_days', 'Visit every (days)', { min: 1, max: 730 }),
    num('referrals_12m', 'Referrals, last 12 months', { readOnly: true, seenWith: 'referral.view' }), pick('referral_volume', 'Referral volume', 'referral_volume', { readOnly: true }), date('last_referral_on', 'Last referral, month', { readOnly: true }),
    area('notes', 'Notes'), tags('tags', 'Tags'),
    ref('queue_id', 'Queue', 'task_queue'), datetime('queued_at', 'In queue since', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Organization', columns: 2, fields: ['name', 'type', 'status', 'relationships', 'tier', 'parent_id', 'owner_id', 'queue_id'] },
    { key: 'contact', label: 'Contact details', columns: 2, fields: ['phone', 'fax', 'email', 'website', ...addressKeys(), 'county', 'service_area'] },
    { key: 'partner', label: 'Partnership', columns: 2, fields: ['programs', 'baa_on_file', 'baa_expires', 'mou_on_file', 'mou_expires', 'visit_every_days', 'last_contact_date', 'next_follow_up', 'referrals_12m', 'referral_volume'] },
    { key: 'ids', label: 'Identifiers', columns: 2, fields: ['npi', 'tax_id'] },
    { key: 'notes', label: 'Notes', columns: 1, fields: ['notes', 'tags'] },
  ],
  listColumns: ['name', 'type', 'relationships', 'phone', 'last_contact_date', 'next_follow_up', 'referrals_12m', 'referral_volume', 'owner_id'],
  related: [
    { object: 'resource', field: 'organization_id', label: 'Programs' },
    { object: 'contact', field: 'organization_id', label: 'Contacts' }, { object: 'calendar_event', field: 'organization_id', label: 'Meetings' },
    { object: 'opportunity', field: 'organization_id' },
    { object: 'organization', field: 'parent_id', label: 'Branches' },
    { object: 'crm_request', field: 'organization_id', label: 'Requests' }, { object: 'crm_gift', field: 'organization_id', label: 'Gifts' },
    { object: 'task', field: 'organization_id' }, { object: 'referral_out', field: 'organization_id', label: 'Outbound referrals' }, { object: 'member', field: 'pcp_organization_id', label: 'Members (primary care)' },
  ],
  outOfUse: { field: 'status', values: ['inactive'] },
  defaultSort: { field: 'name', dir: 'asc' },
  hooks: { beforeSave: async (_ctx, next, existing) => waitInQueue(next, existing) },
});

defineObject({
  key: 'contact', label: 'Contact', plural: 'Contacts', group: 'crm', icon: 'contacts',
  description: 'People at partner organizations',
  nameTemplate: '{first_name} {last_name}',
  fields: [
    text('first_name', 'First name', { required: true, searchable: true }), text('last_name', 'Last name', { required: true, searchable: true }),
    pick('type', 'Type', 'contact_type', { default: 'professional' }), text('job_title', 'Job title'), pick('role', 'Role', 'contact_role'),
    ref('organization_id', 'Organization', 'organization'), date('organization_since', 'With the organization since'), text('department', 'Department'), text('npi', 'NPI', { format: 'npi' }),
    phone('phone', 'Work phone'), text('extension', 'Extension', { maxLength: 10 }), phone('mobile', 'Mobile'), phone('fax', 'Fax'),
    email('email', 'Email', { searchable: true }),
    pick('preferred_contact', 'Preferred contact method', 'contact_method'), pick('language', 'Language', 'language'),
    bool('consent_to_contact', 'Consent to contact'), bool('sms_ok', 'OK to text'), bool('email_opt_out', 'Do not email'), bool('ok_voicemail', 'OK to leave voicemail'), bool('ok_mail', 'OK to mail'),
    pick('consent_method', 'Consent given', 'consent_method'), date('consent_on', 'Consent date'), user('consent_by', 'Consent recorded by', { readOnly: true }), text('best_time', 'Best time to contact'), area('contact_instructions', 'Contact instructions', { maxLength: 500, placeholder: 'No health details' }), bool('do_not_contact', 'Do not contact'), bool('is_primary', 'Primary contact'),
    date('birthday', 'Birthday', { dates: 'not_future' }), url('linkedin', 'LinkedIn'),
    date('last_contact_date', 'Last contact', { readOnly: true }), date('next_follow_up', 'Next follow-up'),
    area('notes', 'Notes'), tags('tags', 'Tags'),
    pick('status', 'Status', 'active_status', { default: 'active' }),
    ref('queue_id', 'Queue', 'task_queue'), datetime('queued_at', 'In queue since', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Person', columns: 2, fields: ['first_name', 'last_name', 'type', 'job_title', 'role', 'organization_id', 'organization_since', 'department', 'npi', 'is_primary', 'status', 'owner_id', 'queue_id'] },
    { key: 'reach', label: 'Contact details', columns: 2, fields: ['phone', 'extension', 'mobile', 'fax', 'email', 'preferred_contact', 'language', 'best_time', 'contact_instructions'] },
    { key: 'consent', label: 'Consent', columns: 2, fields: ['consent_to_contact', 'sms_ok', 'email_opt_out', 'ok_voicemail', 'ok_mail', 'consent_method', 'consent_on', 'consent_by', 'do_not_contact'] },
    { key: 'follow', label: 'Follow-up', columns: 2, fields: ['last_contact_date', 'next_follow_up', 'birthday', 'linkedin'] },
    { key: 'notes', label: 'Notes', columns: 1, fields: ['notes', 'tags'] },
  ],
  listColumns: ['first_name', 'last_name', 'job_title', 'organization_id', 'phone', 'email', 'next_follow_up', 'owner_id'],
  // The people a partner referred are care records: a partner record carries their number only, never a list (SCRM-075).
  related: [{ object: 'opportunity', field: 'contact_id' }, { object: 'crm_request', field: 'contact_id', label: 'Requests' }, { object: 'task', field: 'contact_id' }, { object: 'calendar_event', field: 'contact_id', label: 'Meetings' }, { object: 'referral_out', field: 'contact_id', label: 'Outbound referrals' }],
  defaultSort: { field: 'last_name', dir: 'asc' },
  hooks: { beforeSave: async (ctx, next, existing) => { waitInQueue(next, existing); await stampConsent(ctx, next, existing); if (next.organization_id && existing && next.organization_id !== existing.organization_id && next.organization_since === undefined) next.organization_since = await dayOf(ctx); } },
});

/** Someone who writes for an organization, and gives nothing that only a member has, is a partner inquiry. */
export const leadType = (lead: Record<string, unknown>): 'member' | 'partner' => {
  const wants = Array.isArray(lead.interests) ? lead.interests as string[] : [];
  return !lead.date_of_birth && !lead.cin && (lead.company || (wants.length === 1 && wants[0] === 'partnership')) ? 'partner' : 'member';
};

defineObject({
  key: 'lead', taggable: true, memberFrom: 'converted_member_id', label: 'Lead', plural: 'Leads', group: 'crm', icon: 'user-add', numberPrefix: 'LD', phi: true,
  description: 'Prospective members and partners',
  nameTemplate: '{first_name} {last_name}', stageField: 'status', processField: 'type',
  fields: [
    text('first_name', 'First name', { required: true, searchable: true }), text('last_name', 'Last name', { searchable: true }),
    pick('type', 'Lead type', 'lead_type'), text('company', 'Organization', { searchable: true, visibleWhen: { field: 'type', in: ['partner'] } }), text('job_title', 'Job title', { visibleWhen: { field: 'type', in: ['partner'] } }),
    ref('queue_id', 'Queue', 'task_queue'), datetime('queued_at', 'In queue since', { readOnly: true }), text('assigned_by', 'Assigned by rule', { readOnly: true }),
    phone('phone', 'Phone', { searchable: true }), email('email', 'Email', { searchable: true }),
    pick('preferred_contact', 'Preferred contact method', 'contact_method'), pick('language', 'Language', 'language'),
    text('best_time', 'Best time to contact'),
    pick('status', 'Status', 'lead_status', { required: true, default: 'new' }),
    pick('source', 'Source', 'lead_source', { required: true }), text('source_detail', 'Source detail', { placeholder: 'No health details' }),
    ref('campaign_id', 'Campaign', 'campaign'), ref('referred_by_org_id', 'Referring organization', 'organization'), ref('referred_by_contact_id', 'Referring contact', 'contact'),
    // What the person asks for. A program with a sensitive tag closes the lead like a referral to it (intake/restricted.ts).
    ref('program_id', 'Program', 'program', { visibleWhen: { field: 'type', in: ['member', null] } }),
    multi('interests', 'Interested in', 'lead_interest', { visibleWhen: { field: 'type', in: ['member', null] } }),
    pick('rating', 'Priority', 'priority', { default: 'normal' }), num('score', 'Score', { readOnly: true, offByDefault: true }),
    date('date_of_birth', 'Date of birth', { dates: 'not_future', visibleWhen: { field: 'type', in: ['member', null] } }), text('cin', 'Medi-Cal ID (CIN)', { format: 'cin', sealed: true, visibleWhen: { field: 'type', in: ['member', null] } }), text('health_plan', 'Health plan', { visibleWhen: { field: 'type', in: ['member', null] } }), text('plan_member_id', 'Health plan member ID', { sealed: true, visibleWhen: { field: 'type', in: ['member', null] } }),
    ...address(), pick('county', 'County', 'county_ca'),
    /* Empty means nobody has asked, which is not the same as no. */
    bool('consent_to_contact', 'Consent to contact'), bool('sms_ok', 'OK to text'), bool('ok_voicemail', 'OK to leave voicemail'), bool('ok_mail', 'OK to mail'),
    pick('consent_method', 'Consent given', 'consent_method'), date('consent_on', 'Consent date'), user('consent_by', 'Consent recorded by', { readOnly: true }),
    bool('do_not_contact', 'Do not contact'), area('contact_instructions', 'Contact instructions', { maxLength: 500, placeholder: 'No health details' }), pick('other_ecm', 'Other ECM provider', 'other_ecm', { visibleWhen: { field: 'type', in: ['member', null] } }),
    area('need', 'Needs'),
    num('contact_attempts', 'Contact attempts', { readOnly: true, default: 0 }), date('last_contact_date', 'Last contact', { readOnly: true }), date('next_follow_up', 'Next follow-up'),
    pick('lost_reason', 'Closed reason', 'lost_reason', { visibleWhen: { field: 'result', in: ['lost'] } }), pick('result', 'Result', 'stage_result', { readOnly: true }),
    ref('converted_member_id', 'Converted member', 'member', { readOnly: true, visibleWhen: { field: 'status', in: ['converted'] } }), ref('converted_referral_id', 'Converted referral', 'referral', { readOnly: true, visibleWhen: { field: 'status', in: ['converted'] } }),
    ref('converted_organization_id', 'Converted organization', 'organization', { readOnly: true, visibleWhen: { field: 'status', in: ['converted'] } }), ref('converted_opportunity_id', 'Converted opportunity', 'opportunity', { readOnly: true, visibleWhen: { field: 'status', in: ['converted'] } }),
    datetime('response_due_at', 'First response due', { readOnly: true }), datetime('first_response_at', 'First response', { readOnly: true }),
    date('converted_on', 'Conversion date', { readOnly: true, visibleWhen: { field: 'status', in: ['converted'] } }), date('closed_on', 'Closed date', { readOnly: true, visibleWhen: { field: 'result', in: ['lost'] } }), date('details_removed_on', 'Personal details removed', { readOnly: true, visibleWhen: { field: 'status', in: [] } }),
    tags('tags', 'Tags'),
  ],
  sections: [
    { key: 'main', label: 'Lead', columns: 2, fields: ['number', 'type', 'first_name', 'last_name', 'company', 'job_title', 'status', 'rating', 'owner_id', 'queue_id', 'assigned_by'] },
    { key: 'reach', label: 'Contact details', columns: 2, fields: ['phone', 'email', 'preferred_contact', 'language', 'best_time', 'contact_instructions'] },
    { key: 'consent', label: 'Consent', columns: 2, fields: ['consent_to_contact', 'sms_ok', 'ok_voicemail', 'ok_mail', 'consent_method', 'consent_on', 'consent_by', 'do_not_contact'] },
    { key: 'need', label: 'What they need', columns: 2, fields: ['program_id', 'interests', 'need', 'date_of_birth', 'cin', 'health_plan', 'plan_member_id', 'other_ecm'] },
    { key: 'source', label: 'Source', columns: 2, fields: ['source', 'source_detail', 'campaign_id', 'referred_by_org_id', 'referred_by_contact_id'] },
    { key: 'address', label: 'Address', columns: 2, fields: [...addressKeys(), 'county'] },
    { key: 'follow', label: 'Follow-up', columns: 2, fields: ['response_due_at', 'first_response_at', 'contact_attempts', 'last_contact_date', 'next_follow_up', 'lost_reason', 'converted_member_id', 'converted_referral_id', 'converted_organization_id', 'converted_opportunity_id', 'converted_on', 'closed_on', 'details_removed_on', 'tags'] },
  ],
  // A lead about a person who asks for care can hold health information: only roles that may open members see it. A lead in a queue is seen by that queue only.
  rowFilter: (ctx, p) => {
    const care = ctx.can('member.view'); const all = ctx.can('setup.customize'); if (care && all) return null;
    const me = p(ctx.user.id); const mine = `t.owner_id = ${me} or t.created_by = ${me}`;
    return [care ? null : `(t.type = 'partner' or ${mine})`, all ? null : `(t.queue_id is null or ${mine} or t.queue_id in ${myQueuesSql(p(ctx.agency.id), me)})`].filter(Boolean).join(' and ');
  },
  exportNeeds: { permission: 'lead.export_health', when: `t.type is distinct from 'partner'`, message: 'Your role can’t export leads with health information. Filter the list to partner leads.' },
  related: [{ object: 'task', field: 'lead_id' }, { object: 'crm_request', field: 'lead_id', label: 'Requests' }, { object: 'calendar_event', field: 'lead_id', label: 'Appointments' }],
  listColumns: ['number', 'first_name', 'last_name', 'status', 'type', 'rating', 'phone', 'owner_id', 'source', 'created_at', 'interests'],
  hooks: {
    // Every new lead gets a time by which someone should answer it. The agency sets how many hours; 0 turns it off.
    beforeSave: async (ctx, next, existing) => {
      if (existing?.status === 'converted' && !ctx.system) throw badRequest('This lead was converted. Change the record it became.');
      const { picklistOptions } = await import('../platform/engine.js'); const status = String(next.status ?? existing?.status ?? 'new');
      next.result = resultOf((await picklistOptions(ctx.agencyId, 'lead_status')).find((o) => o.value === status)); const closes = next.result === 'lost' && status !== existing?.status;
      // A closed lead says why, whichever screen, list or board closed it.
      if (closes && !(next.lost_reason ?? existing?.lost_reason)) throw fieldError('lost_reason', 'Closed reason is required.');
      if (next.status !== undefined && next.status !== existing?.status) next.closed_on = closes ? await dayOf(ctx) : null;
      if (!existing && !next.type) next.type = leadType(next);
      waitInQueue(next, existing);
      // The source and its detail are never blank (SCRM-015): each way a lead arrives names its own, and one typed in says so.
      if (!existing && !next.source_detail) next.source_detail = ctx.system ? 'Added automatically' : 'Entered by hand';
      if (existing && next.source_detail !== undefined && !next.source_detail && !ctx.system) throw fieldError('source_detail', 'Source detail is required.');
      await stampConsent(ctx, next, existing);
      await ownLead(ctx, next, existing);
      if (next.other_ecm === 'reviewed' && existing?.other_ecm !== 'reviewed' && !ctx.system) {
        const [may] = await ctx.query(`select 1 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and held_role_keys(m.agency_id, m.user_id) && array['supervisor', 'agency_admin']`, [ctx.agencyId, ctx.userId]);
        if (!may) throw fieldError('other_ecm', 'A supervisor reviews this.');
      }
      if (next.do_not_contact === true && existing && existing.do_not_contact !== true && next.next_follow_up === undefined) next.next_follow_up = null;
      if (existing || (next.status && next.status !== 'new')) return;
      const [agency] = await ctx.query<{ settings: Record<string, unknown> | null }>(`select settings from agency where id = $1`, [ctx.agencyId]);
      const hours = responseHours(crmSettings(agency?.settings), { source: next.source, rating: next.rating });
      if (hours > 0) next.response_due_at = new Date(now().getTime() + hours * 3_600_000).toISOString();
    },
    beforeDelete: (_ctx, lead) => { if (lead.status === 'converted') throw badRequest('You can’t delete a converted lead. It’s the source of its new record.'); },
  },
});

defineObject({
  key: 'opportunity', label: 'Opportunity', plural: 'Opportunities', group: 'crm', icon: 'fund', numberPrefix: 'OPP',
  description: 'Contracts, partnerships and grants',
  nameField: 'name', stageField: 'stage', processField: 'pipeline', dateField: 'close_date',
  fields: [
    text('name', 'Opportunity name', { required: true, searchable: true }),
    ref('organization_id', 'Organization', 'organization'), ref('contact_id', 'Main contact', 'contact'),
    pick('pipeline', 'Pipeline', 'opportunity_pipeline', { default: 'partnerships' }), pick('type', 'Type', 'opportunity_type'), pick('stage', 'Stage', 'opportunity_stage', { required: true, default: 'identified' }),
    money('amount', 'Annual value', { min: 0 }), pct('probability', 'Probability', { min: 0, max: 100 }), pick('forecast', 'Forecast category', 'forecast_category'),
    num('expected_members', 'Expected members'),
    date('close_date', 'Close date'), date('start_date', 'Start date'),
    ref('program_id', 'Program', 'program'), ref('campaign_id', 'Campaign', 'campaign'),
    text('next_step', 'Next step'), date('next_step_date', 'Next step date'),
    pick('lost_reason', 'Lost reason', 'lost_reason', { visibleWhen: { field: 'result', in: ['lost'] } }), pick('result', 'Result', 'stage_result', { readOnly: true }),
    text('competitors', 'Competitors'),
    area('description', 'Description'), tags('tags', 'Tags'),
    ref('queue_id', 'Queue', 'task_queue'), datetime('queued_at', 'In queue since', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Opportunity', columns: 2, fields: ['number', 'name', 'organization_id', 'contact_id', 'pipeline', 'type', 'stage', 'owner_id', 'queue_id'] },
    { key: 'value', label: 'Value and timing', columns: 2, fields: ['amount', 'probability', 'forecast', 'expected_members', 'close_date', 'start_date', 'program_id', 'campaign_id'] },
    { key: 'next', label: 'Next step', columns: 2, fields: ['next_step', 'next_step_date', 'lost_reason', 'competitors'] },
    { key: 'notes', label: 'Details', columns: 1, fields: ['description', 'tags'] },
  ],
  related: [{ object: 'task', field: 'opportunity_id' }, { object: 'crm_request', field: 'opportunity_id', label: 'Requests' }, { object: 'calendar_event', field: 'opportunity_id', label: 'Meetings' }],
  hooks: { beforeSave: async (ctx, next, existing) => { waitInQueue(next, existing); await checkOpportunity(ctx, next, existing); } },
  listColumns: ['name', 'organization_id', 'type', 'stage', 'amount', 'probability', 'close_date', 'owner_id'],
});

defineObject({
  key: 'campaign', label: 'Outreach campaign', plural: 'Outreach campaigns', group: 'crm', icon: 'notification',
  description: 'Outreach to organizations, contacts and leads',
  nameField: 'name', stageField: 'status', dateField: 'start_date',
  fields: [
    text('name', 'Campaign name', { required: true, searchable: true }),
    pick('type', 'Type', 'campaign_type'), pick('status', 'Status', 'campaign_status', { default: 'planned', required: true }),
    date('start_date', 'Start date'), date('end_date', 'End date'),
    text('location', 'Location'),
    // Nothing works with these: the campaign's people say who it is for and how they responded. Kept for what was entered.
    text('audience', 'Audience', { offByDefault: true }), money('budget', 'Budget', { min: 0, offByDefault: true }), money('actual_cost', 'Actual cost', { min: 0, offByDefault: true }), num('expected_responses', 'Expected responses', { offByDefault: true }),
    ref('program_id', 'Program', 'program'), ref('partner_org_id', 'Partner organization', 'organization'),
    area('description', 'Description'), area('outcome', 'Outcome'),
  ],
  sections: [
    { key: 'main', label: 'Campaign', columns: 2, fields: ['name', 'type', 'status', 'start_date', 'end_date', 'location', 'audience', 'owner_id'] },
    { key: 'plan', label: 'Partnership', columns: 2, fields: ['budget', 'actual_cost', 'expected_responses', 'program_id', 'partner_org_id'] },
    { key: 'notes', label: 'Details', columns: 1, fields: ['description', 'outcome'] },
  ],
  listColumns: ['name', 'type', 'status', 'start_date', 'end_date', 'owner_id'],
  related: [{ object: 'lead', field: 'campaign_id' }, { object: 'opportunity', field: 'campaign_id' }],
});
void user;
