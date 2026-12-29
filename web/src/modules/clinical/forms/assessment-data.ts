// What several screens of a member's forms ask the same way: which answered form is the comprehensive assessment, who may sign when this person may not, and a date in few words.
import { useQuery } from '@tanstack/react-query';
import { act } from '../../../lib/act';
import { agencyToday, formatDate, zoned } from '../../../lib/format';
import { memberAddress } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { listRecords } from '../../../lib/records';
import { useCase } from '../../members/case';
import { caseWithin } from '../../members/ListCase';
import { getAssessmentSource, type AssessmentSource } from '../../planforms/api';
import type { ResponseRow } from '../api';

/** The built-in comprehensive assessment of the agency. */
export const OWN_FORM = 'ecm_comprehensive_assessment';
export type Assessed = ResponseRow & { clinician_signs?: boolean | null; clinician_name?: string | null; created_by?: string | null; reviewed_by?: string | null; signed_by?: string | null; put_away_at?: string | null; put_away_by?: string | null; put_away_reason?: string | null };

/** "Dec 26", with the year when it is another one. A moment is the day it had where the person works. */
export const shortDay = (d: string | null | undefined): string => (d ? formatDate(String(d).length > 10 ? zoned(String(d)).format('YYYY-MM-DD') : String(d)).replace(new RegExp(`, ${agencyToday().slice(0, 4)}$`), '') : '');

/** The response that is the member's comprehensive assessment now: the open draft, else the newest finished one. The built-in form counts first; an agency may use another form of the kind “assessment” in its place. */
export function assessmentOf(rows: ResponseRow[], source: AssessmentSource | undefined): Assessed | null {
  if (!source || (source.source === 'plan' && !source.choice)) return null;
  const here = rows.filter((r) => !r.practice_mode && !(r as Assessed).put_away_at && (!r.episode_id || !source.episodeId || r.episode_id === source.episodeId)); const own = here.filter((r) => r.form_key === OWN_FORM); const all = own.length ? own : here.filter((r) => r.category === 'assessment');
  return (all.find((r) => r.status === 'draft') ?? all[0] ?? null) as Assessed | null;
}

/** Every form that was answered about the member, newest first, and which form is the comprehensive assessment: asked once for the page and for the window that starts a form. */
export const useAnswered = (memberId: string | undefined, chosen: string | null, on = true) => useQuery({ queryKey: ['records', 'form_response', 'member', memberId, chosen], enabled: on && Boolean(memberId), queryFn: () => listRecords('form_response', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], within: caseWithin(chosen), sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 200 }) });
export const useAssessmentSource = (memberId: string | undefined, chosen: string | null, on = true) => useQuery({ queryKey: ['assessment-source', chosen ?? memberId], enabled: on && Boolean(memberId), queryFn: () => getAssessmentSource(chosen ? { episodeId: chosen } : { memberId }) });

/** The comprehensive assessment as the window that starts a form offers it: our own and the health plan's form, always both where the plan has one, whatever is started or filled in already.
 * What was started comes first and is opened; beside a filled one of ours a new one can be started, and the old one stays. */
export interface MainRow { key: 'own' | 'plan' | 'new'; name: string; note: string; /** Opens what is there, or the page that starts it. Without it our own form is started here. */ to?: string; verb?: string }
export function mainRows(source: AssessmentSource | undefined, rows: ResponseRow[], enrolled: boolean, /** The plan's assessment form of this case, once somebody started it. */ form: { id: string; status: string; finalizedAt: string | null } | undefined): MainRow[] {
  if (!source) return []; const choice = source.choice; const plan = choice ? choice.plan?.name ?? (source.source === 'plan' ? source.planName : null) : source.source === 'plan' ? source.planName : null; const early = enrolled ? '' : '. Usually done after enrollment';
  const mine = rows.filter((r) => r.form_key === OWN_FORM && !r.practice_mode && !(r as Assessed).put_away_at && (!r.episode_id || !source.episodeId || r.episode_id === source.episodeId)) as Assessed[]; const lead = mine.find((r) => r.status === 'draft') ?? mine[0];
  // Where the plan accepts only its own form, that is said beside ours.
  const only = plan && (choice ? choice.says === 'required' : true) ? `${plan} accepts only its own form` : null; const ourName = plan ? 'Our comprehensive assessment' : 'Comprehensive assessment'; const say = (...words: Array<string | null | false>) => words.filter(Boolean).join('. ');
  const own: MainRow[] = !lead ? [{ key: 'own', name: ourName, note: `${only ?? (plan ? 'Our own questions' : 'The whole picture: health, home, needs and goals')}${early}` }]
    : lead.status === 'draft' ? [{ key: 'own', name: ourName, note: say(`Started${lead.created_at ? ` ${shortDay(String(lead.created_at))}` : ''}, not finished`, only), to: `/forms/responses/${lead.id}`, verb: 'Continue' }]
      : [{ key: 'own', name: ourName, note: say(`Filled in on ${shortDay(lead.signed_at ?? lead.completed_at ?? String(lead.created_at ?? ''))}${lead.status === 'completed' ? ', not signed' : ''}`, only), to: `/forms/responses/${lead.id}`, verb: 'Open' },
        { key: 'new', name: `Start a new ${plan ? 'one of ours' : 'comprehensive assessment'}`, note: 'The earlier one stays on file' }];
  if (!plan || !source.episodeId) return own;
  const done = form && form.status !== 'draft';
  const theirs: MainRow = { key: 'plan', name: `${plan}’s assessment form`, to: form ? `/plan-forms/${form.id}` : `/plan-forms/for?episode=${source.episodeId}&kind=assessment`, verb: done ? 'Open' : form ? 'Continue' : 'Open the form',
    note: done ? `Filled in${form.finalizedAt ? ` on ${shortDay(form.finalizedAt)}` : ''}` : form ? 'Started, not finished' : `${choice?.says === 'preferred' ? 'The plan prefers it' : choice && choice.says !== 'required' ? 'The plan’s own questions' : 'The plan asks for its own form'}${early}` };
  // What is unfinished is continued first; else what the plan or the agency asks for.
  const planFirst = (form && !done) || (lead?.status !== 'draft' && (!choice || choice.says === 'required' || choice.use === 'plan'));
  return planFirst ? [theirs, ...own] : [...own, theirs];
}

/** Who can sign when this person may not: the care manager and the supervisor of the case, else others who sign for the team. At most two names. */
export function useSigners(memberId: string | undefined, review?: boolean): string {
  const { meta } = useMeta(); const ep = useCase(memberId ?? '', Boolean(memberId)).data?.episode; const may = meta.people.filter((p) => p.status === 'active' && !p.not_cleared && p.id !== meta.user.id);
  const first = [...(review ? [] : [ep?.care_manager_id]), ep?.supervisor_id].map((id) => may.find((p) => p.id === id)).filter((p) => p !== undefined); const names = [...new Set([...first, ...may.filter((p) => p.cosigns)].map((p) => p.name))].slice(0, 2);
  return names.length ? names.join(' or ') : 'A supervisor';
}

/** "PHQ-9 (Patient Health Questionnaire-9)": the short name leads, the long one is said once beside it. */
export const twoNames = (name: string): [string, string | null] => { const m = /^(.{2,70}?) \(([^()]+)\)$/.exec(name); return m ? [m[1]!, m[2]!] : [name, null]; };

/** The words of a score inside a sentence: only their first letter changes, so that the name of a form in them stays as it is. */
export const inSentence = (words: string) => (/^[A-Z][a-z]/.test(words) ? words.charAt(0).toLowerCase() + words.slice(1) : words);

/** What a signed assessment leads to, from the same words as the list of the member's places: sending it for review where that is asked for, and the care plan. A task that waits on the case does not hide either. */
export function useAfterAssessment(memberId: string, episodeId: string | null | undefined, on: boolean): { send: boolean; plan: { title: string; words: string; to: string } | null } {
  const { can } = useMeta(); const places = useQuery({ queryKey: ['case', memberId, 'places', episodeId ?? null], queryFn: () => act<{ places: Record<string, { words: string } | undefined> }>('get_member_places', { member_id: memberId, ...(episodeId ? { episode_id: episodeId } : {}) }), enabled: on && Boolean(memberId), staleTime: 0 }).data?.places;
  const plan = places?.['care-plan']?.words ?? 'Not started'; const start = plan === 'Not started';
  return { send: places?.assessments?.words === 'Signed', plan: !places || (start ? !can('care_plan.create') || !episodeId : !can('care_plan.view')) ? null
    : start ? { title: 'Start the care plan', words: 'Start the care plan', to: `/care-plans/start?member=${memberId}&episode=${episodeId}` } : { title: ['Draft', 'Returned'].includes(plan) ? 'Go on with the care plan' : 'The care plan', words: 'Open the care plan', to: memberAddress(memberId, 'care-plan') } };
}
