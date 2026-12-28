// The playbooks as they are shipped. Each one becomes a copy in the console that Operators change; what is written here is only where it starts, and it can be brought back.
// A legal deadline stands here only with the page it was read on, and says "Not confirmed" until somebody of SupportSync has confirmed it for the agreement at hand.
// Precedents: Process Street and Atlassian's incident playbooks (who does it, by when, where, and what shows that it was done).
import type { AutoKey } from './playbook-checks.js';
import { METHOD, type GateKey, type StepKey } from './states-method.js';

export interface Source { label: string; url: string; confirmed: boolean }
export interface PlayStep { /** Stays the same through later versions. */ key: string; title: string; /** One or two short sentences, only where the title does not say it. */ how?: string | null; /** The page where it is done. `:agency` stands for the agency of the run. */ to?: string | null; /** The server sees by itself when it is done. */ auto?: AutoKey | null; /** Days after the start. */ day: number; /** What has to be written down before the step counts as done. */ proof?: string | null; source?: Source | null }
/** `agency`: about one agency. `company`: SupportSync itself. `operator`: about one Operator. */
export type For = 'agency' | 'company' | 'operator';
export interface ShippedPlaybook { key: string; title: string; about: string; for: For; steps: PlayStep[]; /** Starts by itself every so many months. */ every?: number }

const cfr = (section: string): Source => ({ label: `45 CFR ${section}`, url: `https://www.law.cornell.edu/cfr/text/45/${section}`, confirmed: false }); const agency = (tab?: string) => `/console/agencies/:agency${tab ? `?tab=${tab}` : ''}`;

/** Our own pace for a new state, in days after the start. No rule asks for it. */
const STATE_DAYS: Record<StepKey | GateKey, number> = { scan: 7, a: 10, door: 24, b: 28, rules: 42, money: 42, files: 49, law: 63, clinical: 63, talk: 70, c: 77, build: 167, practice: 188, d: 195, pilot: 285 };

export const SHIPPED_PLAYBOOKS: ShippedPlaybook[] = [
  { key: 'new_agency', title: 'New agency in 14 days', about: 'From the signed agreement to the first day of work', for: 'agency', steps: [
    { key: 'agreement', title: 'Record the business associate agreement', to: agency(), auto: 'baa', day: 0 },
    { key: 'package', title: 'Choose the package', to: agency('package'), auto: 'package', day: 0 },
    { key: 'kickoff', title: 'Hold the first call', how: 'Agree on the first day of work and on who decides at the agency.', day: 1, proof: 'Date of the call and the agreed first day' },
    { key: 'profile', title: 'Complete the agency’s details', how: 'Legal name, NPI, tax ID, phone and address.', to: agency(), auto: 'profile', day: 2 },
    { key: 'admin', title: 'The administrator has signed in', to: agency(), auto: 'admin_joined', day: 2 },
    { key: 'sites', title: 'Sites and programs are set up', to: agency('onboarding'), auto: 'sites', day: 4 },
    { key: 'plans', title: 'Health plans are chosen', to: agency('plans'), auto: 'plans', day: 5 },
    { key: 'staff', title: 'Staff are invited', to: agency('onboarding'), auto: 'staff', day: 7 },
    { key: 'members', title: 'Agree how members come in', how: 'An import, or by hand. For an import, all four approvals are signed before the first day.', to: '/console/migrations', day: 8, proof: 'What was agreed' },
    { key: 'practice', title: 'Staff have practiced with made-up records', day: 10, proof: 'Who practiced, and what was unclear' },
    { key: 'golive', title: 'The go-live is approved', to: agency('plans'), auto: 'golive', day: 12 },
    { key: 'production', title: 'Production is on', to: agency('plans'), auto: 'production', day: 13 },
    { key: 'first_day', title: 'Call the administrator on the first day', day: 14, proof: 'What the administrator said' },
  ] },
  { key: 'failed_file', title: 'A claim file or plan file failed', about: 'Find the cause, fix it once, and make sure nothing is sent twice', for: 'agency', steps: [
    { key: 'find', title: 'Find out which files and since when', to: '/console/stuck-work', day: 0, proof: 'Kind of file, how many, since when' },
    { key: 'cause', title: 'Find the cause', how: 'The connection, the layout of the file, or what is in it.', to: agency('health'), day: 0, proof: 'The cause in one sentence' },
    { key: 'others', title: 'Check whether other agencies have the same', to: '/console/health', day: 0, proof: 'Which agencies, or none' },
    { key: 'tell', title: 'Tell the agency what happened and what they need to do', day: 1, proof: 'Who was told, and when' },
    { key: 'twice', title: 'Check that nothing would be sent twice', how: 'Compare with what the health plan or clearinghouse confirmed before anything is sent again.', day: 1, proof: 'How it was checked' },
    { key: 'again', title: 'Send again and wait for the confirmation', to: '/console/stuck-work', day: 1, proof: 'Date of the confirmation' },
    { key: 'learn', title: 'Write down what will stop this next time', day: 5, proof: 'What was changed, or why nothing is' },
  ] },
  { key: 'admin_locked_out', title: 'An administrator is locked out', about: 'Let the right person back in, and nobody else', for: 'agency', steps: [
    { key: 'other', title: 'Ask whether another administrator can let them back', how: 'If the agency has a second administrator, they do it, and this run can stop here.', day: 0, proof: 'Who was asked, and the answer' },
    { key: 'call', title: 'Call the contact from the agreement', how: 'Use the number that was on file before. Never one from an email or from the caller.', to: agency(), day: 0, proof: 'Who confirmed the person' },
    { key: 'ask', title: 'Ask for the recovery', to: agency(), auto: 'recovery_asked', day: 0 },
    { key: 'approve', title: 'A second Operator approves it', to: agency(), auto: 'recovery_done', day: 1 },
    { key: 'in', title: 'The administrator is back in', day: 1, proof: 'When they signed in' },
    { key: 'second', title: 'Ask the agency to name a second administrator', auto: 'two_admins', to: agency(), day: 7 },
  ] },
  { key: 'staff_leaves', title: 'A staff member leaves an agency', about: 'The agency ends the access; SupportSync helps', for: 'agency', steps: [
    { key: 'who', title: 'Ask the administrator for the last day and who takes over', how: 'Write no name here. The agency has it in its own records.', day: 0, proof: 'Last day' },
    { key: 'end', title: 'The administrator ends the access', how: 'In the agency’s app: Admin, Staff. Sessions and other ways in end at once.', day: 0, proof: 'When it was done, and by whom', source: cfr('164.308') },
    { key: 'work', title: 'Open work has a new owner', how: 'Members, tasks and appointments go to a named person.', day: 1, proof: 'Confirmed by the administrator' },
    { key: 'admins', title: 'An administrator is still there', to: agency(), auto: 'an_admin', day: 1 },
  ] },
  { key: 'plan_form', title: 'A health plan changed a form', about: 'The new edition is read, mapped, approved and in use', for: 'company', steps: [
    { key: 'get', title: 'Get the new form from the plan’s own site', to: '/console/plan-forms', day: 0, proof: 'Address it came from, and its date' },
    { key: 'compare', title: 'Compare it with the edition in use', to: '/console/plan-forms', day: 2, proof: 'What changed' },
    { key: 'map', title: 'Map the new edition', to: '/console/plan-forms', day: 5, proof: 'Which fields are new' },
    { key: 'approve', title: 'A second Operator approves the map', to: '/console/plan-forms', day: 7, proof: 'Who approved it' },
    { key: 'date', title: 'Set the day it starts', how: 'Take the day from the plan’s own notice. If it names none, ask the plan.', to: '/console/plan-forms', day: 7, proof: 'The day, and where it is written' },
    { key: 'tell', title: 'Tell the agencies that use it', to: '/console/announcements?new=1', day: 8, proof: 'When it was sent' },
  ] },
  { key: 'rule_change', title: 'A rule changed', about: 'From the official text to what agencies see', for: 'company', steps: [
    { key: 'source', title: 'Find the official text', to: '/console/rule-changes', day: 0, proof: 'Address of the official text, and the day it starts' },
    { key: 'who', title: 'Find out whom it concerns', how: 'Programs, health plans and counties.', to: '/console/rule-changes', day: 2, proof: 'Who is concerned' },
    { key: 'product', title: 'Decide what changes in the product', to: '/console/rule-changes', day: 5, proof: 'What changes, or why nothing does' },
    { key: 'second', title: 'A second person has read the text', day: 7, proof: 'Who read it' },
    { key: 'tell', title: 'Tell the agencies', to: '/console/announcements?new=1', day: 10, proof: 'When it was sent' },
    { key: 'check', title: 'Check after the first day that it works', to: '/console/rule-changes', day: 30, proof: 'What was checked' },
  ] },
  { key: 'privacy_event', title: 'A suspected privacy event', about: 'The first steps. The privacy lead or a lawyer decides what it is', for: 'company', steps: [
    { key: 'discovered', title: 'Write down when it was discovered', how: 'Day and time, and by whom. Every deadline counts from here. Write no member’s name.', to: '/console/incidents', day: 0, proof: 'Day and time' },
    { key: 'stop', title: 'Stop it from going on', how: 'End the access, turn the service off, or close the way in. Delete nothing.', to: '/console/controls', day: 0, proof: 'What was stopped, and when' },
    { key: 'decider', title: 'Call the privacy lead', how: 'They decide, with a lawyer, whether this is a breach. Nobody else does.', day: 0, proof: 'Who was reached, and when' },
    { key: 'keep', title: 'Keep the evidence', how: 'Audit trail, server times and what was reported, as they are now.', to: '/console/audit', day: 0, proof: 'Where it is kept' },
    { key: 'agencies', title: 'Find out which agencies it touches', how: 'Numbers and kinds of data only.', day: 1, proof: 'Which agencies' },
    { key: 'deadlines', title: 'Read each agency’s agreement for its deadline', how: 'Agreements often ask for much less time than the federal limit. The shortest one counts.', day: 1, proof: 'The deadline of each agency' },
    { key: 'notice', title: 'Tell the agencies', how: 'Federal rule for a breach: without unreasonable delay, and no later than 60 days after it was discovered. The privacy lead confirms what applies here.', day: 2, proof: 'Who was told, when, and by whom', source: cfr('164.410') },
    { key: 'decision', title: 'The privacy lead records the decision', to: '/console/incidents', day: 5, proof: 'The decision, the reason, and who made it' },
    { key: 'learn', title: 'Write down what will stop this next time', day: 14, proof: 'What was changed', source: cfr('164.308') },
    { key: 'keep_papers', title: 'Put the papers where they are kept', how: 'Federal rule for this kind of record: six years.', to: '/console/proof', day: 14, proof: 'Where they are', source: cfr('164.316') },
  ] },
  { key: 'agency_leaves', title: 'An agency leaves', about: 'Its records go back or are deleted, as it asked in writing', for: 'agency', steps: [
    { key: 'letter', title: 'Get the written notice', how: 'It names the last day and says whether the records are returned or deleted.', day: 0, proof: 'Reference of the notice', source: cfr('164.504') },
    { key: 'start', title: 'Start the closing', to: agency('closing'), auto: 'closing_started', day: 1 },
    { key: 'plans', title: 'Agree what happens to open claims and authorizations', day: 3, proof: 'What was agreed' },
    { key: 'export', title: 'Hand over the records', to: agency('closing'), auto: 'closing_export', day: 14 },
    { key: 'check', title: 'The agency confirms that it can open them', day: 21, proof: 'Who confirmed it, and when' },
    { key: 'ways', title: 'Cut the ways in and out', to: agency('closing'), auto: 'closing_cut', day: 30 },
    { key: 'close', title: 'Close the agency', to: agency('closing'), auto: 'closing_done', day: 30 },
    { key: 'delete', title: 'Delete what is left and sign the certificate', to: '/console/deletions', day: 45, proof: 'Date of the certificate, or why it is kept' },
  ] },
  { key: 'operator_starts', title: 'An Operator starts', about: 'Trained and signed before they see anything', for: 'operator', steps: [
    { key: 'papers', title: 'Training and confidentiality agreement are on record', to: '/console/operators', auto: 'operator_papers', day: 0, source: cfr('164.308') },
    { key: 'two_step', title: 'A passkey or two-step verification is set up', to: '/console/operators', auto: 'operator_two_step', day: 0 },
    { key: 'keys', title: 'Check that they have only the permissions they need', to: '/console/team', day: 1, proof: 'Who checked it' },
    { key: 'shown', title: 'Work through a playbook together', how: 'With a demo agency.', to: '/console/playbooks', day: 5, proof: 'Which one' },
    { key: 'month', title: 'Look at the permissions again after a month', to: '/console/team', day: 30, proof: 'What was changed, or nothing' },
  ] },
  { key: 'operator_leaves', title: 'An Operator leaves', about: 'The access ends on the last day, not after it', for: 'operator', steps: [
    { key: 'end_date', title: 'Set the end date of the account', to: '/console/operators', auto: 'operator_end_set', day: 0 },
    { key: 'work', title: 'Hand over their work', how: 'Upkeep, documents, playbooks and approvals that carry their name.', to: '/console/team', day: 1, proof: 'Who took over' },
    { key: 'gone', title: 'The account has ended', to: '/console/operators', auto: 'operator_gone', day: 7, source: cfr('164.308') },
    { key: 'elsewhere', title: 'End their access outside the console', how: 'Hosting, code, email, texting service, banking and shared passwords.', day: 7, proof: 'What was ended' },
    { key: 'devices', title: 'Get back devices and papers', day: 7, proof: 'What came back' },
  ] },
  { key: 'restore_drill', title: 'Restore drill', about: 'Bring the newest backup back on a separate server', for: 'company', every: 3, steps: [
    { key: 'plan', title: 'Choose the day, and who does it', day: 3, proof: 'The day and the person' },
    { key: 'restore', title: 'Restore the newest backup on a separate server', how: 'Follow the recovery guide that comes with the server. Never on the server that is in use.', day: 14, proof: 'Which backup' },
    { key: 'look', title: 'Check that records and files open', how: 'With made-up records. Write no member’s name.', day: 14, proof: 'What was checked' },
    { key: 'record', title: 'Record the drill', to: '/console/health', auto: 'drill_recorded', day: 15, source: cfr('164.308') },
    { key: 'gone', title: 'Delete the separate server and its copy', day: 16, proof: 'When it was deleted' },
    { key: 'fix', title: 'Correct what missed its target', to: '/console/health', auto: 'drill_corrected', day: 30 },
  ] },
  { key: 'access_review', title: 'Yearly access review', about: 'Everybody who can get in still needs to', for: 'company', every: 12, steps: [
    { key: 'operators', title: 'Go through every Operator', how: 'Still here, and only the permissions they need.', to: '/console/operators', day: 7, proof: 'What was changed', source: cfr('164.308') },
    { key: 'papers', title: 'Training and agreements are on record for all', to: '/console/operators', auto: 'all_papers', day: 14 },
    { key: 'outside', title: 'Go through the accounts outside the console', how: 'Hosting, code, email, texting service, banking and shared passwords.', day: 14, proof: 'What was ended' },
    { key: 'companies', title: 'Go through the companies on the register', to: '/console/services', auto: 'companies_ok', day: 14 },
    { key: 'support', title: 'Look at who opened agencies’ records', to: '/console/support-access', day: 21, proof: 'What was found' },
    { key: 'file', title: 'Put the result into the proof locker', to: '/console/proof', auto: 'review_filed', day: 30 },
  ] },
  // The checklist of the state itself decides about its gates; this one gives the days and the people for it, so it says little and points there.
  { key: 'new_state', title: 'New state', about: 'From the first look to the first agency, with four decisions on the way', for: 'company', steps: METHOD.map((m) => ('gate' in m ? { key: `gate_${m.gate}`, title: `Decide gate ${m.gate.toUpperCase()}: ${m.title.toLowerCase()}`, how: m.question, to: '/console/states', day: STATE_DAYS[m.gate], proof: 'What was decided, and by whom' } : { key: m.step, title: m.title, how: m.how, to: '/console/states', day: STATE_DAYS[m.step], proof: `Who confirmed it: ${m.confirms.replace(/^[AT](?=[a-z ])/, (c) => c.toLowerCase())}` })) },
];
