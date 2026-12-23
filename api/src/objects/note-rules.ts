// What an agency sets per note type (CLIN-013, 017, 021, 062, 066, 154), one record per rule, and the pick lists of the
// clinical sections (CLIN-061, 065). Precedent: the encounter and note type setup of behavioral health records
// (template, codes, required elements, billable and portal defaults per type).
import { badRequest } from '../lib/errors.js';
import { definePicklist as list, defineObject } from '../platform/registry.js';
import { bool, multi, pick, ref, text } from './helpers.js';

const c = (value: string, label: string) => ({ value, label });
list('rule_yes_no', 'Yes or no', [c('yes', 'Yes'), c('no', 'No')], true);
list('rule_plan_check', 'Signing without a care plan', [c('warn', 'Show a warning'), c('block', 'Not allowed'), c('off', 'Allowed')], true);
list('note_required_element', 'Required on a note', [
  c('start_end', 'Start and end time'), c('duration', 'Duration'), c('method', 'Contact method'), c('place', 'Place of service'), c('site', 'Site'), c('participants', 'People present'),
  c('diagnosis', 'Diagnosis code'), c('core_service', 'ECM core service'), c('member_response', 'Member response'), c('plan', 'Plan'), c('funding', 'Funding source'),
], true);
list('note_withhold_reason', 'Reason a note is not shared', ['Could endanger the member or another person', 'The member asked not to share it', 'Holds information about another person', 'Other']);
list('clinical_intervention', 'Interventions used', ['Motivational interviewing', 'Care coordination', 'Skills teaching', 'Health education', 'Problem solving', 'Crisis de-escalation', 'Supportive listening', 'Referral to a service', 'Safety planning', 'Help with forms or applications']);
list('member_response_type', 'Member response', ['Engaged', 'Partly engaged', 'Not engaged', 'Agreed to the next step', 'Declined', 'Became upset']);
list('clinical_symptom', 'Symptoms', ['Low mood', 'Anxiety', 'Sleep problem', 'Appetite change', 'Pain', 'Trouble concentrating', 'Irritability', 'Shortness of breath']);
list('clinical_finding', 'Findings', ['No change', 'Improved', 'Worse', 'New concern']);
list('clinical_history_item', 'History items', ['Hospital stay', 'Emergency visit', 'Housing change', 'Medication change', 'Legal involvement', 'Loss or bereavement']);
list('clinical_reason', 'Reasons for contact', ['Scheduled follow-up', 'Member asked for help', 'Referral follow-up', 'Discharge from hospital', 'Missed appointment', 'Care plan review']);

defineObject({
  key: 'note_type_rule', label: 'Note type rule', plural: 'Note type rules', group: 'setup', icon: 'file-text', hidden: true, writePermission: 'setup.customize',
  description: 'Defaults and required elements of a note type',
  nameTemplate: 'Rule {note_type}',
  fields: [
    pick('note_type', 'Note type', 'note_type'), ref('program_id', 'Program', 'program'), ref('payer_id', 'Payer', 'payer'),
    ref('template_form_id', 'Default template', 'form_definition'), text('service_code', 'Default procedure code', { format: 'hcpcs' }), text('modifiers', 'Default modifiers'),
    pick('billable', 'Billable', 'rule_yes_no'), pick('require_times', 'Start and end time required', 'rule_yes_no'), pick('share_portal', 'Share signed notes on the member website', 'rule_yes_no'),
    pick('plan_check', 'Signing without a care plan', 'rule_plan_check'), multi('required', 'Also required to sign', 'note_required_element'), bool('active', 'Active', { default: true }),
  ],
  sections: [{ key: 'main', label: 'Rule', columns: 2, fields: ['note_type', 'program_id', 'payer_id', 'template_form_id', 'service_code', 'modifiers', 'billable', 'require_times', 'share_portal', 'plan_check', 'required', 'active'] }],
  listColumns: ['note_type', 'program_id', 'payer_id', 'template_form_id', 'billable', 'require_times'],
  hooks: { beforeSave: async (ctx, next) => {
    if (!next.template_form_id) return;
    const [form] = await ctx.query<{ category: string }>(`select category from o_form_definition where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agencyId, next.template_form_id]);
    if (form?.category !== 'note_template') throw badRequest('Choose a note template.');
  } },
});
