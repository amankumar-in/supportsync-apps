// Record types around screening and assessment: the destination contacts of the state's transition tool, the clinician's decision it starts from,
// and the facts that stay true about a member's measures and needs. The rules are in modules/clinical.
import { isEcmType } from '../modules/casework/program-rules.js';
import { badRequest } from '../lib/errors.js';
import { definePicklist, defineObject } from '../platform/registry.js';
import { isSystemWrite } from './clinical.js';
import { area, bool, date, json, multi, num, phone, pick, ref, text, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });
/** Records only their own workflow writes: the generic record routes refuse them. */
const workflowOnly = (what: string) => ({ beforeSave: (_ctx: unknown, next: Record<string, unknown>) => { if (!isSystemWrite(next)) throw badRequest(what); } });

definePicklist('destination_kind', 'Delivery system', [c('county_mhp', 'County Mental Health Plan'), c('mcp', 'Managed Care Plan')], true);
definePicklist('transition_decision_kind', 'Decision', [c('transition', 'Transition of care'), c('add_services', 'Addition of services')], true);

defineObject({
  key: 'destination_contact', label: 'Destination contact', plural: 'Destination contacts', group: 'setup', icon: 'phone', nameField: 'name', everyoneViews: true,
  description: 'Verified contacts of the plans that receive the Transition of Care Tool',
  fields: [
    text('name', 'Plan name', { required: true, searchable: true }), pick('kind', 'Delivery system', 'destination_kind', { required: true }),
    phone('fax', 'Fax'), phone('phone', 'Phone'), phone('toll_free', 'Toll free'), phone('tty', 'TTY'),
    text('source', 'Verification source', { readOnly: true }), date('verified_on', 'Verified date', { readOnly: true }), user('verified_by', 'Verified by', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Destination contact', columns: 2, fields: ['name', 'kind', 'fax', 'phone', 'toll_free', 'tty', 'source', 'verified_on', 'verified_by'] }],
  listColumns: ['name', 'kind', 'phone', 'fax', 'verified_on', 'verified_by'],
  hooks: {
    // A changed number is a new number: it has to be verified again.
    beforeSave: (_ctx, next, existing) => {
      if (existing && !isSystemWrite(next) && ['name', 'kind', 'fax', 'phone', 'toll_free', 'tty'].some((k) => next[k] !== undefined && String(next[k] ?? '') !== String(existing[k] ?? ''))) { next.verified_on = null; next.verified_by = null; next.source = null; }
    },
  },
});

defineObject({
  key: 'transition_decision', taggable: true, nameField: 'number', label: 'Transition decision', plural: 'Transition decisions', group: 'clinical', icon: 'swap', hidden: true, phi: true, numberPrefix: 'TD', dateField: 'decided_on',
  description: 'A clinician’s decision to transition mental health services or add services, and whether the member is connected',
  fields: [
    ref('member_id', 'Member', 'member', { required: true, readOnly: true }), ref('episode_id', 'Episode', 'episode', { readOnly: true }),
    pick('kind', 'Decision', 'transition_decision_kind', { required: true, readOnly: true }), pick('destination', 'Destination', 'destination_kind', { required: true, readOnly: true }),
    user('clinician_id', 'Clinician', { readOnly: true }), text('clinician_name', 'Clinician name', { readOnly: true }), date('decided_on', 'Decision date', { readOnly: true }),
    ref('response_id', 'Transition of Care Tool', 'form_response', { readOnly: true }),
    date('connected_on', 'Connected date', { readOnly: true }), text('connected_provider', 'New provider', { readOnly: true }), user('connected_by', 'Connection recorded by', { readOnly: true }), area('connected_note', 'Comments', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Decision', columns: 2, fields: ['member_id', 'episode_id', 'kind', 'destination', 'clinician_id', 'clinician_name', 'decided_on', 'response_id', 'connected_on', 'connected_provider', 'connected_by', 'connected_note'] }],
  listColumns: ['number', 'member_id', 'kind', 'destination', 'clinician_name', 'decided_on', 'connected_on'],
  hooks: workflowOnly('A transition decision is recorded from the member’s assessments.'),
});

definePicklist('reassessment_trigger', 'Trigger', [c('needs_change', 'Change in needs'), c('transition', 'Transition')], true);
definePicklist('reassessment_offer_status', 'Status', [c('offered', 'Offered', 'gold'), c('accepted', 'Task created', 'blue'), c('dismissed', 'Dismissed', 'default', true)], true);

defineObject({
  key: 'assessment_template', label: 'Assessment template', plural: 'Assessment templates', group: 'setup', icon: 'form', everyoneViews: true,
  description: 'Which assessment a program uses, and its reassessment schedule where the program has one', nameTemplate: '{form_id} for {program_id}',
  fields: [
    ref('program_id', 'Program', 'program', { required: true }), ref('form_id', 'Assessment form', 'form_definition', { required: true }),
    num('reassess_months', 'Reassessment (months)'), text('source_label', 'Schedule source', { maxLength: 250 }), bool('active', 'Active', { default: true }),
  ],
  sections: [{ key: 'main', label: 'Assessment template', columns: 2, fields: ['program_id', 'form_id', 'reassess_months', 'source_label', 'active'] }],
  listColumns: ['program_id', 'form_id', 'reassess_months', 'source_label', 'active'],
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const value = (k: string) => (next[k] !== undefined ? next[k] : existing?.[k]);
      const months = value('reassess_months');
      if (months === null || months === undefined || months === '') return;
      if (!Number.isInteger(Number(months)) || Number(months) < 1 || Number(months) > 36) throw badRequest('Reassessment (months) is a whole number from 1 to 36.');
      if (!String(value('source_label') ?? '').trim()) throw badRequest('Schedule source is required.');
      const [program] = await ctx.query<{ type: string | null }>(`select type from o_program where agency_id = $1 and id = $2`, [ctx.agencyId, value('program_id')]);
      // No annual or other fixed reassessment is required for ECM: it is offered after a change, never scheduled.
      if (isEcmType(program?.type)) throw badRequest('Enhanced Care Management has no scheduled reassessment. Leave the months empty; a reassessment is offered after a change in needs or a transition.');
    },
  },
});

definePicklist('documentation_what', 'Document', [c('note', 'Note'), c('form', 'Form'), c('care_plan', 'Approved care plan'), c('plan_review', 'Care plan review')], true);
definePicklist('documentation_signer', 'Signature', [c('author', 'Author'), c('cosigner', 'Co-signer'), c('member', 'Member or representative')], true);
/** Which document a plan or a program asks for, when, and signed by whom (CLIN-273). Unconfirmed, it is a line on the setup page and nothing is due by it. */
defineObject({
  key: 'documentation_rule', label: 'Documentation rule', plural: 'Documentation rules', group: 'setup', icon: 'form', writePermission: 'setup.customize',
  description: 'Documents a health plan or program requires for a case, with their dates and signatures', nameField: 'name',
  fields: [
    text('name', 'Rule', { required: true, maxLength: 120, searchable: true }), pick('what', 'Document', 'documentation_what', { required: true }),
    pick('note_type', 'Note type', 'note_type', { visibleWhen: { field: 'what', in: ['note'] }, requiredWhen: [{ field: 'what', in: ['note'] }] }), ref('form_id', 'Form', 'form_definition', { visibleWhen: { field: 'what', in: ['form'] }, requiredWhen: [{ field: 'what', in: ['form'] }] }),
    ref('payer_id', 'Health plan', 'payer'), ref('program_id', 'Program', 'program'),
    num('first_days', 'First due (days after enrollment)', { min: 0, max: 730 }), num('every_days', 'Then every (days)', { min: 1, max: 730 }), multi('signers', 'Signatures', 'documentation_signer'),
    text('source_label', 'Source', { required: true, maxLength: 250, help: 'The contract, manual, or letter, with its page.' }), date('confirmed_on', 'Confirmed on', { readOnly: true }), user('confirmed_by', 'Confirmed by', { readOnly: true }), bool('active', 'Active', { default: true }),
  ],
  sections: [{ key: 'main', label: 'Rule', columns: 2, fields: ['name', 'what', 'note_type', 'form_id', 'payer_id', 'program_id', 'first_days', 'every_days', 'signers', 'source_label', 'confirmed_on', 'confirmed_by', 'active'] }],
  listColumns: ['name', 'what', 'payer_id', 'program_id', 'first_days', 'every_days', 'source_label', 'confirmed_on'],
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      if (isSystemWrite(next)) return; const value = (k: string) => (next[k] !== undefined ? next[k] : existing?.[k]); const none = (v: unknown) => v === null || v === undefined || v === '';
      if (none(value('payer_id')) && none(value('program_id'))) throw badRequest('Choose the health plan, the program, or both.');
      if (none(value('first_days')) && none(value('every_days'))) throw badRequest('Enter when the document is first due, how often it repeats, or both.');
      if (value('what') === 'plan_review' && none(value('every_days'))) throw badRequest('Enter how often the care plan is reviewed.');
      // A changed rule is a new rule: somebody has to read the source again.
      if (existing && ['what', 'note_type', 'form_id', 'payer_id', 'program_id', 'first_days', 'every_days', 'signers', 'source_label'].some((k) => next[k] !== undefined && JSON.stringify(next[k] ?? null) !== JSON.stringify(existing[k] ?? null))) { next.confirmed_on = null; next.confirmed_by = null; }
    },
  },
});

defineObject({
  key: 'reassessment_offer', taggable: true, unsealed: ['source_key'], nameTemplate: 'Reassessment: {trigger}', label: 'Reassessment offer', plural: 'Reassessment offers', group: 'clinical', icon: 'reload', hidden: true, phi: true,
  description: 'A reassessment offered after a change in needs or a transition',
  fields: [
    ref('member_id', 'Member', 'member', { required: true, readOnly: true }), ref('episode_id', 'Episode', 'episode', { readOnly: true }), pick('trigger', 'Trigger', 'reassessment_trigger', { required: true, readOnly: true }),
    area('detail', 'What changed', { readOnly: true }), text('source_key', 'Source', { readOnly: true }), pick('status', 'Status', 'reassessment_offer_status', { default: 'offered', readOnly: true }),
    user('decided_by', 'Decided by', { readOnly: true }), date('decided_on', 'Decision date', { readOnly: true }), area('dismiss_reason', 'Reason', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Offer', columns: 2, fields: ['member_id', 'episode_id', 'trigger', 'detail', 'status', 'decided_by', 'decided_on', 'dismiss_reason'] }],
  listColumns: ['member_id', 'trigger', 'detail', 'status'],
  hooks: workflowOnly('A reassessment offer is answered on the member’s assessments.'),
});

definePicklist('social_need_domain', 'Need domain', [c('food', 'Food'), c('housing', 'Housing'), c('transportation', 'Transportation'), c('utilities', 'Utilities'), c('safety', 'Safety'), c('finance', 'Finance'), c('employment', 'Employment'), c('education', 'Education')], true);
definePicklist('identified_need_status', 'Status', [c('identified', 'Identified', 'gold'), c('accepted', 'Accepted', 'blue'), c('dismissed', 'Dismissed', 'default', true)], true);

defineObject({
  key: 'identified_need', nameTemplate: '{domain}', label: 'Identified need', plural: 'Identified needs', group: 'clinical', icon: 'bulb', hidden: true, phi: true, stageField: 'status', restrictedField: 'sensitive',
  description: 'A social need found by a screen, for a person to accept, change or dismiss',
  fields: [
    ref('member_id', 'Member', 'member', { required: true, readOnly: true }), ref('episode_id', 'Episode', 'episode', { readOnly: true }), pick('domain', 'Need domain', 'social_need_domain', { required: true, readOnly: true }),
    area('detail', 'Details', { readOnly: true }), pick('status', 'Status', 'identified_need_status', { default: 'identified', readOnly: true }), area('dismiss_reason', 'Reason', { readOnly: true }),
    ref('response_id', 'Screen', 'form_response', { readOnly: true }), text('found_by', 'Found by', { readOnly: true }), date('found_on', 'Found date', { readOnly: true }),
    user('decided_by', 'Decided by', { readOnly: true }), date('decided_on', 'Decision date', { readOnly: true }),
    text('code', 'Confirmed ICD-10 code', { readOnly: true }), user('code_confirmed_by', 'Code confirmed by', { readOnly: true }), ref('diagnosis_id', 'Problem list entry', 'diagnosis', { readOnly: true }), bool('sensitive', 'Restricted', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Need', columns: 2, fields: ['member_id', 'episode_id', 'domain', 'detail', 'status', 'dismiss_reason', 'response_id', 'found_by', 'found_on', 'decided_by', 'decided_on', 'code', 'code_confirmed_by', 'diagnosis_id'] }],
  listColumns: ['member_id', 'domain', 'status', 'found_by', 'found_on', 'code'],
  hooks: workflowOnly('A need is accepted, changed or dismissed on the member’s assessments.'),
});

defineObject({
  key: 'risk_level', nameTemplate: 'Risk level {computed_on}', label: 'Risk level', plural: 'Risk levels', group: 'clinical', icon: 'alert', hidden: true, phi: true, dateField: 'computed_on',
  description: 'A calculated risk level with its inputs and formula. It doesn’t change anything automatically.',
  fields: [
    ref('member_id', 'Member', 'member', { required: true, readOnly: true }), text('level', 'Level', { readOnly: true }), num('total', 'Points', { readOnly: true }),
    json('inputs', 'Inputs', { readOnly: true }), text('formula', 'Formula', { readOnly: true }), date('computed_on', 'Date computed', { readOnly: true }), user('computed_by', 'Computed by', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Risk level', columns: 2, fields: ['member_id', 'level', 'total', 'formula', 'computed_on', 'computed_by'] }],
  listColumns: ['member_id', 'level', 'total', 'computed_on'],
  hooks: workflowOnly('Risk levels are calculated automatically.'),
});

definePicklist('measure_channel', 'Reminder method', [c('none', 'Member website only'), c('email', 'Email'), c('sms', 'Text message')], true);

defineObject({
  key: 'measure_assignment', nameTemplate: '{form_id}', label: 'Assigned measure', plural: 'Assigned measures', group: 'clinical', icon: 'form', hidden: true, phi: true, dateField: 'next_on',
  description: 'A measure the member fills in once or on a schedule',
  fields: [
    ref('member_id', 'Member', 'member', { required: true, readOnly: true }), ref('form_id', 'Measure', 'form_definition', { required: true, readOnly: true }),
    num('every_days', 'Every (days)', { readOnly: true }), num('remind_days', 'Remind after (days)', { readOnly: true }), pick('channel', 'Reminder method', 'measure_channel', { default: 'none', readOnly: true }),
    date('next_on', 'Next date', { readOnly: true }), date('sent_on', 'Date sent', { readOnly: true }), date('reminded_on', 'Date reminded', { readOnly: true }),
    ref('response_id', 'Latest form', 'form_response', { readOnly: true }), bool('active', 'Active', { default: true, readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Assigned measure', columns: 2, fields: ['member_id', 'form_id', 'every_days', 'remind_days', 'channel', 'next_on', 'sent_on', 'reminded_on', 'response_id', 'active'] }],
  listColumns: ['member_id', 'form_id', 'every_days', 'next_on', 'active'],
  hooks: workflowOnly('A measure is assigned from the member’s assessments.'),
});
