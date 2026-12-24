// What an agency brings from the system it used before: signed notes and documents exactly as they were, claims already
// sent, and what was still open on the day of the change. The software writes these records from the agency's own export;
// nobody edits or signs them here. Precedent: legacy archive viewers next to Epic (Harmony Healthcare IT, MediQuant).
import { badRequest } from '../lib/errors.js';
import { definePicklist, defineObject } from '../platform/registry.js';
import type { HookContext, ObjectHooks } from '../platform/types.js';
import { area, bool, date, datetime, json, money, num, pick, ref, tags, text, user } from './helpers.js';

const list = (key: string, label: string, options: Array<[string, string, string?]>) => definePicklist(key, label, options.map(([value, name, color]) => ({ value, label: name, ...(color ? { color } : {}) })), true);
list('legacy_record_type', 'Prior system record type', [['progress_note', 'Progress note'], ['assessment', 'Assessment'], ['care_plan', 'Care plan'], ['consent', 'Consent'], ['form', 'Form'], ['letter', 'Letter'], ['result', 'Result'], ['document', 'Document'], ['amendment', 'Amendment']]);
list('legacy_sensitivity', 'Sensitivity', [['none', 'Not restricted'], ['sud_part2', 'Substance use (42 CFR Part 2)', 'red'], ['minor_consent', 'Minor consent', 'red'], ['reproductive', 'Abortion or contraception', 'red'], ['gender_affirming', 'Gender-affirming care', 'red'], ['mental_health', 'Restricted mental health', 'red'], ['hiv', 'HIV', 'red'], ['other', 'Other restricted', 'red']]);
list('legacy_claim_status', 'Status at cutover', [['open', 'Open', 'blue'], ['paid', 'Paid', 'green'], ['denied', 'Denied', 'red'], ['partly_paid', 'Partly paid', 'gold'], ['written_off', 'Written off'], ['void', 'Void']]);
list('legacy_item_type', 'Open item type', [['visit', 'Visit not billed'], ['claim', 'Open claim'], ['denial', 'Denial'], ['balance', 'Unpaid balance']]);
list('legacy_item_status', 'Status', [['open', 'Open', 'blue'], ['in_progress', 'In progress', 'gold'], ['resolved', 'Resolved', 'green']]);
list('legacy_item_outcome', 'Outcome', [['billed_prior', 'Billing system the prior system'], ['billed_here', 'Billing system SupportSync'], ['paid', 'Paid'], ['written_off', 'Written off'], ['not_billable', 'Not billable'], ['opening_balance', 'Moved to the member’s account'], ['other', 'Other']]);

/** A prior system record goes the way of every record: a legal hold and the agency's retention schedule keep it. */
async function refuseWhileKept(ctx: HookContext, type: string, id: string): Promise<void> {
  const { ctxForUser } = await import('../modules/reports/store.js'); const { refuseKept } = await import('../modules/compliance/keeping.js'); const person = await ctxForUser(ctx.agencyId, ctx.userId); if (!person) throw badRequest('This record cannot be deleted.'); await refuseKept(person, type, id);
}
const kept = (type: string, what: string): ObjectHooks => ({
  beforeSave: (ctx) => { if (!ctx.system) throw badRequest(`${what} from a prior system are kept as they were.`); },
  beforeDelete: (ctx, existing) => refuseWhileKept(ctx, type, existing.id),
});

defineObject({
  key: 'legacy_record', label: 'Prior system record', plural: 'Prior system records', group: 'documents', icon: 'history', numberPrefix: 'PSR', phi: true, addOnly: true, kept: true, noClone: true, route: '/documents/prior-system', restrictedField: 'restricted', dateField: 'service_date',
  description: 'Signed notes and documents from the prior system', nameTemplate: '{title}',
  fields: [
    ref('member_id', 'Member', 'member'), pick('type', 'Type', 'legacy_record_type', { required: true }), text('title', 'Title', { required: true, searchable: true, maxLength: 250 }), text('author_name', 'Author', { searchable: true, maxLength: 200 }), user('author_user_id', 'Staff'),
    date('service_date', 'Service date'), text('signed_on', 'Signed', { maxLength: 60 }), bool('signed', 'Signed in prior system'), text('signature_evidence', 'Signature as exported', { maxLength: 1000 }),
    pick('sensitivity', 'Sensitivity', 'legacy_sensitivity', { default: 'none' }), bool('restricted', 'Restricted'), text('source_label', 'Label in prior system', { maxLength: 200 }), bool('needs_review', 'Needs review'), text('reviewed_by_name', 'Reviewed by'), datetime('reviewed_at', 'Review date'),
    ref('amends_id', 'Amends', 'legacy_record'), num('position', 'Amendment number'), ref('replaced_by_id', 'Later version', 'legacy_record'), num('version', 'Version', { default: 1 }),
    text('file_name', 'File name', { searchable: true, maxLength: 250 }), text('mime', 'File type'), num('size', 'Size (bytes)'), num('pages', 'Pages'), text('sha256', 'File hash (SHA-256)'), area('text_layer', 'Text'),
    text('source_system', 'Prior system', { maxLength: 120 }), text('external_id', 'ID in prior system', { searchable: true, maxLength: 200 }), text('source_created', 'Created in prior system', { maxLength: 60 }), text('source_modified', 'Last modified in prior system', { maxLength: 60 }),
  ].map((f) => ({ ...f, readOnly: true })),
  sections: [
    { key: 'main', label: 'Record', columns: 3, fields: ['number', 'member_id', 'type', 'title', 'author_name', 'service_date', 'signed', 'signed_on', 'signature_evidence', 'sensitivity', 'source_label', 'needs_review', 'reviewed_by_name', 'reviewed_at', 'amends_id', 'replaced_by_id', 'version'] },
    { key: 'file', label: 'File', columns: 3, fields: ['file_name', 'mime', 'size', 'pages', 'sha256', 'source_system', 'external_id', 'source_created', 'source_modified'] },
  ],
  listColumns: ['title', 'type', 'member_id', 'author_name', 'service_date', 'signed', 'sensitivity'], defaultSort: { field: 'service_date', dir: 'desc' }, hooks: kept('legacy_record', 'Records'),
  // Its sensitivity closes it with the same tags as a record written here, in the save that brings it in.
  aboutMemberOnly: () => false, tellsRestricted: async (agencyId, row) => { const tags = await (await import('../modules/migration/prior-tags.js')).tagsOfPrior(agencyId, row); return { tells: tags.length > 0, tags }; },
});

defineObject({
  key: 'legacy_claim', label: 'Prior system claim', plural: 'Prior system claims', group: 'billing', icon: 'history', numberPrefix: 'PSC', phi: true, addOnly: true, kept: true, noClone: true, dateField: 'service_date',
  description: 'Claims sent before the change of system', nameTemplate: '{number} {claim_number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('payer_id', 'Payer', 'payer'), text('claim_number', 'Claim number', { searchable: true, maxLength: 60 }), text('payer_claim_number', 'Payer claim number', { searchable: true, maxLength: 60 }), pick('status', 'Status at cutover', 'legacy_claim_status', { required: true, default: 'open' }),
    date('service_date', 'Date of service', { required: true }), text('service_code', 'Procedure code', { maxLength: 10 }), tags('modifiers', 'Modifiers'), num('units', 'Units'), user('rendering_user_id', 'Rendering staff'), text('rendering_name', 'Rendering staff in prior system', { maxLength: 200 }),
    money('billed', 'Billed'), money('paid', 'Paid'), money('adjusted', 'Adjusted'), money('balance', 'Balance at cutover'), date('submitted_on', 'Date submitted'), date('as_of', 'As of'), text('denial_reason', 'Denial reason', { maxLength: 500 }), text('source_system', 'Prior system', { maxLength: 120 }), text('external_id', 'ID in prior system', { searchable: true, maxLength: 200 }),
  ].map((f) => ({ ...f, readOnly: true })),
  sections: [{ key: 'main', label: 'Claim', columns: 3, fields: ['number', 'member_id', 'payer_id', 'claim_number', 'payer_claim_number', 'status', 'service_date', 'service_code', 'modifiers', 'units', 'rendering_user_id', 'rendering_name', 'billed', 'paid', 'adjusted', 'balance', 'submitted_on', 'as_of', 'denial_reason', 'source_system', 'external_id'] }],
  listColumns: ['number', 'claim_number', 'member_id', 'payer_id', 'service_date', 'service_code', 'status', 'balance'], defaultSort: { field: 'service_date', dir: 'desc' }, hooks: kept('legacy_claim', 'Claims'),
});

defineObject({
  key: 'legacy_open_item', label: 'Prior system open item', plural: 'Prior system open items', group: 'billing', icon: 'exception', numberPrefix: 'POI', phi: true, kept: true, noClone: true, stageField: 'status', dateField: 'service_date',
  description: 'Visits, claims, denials and balances still open at cutover', nameTemplate: '{number}',
  fields: [
    pick('type', 'Type', 'legacy_item_type', { required: true, readOnly: true }), pick('status', 'Status', 'legacy_item_status', { required: true, default: 'open' }), ref('member_id', 'Member', 'member', { readOnly: true }), ref('payer_id', 'Payer', 'payer', { readOnly: true }), ref('legacy_claim_id', 'Prior system claim', 'legacy_claim', { readOnly: true }), text('reference', 'Prior system reference', { readOnly: true, searchable: true, maxLength: 200 }),
    date('service_date', 'Date of service', { readOnly: true }), money('amount', 'Amount', { readOnly: true }), text('reason', 'Reason', { readOnly: true, maxLength: 500 }), user('assignee_id', 'Assigned to'), date('due_date', 'Due date'), area('notes', 'Comments'), pick('outcome', 'Outcome', 'legacy_item_outcome'), datetime('resolved_at', 'Resolved date', { readOnly: true }), json('source', 'Source', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Open item', columns: 3, fields: ['number', 'type', 'status', 'member_id', 'payer_id', 'legacy_claim_id', 'reference', 'service_date', 'amount', 'reason', 'assignee_id', 'due_date', 'outcome', 'resolved_at', 'notes'] }],
  listColumns: ['number', 'type', 'member_id', 'payer_id', 'service_date', 'amount', 'status', 'assignee_id', 'due_date'], defaultSort: { field: 'service_date', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      if (!ctx.system && !existing) throw badRequest('Open items come from the import of the prior system.');
      if (next.status === 'resolved' && !(next.outcome ?? existing?.outcome)) throw badRequest('Outcome is required to resolve an item.');
      if (next.status !== undefined && next.status !== existing?.status) { const { now } = await import('../lib/clock.js'); next.resolved_at = next.status === 'resolved' ? now().toISOString() : null; }
    },
    beforeDelete: async (ctx, existing) => { if (existing.status !== 'resolved') throw badRequest('You can’t delete an open item. Resolve it with an outcome.'); await refuseWhileKept(ctx, 'legacy_open_item', existing.id); },
  },
});
