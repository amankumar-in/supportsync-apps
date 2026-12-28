// The starter package for referral development and the CRM: the work of a community liaison and of whoever answers new leads. It is SupportSync's own practice and no rule of a plan:
// every number of days is a start that the agency changes. Precedents: HubSpot Sales Hub (task queues, sequences, "needs attention" views); Salesforce Health Cloud referral management.
import { slug } from '../../../platform/registry.js';
import type { PackContent, PackItem } from './safety.js';

export const task = (name: string, subject: string, type: string, due: number, checklist: string[] = []): PackItem => ({ key: slug(name), label: name, data: { name, subject, type, priority: 'normal', due_in_days: due, ...(checklist.length ? { subtask_list: checklist.join('\n') } : {}), active: true } });
export const view = (object: string, name: string, filters: Array<{ field: string; op: string; value?: unknown }>, columns: string[], sort: { field: string; dir: 'asc' | 'desc' }, position: number): PackItem => ({ key: `${object}:${slug(name)}`, label: name, data: { object, name, config: { filters, columns, sort: [sort] }, position } });
export const message = (name: string, folder: string, subject: string, body: string): PackItem => ({ key: `english:email:${slug(name)}`, label: name, data: { name, channel: 'email', purpose: 'operational', language: 'english', folder, scope: 'team', subject, body, active: true } });
export const rule = (key: string, name: string, object: string, description: string, category: string, body: Record<string, unknown>): PackItem => ({ key, label: name, data: { name, description, object, category, body } });
export const OWNER = { type: 'record_owner' }; export const BOSS = { type: 'supervisor_of', of: OWNER, fallback: { type: 'least_loaded', pool: { roleKey: 'supervisor' } } };

export const CRM_SECTIONS: PackContent['sections'] = {
  task_templates: [
    task('Partner: first visit', 'Visit the partner for the first time', 'to_do', 5, ['Bring the program sheet and referral form', 'Find out who sends referrals and how', 'Agree on the next contact']),
    task('Partner: thank-you after a referral', 'Thank the partner for the referral', 'call', 2),
    task('Partner: quarterly review', 'Review referrals with the partner', 'to_do', 10, ['Referrals received and accepted', 'Reasons for declined referrals', 'What the partner needs from us']),
    task('Partner: agreement renewal', 'Renew the agreement with the partner', 'deadline', 30, ['Check who signs for the partner', 'Send the current version', 'Put the signed copy on file']),
    task('Lead: first call', 'Call the new lead', 'call', 1), task('Lead: second attempt', 'Try the lead again at another time of day', 'call', 2), task('Lead: last attempt', 'Try the lead one last time and record the outcome', 'call', 5),
  ],
  message_templates: [
    message('Partner: introduction', 'partners', 'Referring to {{agency.name}}', 'Hello {{person.first_name}},\n\nI work with referral partners at {{agency.name}}. I would like to show you which programs we offer, who qualifies, and how to send us a referral.\n\nWhich day next week suits you for a short call or visit?\n\n{{me.name}}\n{{me.title}}\n{{agency.phone}}'),
    message('Partner: thank you for the referral', 'partners', 'Thank you for your referral', 'Hello {{person.first_name}},\n\nThank you for the referral you sent us. We have received it and will contact the person. If you have a question about it, please call us at {{agency.phone}}.\n\n{{me.name}}\n{{agency.name}}'),
    message('Partner: after our meeting', 'partners', 'Thank you for your time', 'Hello {{person.first_name}},\n\nThank you for meeting with me. If you would like our referral form again, reply to this email. I will call you in two weeks to hear how it is going.\n\n{{me.name}}\n{{agency.phone}}'),
  ],
  saved_views: [
    view('lead', 'New and not contacted', [{ field: 'status', op: 'in', value: ['new', 'attempting'] }], ['name', 'source', 'phone', 'owner_id', 'created_at'], { field: 'created_at', dir: 'asc' }, 10),
    view('organization', 'Follow-up overdue', [{ field: 'next_follow_up', op: 'relative', value: 'past' }], ['name', 'tier', 'last_contact_date', 'next_follow_up', 'referrals_12m', 'referral_volume', 'owner_id'], { field: 'next_follow_up', dir: 'asc' }, 10),
    view('organization', 'Top partners', [{ field: 'tier', op: 'in', value: ['a_top_partner'] }], ['name', 'type', 'last_contact_date', 'next_follow_up', 'referrals_12m', 'referral_volume', 'owner_id'], { field: 'last_contact_date', dir: 'asc' }, 20),
    view('opportunity', 'No next step', [{ field: 'next_step_date', op: 'is_empty' }, { field: 'result', op: 'is_empty' }], ['name', 'organization_id', 'stage', 'amount', 'close_date', 'owner_id'], { field: 'close_date', dir: 'asc' }, 10),
  ],
  automation_rules: [
    rule('crm_lead_no_contact', 'Lead without contact for 3 business days: tell the supervisor', 'lead', 'Three business days after a lead arrives, the owner’s supervisor hears of it when nobody has contacted the person.', 'escalation', { trigger: { type: 'date_reached', field: 'created_at', offset: { amount: 3, unit: 'business_days', direction: 'after' } }, conditions: { match: 'all', conditions: [{ field: 'status', op: 'in', value: ['new', 'attempting'] }] }, actions: [{ type: 'notify', to: BOSS, title: 'A lead has not been contacted', body: 'It arrived three business days ago.' }] }),
    rule('crm_partner_follow_up', 'Partner follow-up is due: create a task', 'organization', 'On the day of the next follow-up, the partner’s owner gets a task.', 'automation', { trigger: { type: 'date_reached', field: 'next_follow_up', offset: { amount: 0, unit: 'calendar_days', direction: 'after' } }, conditions: { match: 'all', conditions: [] }, actions: [{ type: 'create_task', subject: 'Follow up with {{name}}', assignTo: OWNER, dueIn: { amount: 1, unit: 'business_days' }, taskType: 'follow_up' }] }),
    rule('crm_opportunity_proposal', 'Opportunity reaches the proposal stage: plan the follow-up', 'opportunity', 'When an opportunity moves to Proposal or application, its owner gets a task to ask for the decision.', 'automation', { trigger: { type: 'stage_changed', to: 'proposal' }, conditions: { match: 'all', conditions: [] }, actions: [{ type: 'create_task', subject: 'Ask about the decision on {{name}}', assignTo: OWNER, dueIn: { amount: 10, unit: 'business_days' }, taskType: 'follow_up' }] }),
    rule('crm_opportunity_won', 'Opportunity won: prepare the agreement', 'opportunity', 'When an opportunity is won, its owner gets a task to prepare the agreement with the partner.', 'automation', { trigger: { type: 'stage_changed', to: 'won' }, conditions: { match: 'all', conditions: [] }, actions: [{ type: 'create_task', subject: 'Prepare the agreement for {{name}}', assignTo: OWNER, dueIn: { amount: 5, unit: 'business_days' }, taskType: 'document_needed' }] }),
  ],
};
