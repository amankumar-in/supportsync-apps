// The onboarding plan every new agency starts from: stages, who does each step and how many business days after the start
// it is due. Operators change it in the console; a change applies to agencies started afterwards. No database here.

export type Side = 'client' | 'supportsync';
export type AutoKey = 'baa' | 'questionnaire' | 'legal' | 'identity' | 'site' | 'staff' | 'two_factor' | 'program' | 'contract' | 'billing_provider' | 'plan_level3' | 'members' | 'golive_approved' | 'production_on' | 'admin_joined' | 'clearance';
export interface TemplateTask { key: string; title: string; side: Side; day: number; description?: string | null; auto?: AutoKey | null; link?: string | null; required?: boolean }
export interface TemplateStage { key: string; name: string; tasks: TemplateTask[] }

const t = (key: string, title: string, side: Side, day: number, extra: Partial<TemplateTask> = {}): TemplateTask => ({ key, title, side, day, required: true, ...extra });
export const DEFAULT_TEMPLATE: TemplateStage[] = [
  { key: 'kickoff', name: 'Kickoff', tasks: [
    t('kickoff_call', 'Hold the kickoff call', 'supportsync', 2), t('admin_joined', 'Accept the administrator invitation', 'client', 2, { auto: 'admin_joined' }),
    t('baa', 'Business associate agreement on file', 'supportsync', 2, { auto: 'baa' }), t('questionnaire', 'Complete the onboarding questionnaire', 'client', 7, { auto: 'questionnaire', link: 'questionnaire' }),
  ] },
  { key: 'agency', name: 'Agency setup', tasks: [
    t('identity', 'Enter the agency’s legal name, NPI, tax ID and address', 'client', 5, { auto: 'identity', link: '/setup/agency' }), t('site', 'Add sites', 'client', 6, { auto: 'site', link: '/o/site' }),
    t('program', 'Set up programs', 'supportsync', 8, { auto: 'program', link: '/o/program' }), t('workflow', 'Review the workflow steps and deadlines', 'client', 12, { link: '/setup/workflows' }),
    t('legal', 'Have the agency’s lawyer approve the consent and notice drafts', 'client', 20, { auto: 'legal', link: '/readiness' }),
  ] },
  { key: 'people', name: 'People and access', tasks: [
    t('staff', 'Add staff and send invitations', 'client', 8, { auto: 'staff', link: '/workforce/staff', description: 'Enter the staff classification of everyone who writes billable notes. Charges are held without it.' }), t('sensitive', 'Approve who can see sensitive records', 'client', 10, { link: '/setup/roles' }),
    t('clearance', 'Staff clearance: confirm what each role needs, and clear the staff who will see members', 'client', 14, { auto: 'clearance', link: '/workforce/settings' }),
    t('two_factor', 'Turn on two-step verification for every staff account', 'client', 12, { auto: 'two_factor', link: '/admin/security' }),
  ] },
  { key: 'plans', name: 'Health plans and billing', tasks: [
    t('contract', 'Enter health plan contracts and rates', 'client', 12, { auto: 'contract', link: '/o/payer_contract' }), t('billing_provider', 'Enter the billing provider', 'client', 12, { auto: 'billing_provider', link: '/o/billing_provider' }),
    t('plan_level3', 'Confirm the contract, sending method and portal users for the first plan', 'client', 15, { auto: 'plan_level3', link: '/readiness' }),
    t('forms', 'Test the plan’s forms on fictional records', 'supportsync', 18), t('enrollment', 'Enroll with the clearinghouse for eligibility, claims and remittances', 'supportsync', 18),
  ] },
  { key: 'data', name: 'Data', tasks: [
    t('data_decision', 'Decide what to move from the current system', 'client', 10), t('import_test', 'Import a test file and review the results', 'supportsync', 18), t('import_signoff', 'Approve the imported records', 'client', 24, { auto: 'members', link: '/migrations' }),
  ] },
  { key: 'training', name: 'Training', tasks: [
    t('train_admin', 'Train administrators', 'supportsync', 14), t('train_staff', 'Train care managers, intake and billing', 'supportsync', 22), t('dry_run', 'Walk one fictional member from referral to a paid claim', 'client', 25),
  ] },
  { key: 'golive', name: 'Go-live', tasks: [
    t('golive_approved', 'Approve go-live for the first plan and program', 'client', 28, { auto: 'golive_approved', link: '/readiness' }), t('production_on', 'Turn production on', 'supportsync', 30, { auto: 'production_on' }),
  ] },
  // Its own stage: the go-live date is the day the last step of "Go-live" is due.
  { key: 'after', name: 'After go-live', tasks: [
    t('first_week', 'Hold the first-week check-in', 'supportsync', 35),
  ] },
];

export type TaskStatus = 'not_started' | 'in_progress' | 'done' | 'not_needed';
export const isOpen = (status: TaskStatus) => status === 'not_started' || status === 'in_progress';

/** On track, at risk (a step is late) or late (a step is more than a week late, or the go-live date has passed). */
export function projectHealth(tasks: Array<{ status: TaskStatus; due_on: string | null }>, targetOn: string | null, today: string, complete = false): 'on_track' | 'at_risk' | 'late' | 'complete' {
  if (complete) return 'complete';
  const open = tasks.filter((x) => isOpen(x.status));
  const daysLate = (due: string) => Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000);
  const worst = Math.max(0, ...open.filter((x) => x.due_on).map((x) => daysLate(x.due_on!)));
  if (worst > 7 || (targetOn && targetOn < today && open.length)) return 'late';
  return worst > 0 ? 'at_risk' : 'on_track';
}

/** Checks an edited template and returns the reason it cannot be saved, or null. */
export function templateProblem(stages: TemplateStage[]): string | null {
  if (!stages.length) return 'The template needs at least one stage.';
  const keys = new Set<string>();
  for (const stage of stages) {
    if (!stage.name.trim()) return 'Every stage needs a name.';
    for (const task of stage.tasks) {
      if (!task.title.trim()) return `Every step in ${stage.name} needs a title.`;
      if (keys.has(task.key)) return `The step "${task.title}" is listed twice.`;
      keys.add(task.key);
      if (!Number.isInteger(task.day) || task.day < 0 || task.day > 365) return `"${task.title}" needs a due day from 0 to 365.`;
    }
  }
  return null;
}
