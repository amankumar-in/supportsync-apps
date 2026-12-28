// What several screens of a member's forms ask the same way: which answered form is the comprehensive assessment, who may sign when this person may not, and a date in few words.
import { useQuery } from '@tanstack/react-query';
import { act } from '../../../lib/act';
import { agencyToday, formatDate, zoned } from '../../../lib/format';
import { memberAddress } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { useCase } from '../../members/case';
import type { AssessmentSource } from '../../planforms/api';
import type { ResponseRow } from '../api';

/** The built-in comprehensive assessment of the agency. */
export const OWN_FORM = 'ecm_comprehensive_assessment';
export type Assessed = ResponseRow & { clinician_signs?: boolean | null; clinician_name?: string | null; created_by?: string | null; reviewed_by?: string | null; signed_by?: string | null };

/** "Dec 26", with the year when it is another one. A moment is the day it had where the person works. */
export const shortDay = (d: string | null | undefined): string => (d ? formatDate(String(d).length > 10 ? zoned(String(d)).format('YYYY-MM-DD') : String(d)).replace(new RegExp(`, ${agencyToday().slice(0, 4)}$`), '') : '');

/** The response that is the member's comprehensive assessment now: the open draft, else the newest finished one. The built-in form counts first; an agency may use another form of the kind “assessment” in its place. */
export function assessmentOf(rows: ResponseRow[], source: AssessmentSource | undefined): Assessed | null {
  if (!source || (source.source === 'plan' && !source.choice)) return null;
  const here = rows.filter((r) => !r.practice_mode && (!r.episode_id || !source.episodeId || r.episode_id === source.episodeId)); const own = here.filter((r) => r.form_key === OWN_FORM); const all = own.length ? own : here.filter((r) => r.category === 'assessment');
  return (all.find((r) => r.status === 'draft') ?? all[0] ?? null) as Assessed | null;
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
