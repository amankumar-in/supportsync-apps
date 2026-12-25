// What belongs to a partner besides people and deals: questions that need an answer, and gifts or other things of value.
import { isSystemWrite } from './clinical.js';
import { waitInQueue } from '../modules/crm/queues.js';
import { now } from '../lib/clock.js';
import { badRequest, fieldError } from '../lib/errors.js';
import { memberDetailsIn } from '../modules/crm/partner-notes.js';
import { checkOwners, mayWork } from '../modules/intake/restricted.js';
import { defineObject } from '../platform/registry.js';
import { area, date, datetime, money, pick, ref, text, user } from './helpers.js';

defineObject({
  key: 'crm_request', taggable: true, memberFrom: null, label: 'Request', plural: 'Requests', group: 'crm', icon: 'question', numberPrefix: 'RQ',
  description: 'Questions and problems from partners and leads that need an answer',
  nameField: 'subject', stageField: 'status', dateField: 'due_on',
  fields: [
    text('subject', 'Subject', { required: true, searchable: true, maxLength: 200 }), pick('type', 'Type', 'crm_request_type', { default: 'question' }), pick('status', 'Status', 'crm_request_status', { required: true, default: 'open' }), pick('priority', 'Priority', 'priority', { default: 'normal' }),
    ref('organization_id', 'Organization', 'organization'), ref('contact_id', 'Contact', 'contact'), ref('lead_id', 'Lead', 'lead'), ref('opportunity_id', 'Opportunity', 'opportunity'), ref('program_id', 'Program', 'program'),
    date('due_on', 'Due date'), area('description', 'Details'), area('answer', 'Answer'), datetime('answered_at', 'Answered', { readOnly: true }), user('answered_by', 'Answered by', { readOnly: true }),
    ref('queue_id', 'Queue', 'task_queue'), datetime('queued_at', 'In queue since', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Request', columns: 2, fields: ['number', 'subject', 'type', 'status', 'priority', 'due_on', 'program_id', 'owner_id', 'queue_id'] },
    { key: 'about', label: 'From', columns: 2, fields: ['organization_id', 'contact_id', 'lead_id', 'opportunity_id'] },
    { key: 'text', label: 'Details', columns: 1, fields: ['description', 'answer', 'answered_at', 'answered_by'] },
  ],
  listColumns: ['number', 'subject', 'type', 'organization_id', 'status', 'priority', 'due_on', 'owner_id'],
  defaultSort: { field: 'created_at', dir: 'desc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      waitInQueue(next, existing);
      if (!existing || next.owner_id !== undefined) checkOwners(ctx, next, existing, await mayWork(ctx, next, existing));
      if (!['organization_id', 'contact_id', 'lead_id', 'opportunity_id'].some((k) => next[k] ?? (next[k] === undefined ? existing?.[k] : null))) throw fieldError('organization_id', 'Choose who the request is from.');
      const found = await memberDetailsIn(ctx.agencyId, next.subject as string, next.description as string, next.answer as string);
      if (found.length) throw fieldError(next.description ? 'description' : 'subject', `This appears to include ${found.join(' and ')}. Remove it. The care team answers referral questions directly.`);
      const answered = ['answered', 'closed'].includes(String(next.status)) && !['answered', 'closed'].includes(String(existing?.status));
      if (next.status === 'answered' && !String(next.answer ?? existing?.answer ?? '').trim()) throw fieldError('answer', 'Answer is required.');
      if (answered) { next.answered_at = now().toISOString(); next.answered_by = ctx.userId; }
      if (next.status && !['answered', 'closed'].includes(String(next.status)) && existing?.answered_at) { next.answered_at = null; next.answered_by = null; }
    },
  },
});

defineObject({
  key: 'crm_gift', label: 'Gift or thing of value', plural: 'Gifts and things of value', group: 'crm', icon: 'gift',
  description: 'Gifts, meals and other things of value given to or received from referral sources',
  nameField: 'description', dateField: 'given_on', stageField: 'status', noClone: true,
  fields: [
    text('description', 'Description', { required: true, searchable: true, maxLength: 300 }), pick('direction', 'Direction', 'gift_direction', { required: true, default: 'given' }), money('value', 'Value', { min: 0 }), date('given_on', 'Date', { required: true, default: '$today' }),
    ref('organization_id', 'Organization', 'organization', { required: true }), ref('contact_id', 'Contact', 'contact'),
    pick('status', 'Review', 'gift_status', { required: true, default: 'to_review' }), user('reviewed_by', 'Reviewed by', { readOnly: true }), date('reviewed_on', 'Review date', { readOnly: true }), area('review_note', 'Review note'),
  ],
  sections: [
    { key: 'main', label: 'Gift or thing of value', columns: 2, fields: ['description', 'direction', 'value', 'given_on', 'organization_id', 'contact_id', 'owner_id'] },
    { key: 'review', label: 'Review', columns: 2, fields: ['status', 'reviewed_by', 'reviewed_on', 'review_note'] },
  ],
  listColumns: ['given_on', 'description', 'direction', 'value', 'organization_id', 'contact_id', 'status'],
  defaultSort: { field: 'given_on', dir: 'desc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const { todayAt } = await import('../lib/agency-date.js');
      if (!existing) { if (!ctx.system) next.status = 'to_review'; return; }
      if (next.status === 'reviewed' && existing.status !== 'reviewed') {
        const [may] = await ctx.query(`select 1 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and held_role_keys(m.agency_id, m.user_id) && array['agency_admin', 'privacy_officer']`, [ctx.agencyId, ctx.userId]);
        if (!may && !ctx.system) throw fieldError('status', 'An agency admin or the privacy officer reviews this.');
        next.reviewed_by = ctx.userId; next.reviewed_on = await todayAt(ctx.query as Parameters<typeof todayAt>[0], ctx.agencyId);
      } else if (existing.status === 'reviewed' && !isSystemWrite(next) && ['description', 'direction', 'value', 'given_on', 'organization_id'].some((k) => next[k] !== undefined && String(next[k] ?? '') !== String(existing[k] ?? ''))) throw badRequest('This entry was reviewed. Add a new one instead of changing it.');
    },
    beforeDelete: () => { throw badRequest('You can’t delete a gift. Correct it or explain it in the review note.'); },
  },
});
