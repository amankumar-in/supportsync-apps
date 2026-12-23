// Record types around screening and assessment: the destination contacts of the state's transition tool, the clinician's decision it starts from,
// and the facts that stay true about a member's measures and needs. The rules are in modules/clinical.
import { badRequest } from '../lib/errors.js';
import { definePicklist, defineObject } from '../platform/registry.js';
import { isSystemWrite } from './clinical.js';
import { area, bool, date, num, phone, pick, ref, text, user } from './helpers.js';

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
  key: 'transition_decision', label: 'Transition decision', plural: 'Transition decisions', group: 'clinical', icon: 'swap', hidden: true, phi: true, numberPrefix: 'TD', dateField: 'decided_on',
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
      if (!String(value('source_label') ?? '').trim()) throw badRequest('Schedule source is required: say where this schedule comes from.');
      const [program] = await ctx.query<{ type: string | null }>(`select type from o_program where agency_id = $1 and id = $2`, [ctx.agencyId, value('program_id')]);
      // No annual or other fixed reassessment is required for ECM: it is offered after a change, never scheduled.
      if (program?.type === 'ecm') throw badRequest('Enhanced Care Management has no scheduled reassessment. Leave the months empty; a reassessment is offered after a change in needs or a transition.');
    },
  },
});

defineObject({
  key: 'reassessment_offer', label: 'Reassessment offer', plural: 'Reassessment offers', group: 'clinical', icon: 'reload', hidden: true, phi: true,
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
