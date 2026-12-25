// What differs by program and health plan, kept as records: the plan's rules with their source.
import { todayAt } from '../lib/agency-date.js';
import { badRequest } from '../lib/errors.js';
import { ruleEntry, ruleProblem } from '../modules/programs/rule-catalog.js';
import { defineObject } from '../platform/registry.js';
import { area, bool, date, datetime, email, json, money, multi, num, phone, pick, ref, text, user } from './helpers.js';

defineObject({
  key: 'program_rule', label: 'Program rule', plural: 'Program rules', group: 'setup', icon: 'safety-certificate', hidden: true,
  description: 'Rules of a program and health plan',
  nameTemplate: '{rule_key}',
  fields: [
    ref('program_id', 'Program', 'program', { required: true }), ref('payer_id', 'Health plan', 'payer', { help: 'Leave empty for every plan.' }), pick('rule_key', 'Rule', 'program_rule_key', { required: true }), text('value', 'Value', { maxLength: 60 }),
    pick('status', 'Status', 'rule_status', { default: 'not_confirmed' }), text('source_document', 'Source document', { maxLength: 200 }), text('source_edition', 'Edition', { maxLength: 80 }), text('source_page', 'Page or section', { maxLength: 80 }),
    date('effective_from', 'Effective from'), date('effective_to', 'Effective to'), user('confirmed_by', 'Confirmed by', { readOnly: true }), date('confirmed_on', 'Confirmed on', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Rule', columns: 2, fields: ['program_id', 'payer_id', 'rule_key', 'value', 'status', 'effective_from', 'effective_to'] }, { key: 'source', label: 'Source', columns: 2, fields: ['source_document', 'source_edition', 'source_page', 'confirmed_by', 'confirmed_on', 'notes'] }],
  listColumns: ['rule_key', 'program_id', 'payer_id', 'value', 'status', 'source_document', 'effective_from'],
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const now = { ...(existing ?? {}), ...next } as Record<string, unknown>; const entry = ruleEntry(String(now.rule_key ?? '')); if (!entry) throw badRequest('Rule is required.');
      const [program] = await ctx.query<{ type: string }>(`select type from o_program where id = $1 and agency_id = $2`, [now.program_id, ctx.agencyId]);
      if (program && !entry.programs.includes(program.type)) throw badRequest(`“${entry.label}” does not belong to this program.`);
      const value = String(now.value ?? '').trim(); next.value = value || null;
      const problem = value ? ruleProblem(entry, value) : null; if (problem) throw badRequest(`${entry.label}: ${problem}`);
      if (now.status === 'confirmed') {
        if (!value) throw badRequest('Value is required.');
        if (!String(now.source_document ?? '').trim()) throw badRequest('Source document is required for a confirmed rule.');
        // A changed value or source is a new confirmation, by the person who made the change.
        if (existing?.status !== 'confirmed' || ['value', 'source_document', 'source_edition', 'source_page'].some((k) => next[k] !== undefined && (next[k] ?? null) !== (existing[k] ?? null))) { next.confirmed_by = ctx.userId; next.confirmed_on = await todayAt(ctx.query, ctx.agencyId); }
      } else { next.confirmed_by = null; next.confirmed_on = null; }
      if (now.effective_from && now.effective_to && String(now.effective_to).slice(0, 10) < String(now.effective_from).slice(0, 10)) throw badRequest('Effective to can’t be before Effective from.');
      const clash = await ctx.query(
        `select 1 from o_program_rule where agency_id = $1 and program_id = $2 and rule_key = $3 and payer_id is not distinct from $4::uuid and deleted_at is null and ($5::uuid is null or id <> $5)
           and coalesce(effective_from, '-infinity'::date) <= coalesce($7::date, 'infinity'::date) and coalesce(effective_to, 'infinity'::date) >= coalesce($6::date, '-infinity'::date) limit 1`,
        [ctx.agencyId, now.program_id, now.rule_key, now.payer_id ?? null, existing?.id ?? null, now.effective_from ?? null, now.effective_to ?? null]);
      if (clash.length) throw badRequest('This rule already has a value for these dates. End the earlier one first.');
    },
  },
});

defineObject({
  key: 'program_service', label: 'Contracted service', plural: 'Contracted services', group: 'setup', icon: 'file-protect', hidden: true,
  description: 'Services by health plan, county and contract',
  nameTemplate: '{service}',
  fields: [
    pick('service', 'Service', 'plan_service', { required: true }), ref('payer_id', 'Health plan or payer', 'payer', { required: true }), multi('counties', 'Counties', 'county_ca', { help: 'Leave empty when the contract names no county.' }), ref('site_id', 'Site', 'site'), pick('product', 'Product line', 'payer_type'),
    pick('mode', 'Service delivery method', 'service_mode', { required: true, default: 'referral_only' }), ref('contract_id', 'Contract', 'payer_contract'), text('contract_evidence', 'Contract evidence', { maxLength: 200, help: 'Document, section or amendment that names this service.' }), text('approval_reference', 'Plan approval reference', { maxLength: 120 }), text('subcontractor', 'Subcontractor', { maxLength: 160 }),
    date('effective_from', 'Effective from'), date('effective_to', 'Effective to'),
    pick('election', 'Plan offers this service', 'yes_no_unknown', { default: 'unknown', help: 'Whether the plan elected the benefit at all. It is not the agency’s contract.' }), pick('offer', 'In the plan’s list', 'plan_offer'), text('offer_text', 'As printed', { maxLength: 120 }), text('offer_source', 'List', { maxLength: 240 }), date('offer_date', 'Date of the list'), area('notes', 'Notes'),
    // What the plan's own guide says about limits and attachments. Shown to staff as not confirmed, never enforced (PROG-140).
    area('guide_limits', 'Limits in the plan’s guide'), area('guide_attachments', 'Attachments in the plan’s guide'), text('guide_source', 'Guide', { maxLength: 240 }), date('guide_date', 'Date of the guide'), ref('guide_document_id', 'Stored guide', 'document'),
  ],
  sections: [
    { key: 'main', label: 'Service', columns: 2, fields: ['service', 'payer_id', 'counties', 'site_id', 'product', 'mode', 'subcontractor'] },
    { key: 'contract', label: 'Contract', columns: 2, fields: ['contract_id', 'contract_evidence', 'approval_reference', 'effective_from', 'effective_to'] },
    { key: 'offer', label: 'Plan’s published list', columns: 2, fields: ['election', 'offer', 'offer_text', 'offer_source', 'offer_date', 'notes'] },
    { key: 'guide', label: 'Plan’s guide', columns: 2, fields: ['guide_limits', 'guide_attachments', 'guide_source', 'guide_date', 'guide_document_id'] },
  ],
  listColumns: ['service', 'payer_id', 'counties', 'mode', 'contract_id', 'effective_from', 'effective_to', 'offer'],
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const v = { ...(existing ?? {}), ...next } as Record<string, unknown>;
      if ((String(v.guide_limits ?? '').trim() || String(v.guide_attachments ?? '').trim()) && (!String(v.guide_source ?? '').trim() || !v.guide_date)) throw badRequest(!String(v.guide_source ?? '').trim() ? 'Guide is required.' : 'Date of the guide is required.');
      if (v.mode === 'direct' || v.mode === 'subcontract') {
        if (!v.contract_id) throw badRequest('Contract is required for a service the agency gives. Without one it is referral only.');
        if (!String(v.contract_evidence ?? '').trim()) throw badRequest('Contract evidence is required.'); if (!String(v.approval_reference ?? '').trim()) throw badRequest('Plan approval reference is required for a service the agency gives.'); if (!v.effective_from) throw badRequest('Effective from is required.');
        if (v.mode === 'subcontract' && !String(v.subcontractor ?? '').trim()) throw badRequest('Subcontractor is required.');
        const [c] = await ctx.query<{ payer_id: string }>(`select payer_id from o_payer_contract where id = $1 and agency_id = $2 and deleted_at is null`, [v.contract_id, ctx.agencyId]);
        if (!c || c.payer_id !== v.payer_id) throw badRequest('The contract belongs to another payer.');
      }
      if (v.offer && (!String(v.offer_source ?? '').trim() || !v.offer_date)) throw badRequest('List and Date of the list are required.');
      if (v.effective_from && v.effective_to && String(v.effective_to).slice(0, 10) < String(v.effective_from).slice(0, 10)) throw badRequest('Effective to can’t be before Effective from.');
    },
  },
});

/** Work given under one service of a case: what was delivered, not what was planned. Its note makes the charge. */
defineObject({
  key: 'service_delivery', taggable: true, noTagsFrom: ['note_id', 'document_id'], unsealed: ['household_ids'], label: 'Service delivery', plural: 'Service deliveries', group: 'care', icon: 'carry-out', numberPrefix: 'SD', phi: true, hidden: true, dateField: 'delivered_on',
  description: 'Community Supports and other delivered services',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode', { required: true }), pick('service', 'Service', 'plan_service', { readOnly: true }), pick('outcome', 'Outcome', 'delivery_outcome', { required: true, default: 'delivered' }),
    date('delivered_on', 'First day', { required: true, default: '$today' }), date('delivered_to', 'Last day'), num('quantity', 'Quantity', { min: 0 }), pick('unit', 'Unit', 'delivery_unit'), money('cost', 'Cost', { min: 0 }), user('staff_id', 'Staff', { default: '$me' }),
    area('evidence', 'Evidence'), ref('document_id', 'Evidence document', 'document'), ref('note_id', 'Note', 'note'), text('address', 'Address of the service', { maxLength: 240 }), json('household_ids', 'Household members', { listOf: 'member' }), text('reason', 'Reason', { maxLength: 300 }), bool('need_open', 'Need still unmet', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Delivery', columns: 2, fields: ['member_id', 'episode_id', 'service', 'outcome', 'delivered_on', 'delivered_to', 'quantity', 'unit', 'cost', 'staff_id', 'address', 'household_ids', 'evidence', 'document_id', 'note_id', 'reason', 'need_open'] }],
  listColumns: ['number', 'member_id', 'service', 'delivered_on', 'quantity', 'unit', 'outcome', 'staff_id'],
  defaultSort: { field: 'delivered_on', dir: 'desc' },
  hooks: { beforeSave: async (ctx, next, existing) => { const { checkDelivery } = await import('../modules/programs/deliveries.js'); await checkDelivery(ctx, next, existing); } },
});

defineObject({
  key: 'care_transfer', taggable: true, label: 'Program transfer', plural: 'Program transfers', group: 'care', icon: 'swap', numberPrefix: 'XFR', phi: true, hidden: true,
  description: 'Transfers between Enhanced Care Management and Complex Care Management',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('from_episode_id', 'From episode', 'episode', { required: true }), ref('to_program_id', 'To program', 'program', { required: true }), pick('status', 'Status', 'transfer_status', { default: 'requested', readOnly: true }), area('reason', 'Reason', { required: true }),
    user('owner_user_id', 'Owner while pending', { required: true }), date('requested_on', 'Requested on', { default: '$today' }), date('decided_on', 'Plan’s decision date', { readOnly: true }), text('decision_reference', 'Plan’s written answer', { readOnly: true }), date('effective_on', 'Effective date', { readOnly: true }), text('rejection_reason', 'Reason not accepted', { readOnly: true }), ref('to_episode_id', 'New episode', 'episode', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Transfer', columns: 2, fields: ['number', 'member_id', 'from_episode_id', 'to_program_id', 'status', 'reason', 'owner_user_id', 'requested_on', 'decided_on', 'decision_reference', 'effective_on', 'rejection_reason', 'to_episode_id'] }],
  listColumns: ['number', 'member_id', 'to_program_id', 'status', 'owner_user_id', 'requested_on', 'effective_on'],
});

defineObject({
  key: 'custody_stay', taggable: true, label: 'Custody stay', plural: 'Custody stays', group: 'care', icon: 'lock', numberPrefix: 'CUS', phi: true, hidden: true, dateField: 'expected_release_on',
  description: 'Time in custody and release planning',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Pre-release episode', 'episode'), pick('status', 'Status', 'custody_status', { default: 'in_custody', required: true }), ref('facility_id', 'Facility', 'facility_readiness'), text('facility_name', 'Facility name', { maxLength: 160 }), pick('facility_type', 'Facility type', 'custody_facility_type', { required: true }),
    date('booked_on', 'Entry date'), date('expected_release_on', 'Expected release date'), date('released_on', 'Release date'), date('notice_received_on', 'Release notice received'), pick('release_county', 'County after release', 'county_ca', { help: 'Where the member will live, as they or the facility say.' }), text('release_plan', 'Release plan', { maxLength: 500 }),
    pick('prerelease_coverage', 'Pre-release Medi-Cal', 'yes_no_unknown', { default: 'unknown' }), pick('community_ecm_eligible', 'Eligible for community ECM', 'yes_no_unknown', { default: 'unknown' }), pick('prerelease_services', 'Received pre-release services', 'yes_no_unknown', { default: 'unknown' }),
    text('source', 'Source of the information', { required: true, maxLength: 200 }), date('handoff_due', 'Warm handoff due', { readOnly: true }), date('handoff_on', 'Warm handoff done'), date('first_meeting_due', 'First meeting due', { readOnly: true }), date('first_meeting_on', 'First meeting', { readOnly: true }), date('second_meeting_due', 'Second meeting due', { readOnly: true }), date('second_meeting_on', 'Second meeting', { readOnly: true }), date('recovery_due', 'First meeting due after the late notice', { readOnly: true }),
    user('owner_user_id', 'Owner', { default: '$me' }), user('backup_user_id', 'Backup'), text('plan_instruction', 'Plan’s instruction for the referral', { maxLength: 500, help: 'For a youth or former foster youth who leaves a jail or state prison.' }), area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Custody', columns: 3, fields: ['number', 'member_id', 'status', 'facility_id', 'facility_name', 'facility_type', 'booked_on', 'expected_release_on', 'released_on', 'notice_received_on', 'source', 'owner_user_id', 'backup_user_id'] },
    { key: 'release', label: 'Release', columns: 3, fields: ['prerelease_coverage', 'prerelease_services', 'community_ecm_eligible', 'release_county', 'release_plan', 'episode_id', 'handoff_due', 'handoff_on', 'first_meeting_due', 'first_meeting_on', 'second_meeting_due', 'second_meeting_on', 'recovery_due', 'plan_instruction', 'notes'] },
  ],
  listColumns: ['number', 'member_id', 'facility_name', 'status', 'expected_release_on', 'released_on', 'first_meeting_due', 'owner_user_id'],
  defaultSort: { field: 'created_at', dir: 'desc' },
  hooks: { beforeSave: async (ctx, next, existing) => { const { checkCustody } = await import('../modules/programs/reentry.js'); await checkCustody(ctx, next, existing); } },
});

defineObject({
  key: 'facility_readiness', label: 'Correctional facility', plural: 'Correctional facilities', group: 'setup', icon: 'bank', hidden: true,
  description: 'Pre-release readiness as the state publishes it',
  nameField: 'name',
  fields: [
    text('name', 'Facility', { required: true, searchable: true, maxLength: 160 }), pick('type', 'Facility type', 'custody_facility_type', { required: true }), pick('county', 'County', 'county_ca'), pick('status', 'Published status', 'facility_ready', { required: true }), date('status_date', 'Status date'), date('target_on', 'Published target date', { help: 'A date in the past does not make the facility live.' }),
    text('source', 'State list', { required: true, maxLength: 240 }), date('retrieved_on', 'Read on', { required: true }), text('contact', 'Reentry contact', { maxLength: 200 }),
  ],
  sections: [{ key: 'main', label: 'Facility', columns: 2, fields: ['name', 'type', 'county', 'status', 'status_date', 'target_on', 'source', 'retrieved_on', 'contact'] }],
  listColumns: ['name', 'type', 'county', 'status', 'status_date', 'target_on', 'retrieved_on'], defaultSort: { field: 'name', dir: 'asc' },
});

/** What a county authorized in one referral. A later authorization is the next version; the earlier one stays readable. */
defineObject({
  key: 'county_authorization', label: 'County referral', plural: 'County referrals', group: 'care', icon: 'audit', numberPrefix: 'CR', phi: true, dateField: 'received_at', route: '/county-referrals',
  description: 'Referrals and authorized units from a county',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member'), ref('episode_id', 'Episode', 'episode'), ref('program_id', 'Program', 'program', { required: true }), ref('payer_id', 'County', 'payer', { required: true }), pick('service', 'Authorized service', 'plan_service', { required: true }), num('version', 'Version', { default: 1, readOnly: true }), ref('previous_id', 'Earlier version', 'county_authorization', { readOnly: true }), pick('status', 'Status', 'county_auth_status', { default: 'received', readOnly: true }),
    text('source', 'Received from', { required: true, maxLength: 160 }), datetime('received_at', 'Received', { required: true, default: '$now', dates: 'not_future' }), text('referral_number', 'County referral number', { required: true, searchable: true, maxLength: 60 }), text('client_number', 'County client number', { searchable: true, maxLength: 60 }), text('worker_name', 'Referring worker', { maxLength: 120 }), phone('worker_phone', 'Worker’s phone'), email('worker_email', 'Worker’s email'),
    text('people', 'Authorized people', { required: true, maxLength: 300 }), date('start_date', 'Start date', { required: true }), date('end_date', 'End date', { required: true }), num('units', 'Authorized units', { required: true, min: 0 }), num('units_used', 'Units used', { readOnly: true, default: 0 }), area('reporting', 'Reporting instructions'), ref('document_id', 'Original document', 'document'), json('verified', 'Verified fields', { readOnly: true }), bool('drafted', 'Read from the document', { readOnly: true }),
    datetime('first_attempt_at', 'First attempt', { max: 0 }), datetime('reached_at', 'Reached', { max: 0 }), datetime('booked_at', 'Booked', { max: 0 }), date('contact_due', 'First contact due', { readOnly: true }), date('booking_due', 'Booking due', { readOnly: true }),
    pick('extension_status', 'Extension', 'county_extension_status', { readOnly: true }), num('extension_units', 'Units requested', { readOnly: true }), date('extension_end', 'End date requested', { readOnly: true }), date('extension_requested_on', 'Extension requested on', { readOnly: true }), text('extension_reference', 'County’s answer', { readOnly: true }),
    json('closing_done', 'Closing checklist', { readOnly: true }), date('closed_on', 'Closed on', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Referral', columns: 3, fields: ['number', 'member_id', 'program_id', 'payer_id', 'source', 'received_at', 'referral_number', 'client_number', 'worker_name', 'worker_phone', 'worker_email', 'document_id', 'episode_id'] },
    { key: 'auth', label: 'Authorization', columns: 3, fields: ['service', 'people', 'start_date', 'end_date', 'units', 'units_used', 'reporting', 'version', 'previous_id', 'status'] },
    { key: 'contact', label: 'Contact', columns: 3, fields: ['first_attempt_at', 'reached_at', 'booked_at', 'contact_due', 'booking_due'] },
    { key: 'extension', label: 'Extension', columns: 3, fields: ['extension_status', 'extension_units', 'extension_end', 'extension_requested_on', 'extension_reference', 'closed_on', 'notes'] },
  ],
  listColumns: ['number', 'member_id', 'service', 'payer_id', 'referral_number', 'received_at', 'units', 'units_used', 'end_date', 'status'],
  defaultSort: { field: 'received_at', dir: 'desc' },
  rowFilter: (ctx) => (ctx.can('dv.roster') ? null : `t.service not in ('dv_survivor', 'dv_accountability')`),
  hooks: { beforeSave: async (ctx, next, existing) => { const { checkCounty } = await import('../modules/programs/county.js'); await checkCounty(ctx, next, existing); } },
});

defineObject({
  key: 'remediation_item', taggable: true, label: 'Remediation item', plural: 'Remediation items', group: 'care', icon: 'tool', numberPrefix: 'RM', phi: true, hidden: true,
  description: 'Approved asthma remediation, item by item',
  nameTemplate: '{item}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), text('item', 'Item', { required: true, maxLength: 160 }), num('quantity', 'Quantity', { required: true, min: 1, default: 1 }), money('cost', 'Total cost', { required: true, min: 0 }), pick('status', 'Status', 'remediation_status', { default: 'proposed', required: true }),
    text('approval_reference', 'Approval', { maxLength: 160 }), date('approved_from', 'Approved from'), date('approved_to', 'Approved to'), bool('permanent', 'Permanent change to the home'), date('owner_notice_on', 'Written notice to the owner'), date('member_notice_on', 'Written notice to the member'), num('delivered_quantity', 'Delivered', { min: 0, default: 0 }), date('delivered_on', 'Delivered on'), text('address', 'Address', { maxLength: 240 }), ref('charge_id', 'Charge', 'service_line', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Item', columns: 2, fields: ['member_id', 'episode_id', 'item', 'quantity', 'cost', 'status', 'approval_reference', 'approved_from', 'approved_to', 'permanent', 'owner_notice_on', 'member_notice_on', 'delivered_quantity', 'delivered_on', 'address', 'charge_id', 'notes'] }],
  listColumns: ['item', 'member_id', 'quantity', 'cost', 'status', 'approved_to', 'delivered_quantity', 'delivered_on'],
  hooks: { beforeSave: async (ctx, next, existing) => { const { checkRemediation } = await import('../modules/programs/remediation.js'); await checkRemediation(ctx, next, existing); } },
});
