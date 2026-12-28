// The first 30 days of an agency: the work that is the same whichever program it runs, as task templates with checklists, list views that show what waits, and follow-up rules that arrive
// switched off. It is SupportSync's own practice and no rule of a plan or the state: every number of days is a start that the agency changes. Where a step depends on an outside rule it only says
// whom to ask. Precedents: HubSpot's onboarding plan and Salesforce Health Cloud's guided setup.
import { OWNER, BOSS, rule, task, view } from './crm-starter.js';
import type { PackContent, PackItem } from './safety.js';

const TODAY_WORK = ['open', 'in_progress', 'waiting'];
/** The checklist for the first person of one program. The program's own forms, deadlines and codes are not in it: they are the plan's or the county's. */
export const firstMember = (program: string): PackItem => task(`First member: ${program}`, `Take the first person into ${program}`, 'to_do', 5, ['Check that the program, its staff and its closing checklist are right', 'Enter the person with contact details and preferred language', 'Record the consents your agency needs', 'Open the case and choose who is responsible', 'Write the first note and have a supervisor read it', 'Note what did not fit and change it in Setup']);

export const FIRST_DAYS: PackContent['sections'] = {
  task_templates: [
    task('First days: kickoff', 'Hold the kickoff for SupportSync', 'to_do', 3, ['Decide who leads the start and who stands in', 'Agree on the first program and the first team', 'Agree on the day the first member goes in', 'Write down what the old system still holds', 'Set a weekly check-in until the start']),
    task('First days: people and roles', 'Set up people and roles', 'to_do', 5, ['List everyone who will sign in', 'Choose a role for each person', 'Name a supervisor for each person', 'Choose two administrators, so that one can stand in', 'Invite everyone and check who has signed in']),
    task('First days: agency details', 'Complete the agency details', 'to_do', 5, ['Name, address and phone as they appear on letters', 'Office hours and holidays', 'Sites and teams', 'Logo and member website text']),
    task('First days: consent forms and letters', 'Review consent forms and letters', 'review', 10, ['Ask your lawyer to read the consent wording', 'Choose the languages your members need', 'Approve the forms staff may use', 'Print one of each and read it as a member would']),
    task('First days: staff training', 'Train the first team', 'to_do', 10, ['Assign the first courses', 'Practice with a fictional member', 'Show how to write and sign a note', 'Show how to ask for help and report a problem', 'Write down who still needs practice']),
    task('First days: contracts and sources', 'Collect the documents your rules rest on', 'document_needed', 10, ['Current contract with each health plan or county', 'Provider manual and forms, with their edition', 'A contact for each health plan or county', 'Confirm each program rule against its document']),
    task('First days: first member', 'Take the first member through the whole path', 'to_do', 14, ['Referral or lead', 'Consent', 'Case and responsible person', 'Assessment and plan', 'First note, signed', 'Next appointment']),
    task('First days: review after 30 days', 'Review the first 30 days', 'review', 30, ['Which steps took too long', 'Which lists nobody opens', 'Which follow-up rules to switch on', 'Who still works in the old system', 'What to change next month']),
  ],
  saved_views: [
    view('task', 'Overdue tasks', [{ field: 'status', op: 'in', value: TODAY_WORK }, { field: 'due_date', op: 'relative', value: 'past' }], ['subject', 'due_date', 'priority', 'assignee_id', 'type'], { field: 'due_date', dir: 'asc' }, 10),
    view('task', 'Tasks without a due date', [{ field: 'status', op: 'in', value: TODAY_WORK }, { field: 'due_date', op: 'is_empty' }], ['subject', 'priority', 'assignee_id', 'type'], { field: 'subject', dir: 'asc' }, 20),
    view('referral', 'Referrals without a decision', [{ field: 'status', op: 'in', value: ['new', 'in_review', 'waiting'] }], ['number', 'status', 'received_at', 'owner_id'], { field: 'received_at', dir: 'asc' }, 10),
    view('authorization', 'Authorizations ending in 30 days', [{ field: 'status', op: 'in', value: ['approved', 'partial'] }, { field: 'end_date', op: 'relative', value: 'next_30_days' }], ['number', 'status', 'end_date', 'payer_id', 'owner_id'], { field: 'end_date', dir: 'asc' }, 10),
  ],
  automation_rules: [
    rule('first_task_overdue', 'Task overdue for 3 business days: tell the supervisor', 'task', 'Three business days after a task was due, the supervisor hears of it when it is still open. Your agency chooses the number of days.', 'escalation', { trigger: { type: 'date_reached', field: 'due_date', offset: { amount: 3, unit: 'business_days', direction: 'after' } }, conditions: { match: 'all', conditions: [{ field: 'status', op: 'in', value: TODAY_WORK }] }, actions: [{ type: 'notify', to: BOSS, title: 'A task is overdue', body: 'It was due three business days ago and is still open.' }] }),
    rule('first_referral_information', 'Referral waits for information: ask again', 'referral', 'Five business days after a referral arrived, its owner gets a task when information is still missing. Your agency chooses the number of days.', 'automation', { trigger: { type: 'date_reached', field: 'received_at', offset: { amount: 5, unit: 'business_days', direction: 'after' } }, conditions: { match: 'all', conditions: [{ field: 'status', op: 'in', value: ['waiting'] }] }, actions: [{ type: 'create_task', subject: 'Ask again for the missing information on referral {{number}}', assignTo: OWNER, dueIn: { amount: 1, unit: 'business_days' }, taskType: 'follow_up' }] }),
    rule('first_authorization_ends', 'Authorization ends in 30 days: decide what comes next', 'authorization', 'Thirty days before an approved authorization ends, its owner gets a task. This is a reminder of your agency. A health plan’s own deadline may be earlier.', 'automation', { trigger: { type: 'date_reached', field: 'end_date', offset: { amount: 30, unit: 'calendar_days', direction: 'before' } }, conditions: { match: 'all', conditions: [{ field: 'status', op: 'in', value: ['approved', 'partial'] }] }, actions: [{ type: 'create_task', subject: 'Decide what follows authorization {{number}}', assignTo: OWNER, dueIn: { amount: 5, unit: 'business_days' }, taskType: 'authorization' }] }),
  ],
};
