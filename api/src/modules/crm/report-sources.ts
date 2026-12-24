// What the report library reads of CRM work besides record types: every call, email and meeting by who did it, and how long each
// opportunity stood in a stage (SCRM-198). Neither view carries a name or a word of a record. Precedent: Salesforce activity and
// stage duration reports.
import { registerDdl } from '../../platform/ddl.js';
import type { FieldDef, ObjectDef } from '../../platform/types.js';

const field = (key: string, label: string, type: FieldDef['type'], more: Partial<FieldDef> = {}): FieldDef => ({ key, label, type, readOnly: true, ...more });

registerDdl(
  `create or replace view o_crm_activity with (security_invoker = true) as select a.id, a.agency_id, a.deleted_at, a.occurred_at as created_at, a.occurred_at as updated_at, a.user_id as created_by, a.user_id as owner_id, '{}'::jsonb as custom,
     a.user_id, a.type as kind, a.object as record_type, agency_day(a.agency_id, a.occurred_at) as done_on, coalesce(o.program_id, l.program_id) as program_id
     from activity a left join o_opportunity o on a.object = 'opportunity' and o.id = a.record_id left join o_lead l on a.object = 'lead' and l.id = a.record_id
    where a.object in ('lead', 'contact', 'organization', 'opportunity') and a.type in ('call', 'email', 'meeting', 'sms', 'visit', 'note', 'letter', 'fax', 'presentation')`,
  // One row for each stage an opportunity has left: the move out of it says when, and the move before it, or its creation, says since when.
  `create or replace view o_stage_time with (security_invoker = true) as select a.id, a.agency_id, a.deleted_at, a.occurred_at as created_at, a.occurred_at as updated_at, o.created_by, o.owner_id, '{}'::jsonb as custom,
     a.record_id as opportunity_id, a.meta->>'from' as stage, o.pipeline, o.program_id, agency_day(a.agency_id, a.occurred_at) as left_on,
     floor(extract(epoch from (a.occurred_at - coalesce(a.before, o.created_at))) / 86400)::numeric as days
     from (select x.*, lag(x.occurred_at) over (partition by x.agency_id, x.record_id order by x.occurred_at, x.created_at) as before from activity x where x.object = 'opportunity' and x.type = 'stage_change' and x.deleted_at is null) a
     join o_opportunity o on o.id = a.record_id and o.deleted_at is null where a.meta->>'from' is not null`,
);

const base = { hidden: true, sections: [], group: 'crm' } as const;
const ACTIVITY = {
  ...base, key: 'crm_activity', label: 'CRM activity', plural: 'CRM activities', nameField: 'kind', listColumns: ['done_on', 'user_id', 'kind', 'record_type'], defaultSort: { field: 'done_on', dir: 'desc' }, dateField: 'done_on',
  fields: [field('done_on', 'Date', 'date'), field('user_id', 'User', 'user'), field('kind', 'Activity type', 'text'), field('record_type', 'On', 'text'), field('program_id', 'Program', 'lookup', { ref: 'program' })],
} as unknown as ObjectDef;
const STAGE = {
  ...base, key: 'stage_time', label: 'Time in stage', plural: 'Times in stages', nameField: 'stage', listColumns: ['opportunity_id', 'stage', 'days', 'left_on'], defaultSort: { field: 'left_on', dir: 'desc' }, dateField: 'left_on',
  fields: [field('opportunity_id', 'Opportunity', 'lookup', { ref: 'opportunity' }), field('stage', 'Stage', 'picklist', { picklist: 'opportunity_stage' }), field('days', 'Days in stage', 'number'), field('left_on', 'Date it moved on', 'date'), field('pipeline', 'Pipeline', 'picklist', { picklist: 'opportunity_pipeline' }), field('program_id', 'Program', 'lookup', { ref: 'program' })],
} as unknown as ObjectDef;

export const CRM_SOURCES: Array<[string, { def: ObjectDef; permission: string }]> = [['crm_activity', { def: ACTIVITY, permission: 'lead.view' }], ['stage_time', { def: STAGE, permission: 'opportunity.view' }]];
