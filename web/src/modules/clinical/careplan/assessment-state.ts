// The assessment behind a care plan: which one counts for this case (the agency's own, or the health plan's form), whether it is final, and, when it is not, what exactly is still
// missing, who has it now, and the page where it goes on. A plan can be written before that; only its approval waits (careplans.ts on the server).
import { useQuery } from '@tanstack/react-query';
import { formatDate } from '../../../lib/format';
import { memberAddress } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { getAssessmentSource } from '../../planforms/api';

export interface MissingAssessment { /** How it stands in a few words, beside the word Assessment, and the act on a button there. */ short?: string; act?: string; /** Nothing was asked yet. */ none?: boolean; title: string; /** Who has it, or what comes next. */ why: string; /** The way to go on; none where this role does not open assessments. */ action?: string; to?: string }
export interface AssessmentState {
  ready: boolean; failed: boolean; retry: () => void; signed: boolean; /** The health plan's own form is the assessment of this case. */ planName: string | null; planForm: { id: string; number: string } | null;
  /** The agency's assessments that a plan may start from, the newest first. */ usable: RecordRow[]; missing: MissingAssessment | null;
}

export function useAssessmentState(episode: { id: string; member_id?: unknown } | undefined, name: string): AssessmentState {
  /* “the member” begins a title too */ const first = name.charAt(0).toUpperCase() + name.slice(1);
  const { can, meta, personName } = useMeta(); const id = episode?.id ?? ''; const memberId = String(episode?.member_id ?? ''); const on = Boolean(id && memberId);
  const source = useQuery({ queryKey: ['assessment-source', 'episode', id], enabled: on, queryFn: () => getAssessmentSource({ episodeId: id }) }); const byPlan = source.data?.source === 'plan';
  const own = useRecords('form_response', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'category', op: 'eq', value: 'assessment' }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 50 }, on && can('form_response.view'));
  const forms = useRecords('plan_form', { filters: [{ field: 'episode_id', op: 'eq', value: id }, { field: 'form_kind', op: 'eq', value: 'assessment' }, { field: 'status', op: 'not_in', value: ['superseded', 'cancelled', 'rejected'] }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 1 }, on && byPlan && can('plan_form.view'));
  const all = ((own.data?.records ?? []) as RecordRow[]).filter((a) => a.practice_mode !== true && (!a.episode_id || a.episode_id === id)); const isSigned = (a: RecordRow) => ['signed', 'amended'].includes(String(a.status));
  const usable = all.filter((a) => isSigned(a) && (a.clinician_signs !== true || a.review_status === 'approved')).sort((a, b) => String(b.signed_at).localeCompare(String(a.signed_at)));
  const now = all.find((a) => isSigned(a)) ?? all.find((a) => a.status === 'completed') ?? all.find((a) => a.status === 'draft'); const waits = !byPlan && !usable.length && Boolean(now) && isSigned(now!) && now!.review_status !== 'returned';
  // Who has it: the reviewer it was given to, where this person may see that.
  const review = useRecords('review_item', { filters: [{ field: 'record_id', op: 'eq', value: String(now?.id ?? '') }, { field: 'status', op: 'eq', value: 'pending' }], pageSize: 1 }, waits && can('review_item.view')).data?.records[0];
  const signed = byPlan ? Boolean(source.data?.done) : usable.length > 0; const ready = !on || (!source.isLoading && !own.isLoading && !forms.isLoading);

  const missing = ((): MissingAssessment | null => {
    if (signed || !on) return null;
    if (byPlan) {
      const form = forms.data?.records[0]; const what = `${source.data?.planName ?? 'The health plan'}’s assessment form`; const start = `/plan-forms/for?episode=${id}&kind=assessment`;
      if (!form) return { none: true, title: `${what} is not started`, why: `Ask ${name} the questions of the form, have it reviewed, and make it final.`, action: 'Start the form', to: start };
      const to = `/plan-forms/${form.id}`;
      if (form.review_status === 'pending') return { title: `${what} waits for its review`, why: `${form.review_requested_by ? `${form.review_requested_by === meta.user.id ? 'You' : personName(form.review_requested_by)} sent it to review. ` : ''}Somebody else reads it, and then it is made final.`, action: 'Open the form', to };
      if (form.review_status === 'returned') return { title: `${what} came back for changes`, why: String(form.review_comment ?? '') || 'Open it to see what has to change.', action: 'Open the form', to };
      if (form.review_status === 'approved') return { title: `${what} is reviewed and not final yet`, why: 'Make it final, and the plan can go for approval.', action: 'Open the form', to };
      return { title: `${what} is started and not finished`, why: 'Finish it, have it reviewed, and make it final.', action: 'Continue the form', to };
    }
    if (!can('form_response.view')) return { title: 'There is no signed assessment that you can open', why: 'Your role does not open assessments. The care manager of the case can say how it stands.' };
    if (!now) return { short: 'Not started yet', act: 'Start', none: true, title: `${first}’s assessment is not started`, why: 'Its answers show the needs, and the needs become goals.', action: 'Start the assessment', to: memberAddress(memberId, 'assessments') };
    const to = `/forms/responses/${now.id}`; const called = String(now.form_name ?? 'The assessment');
    if (isSigned(now) && now.review_status === 'returned') return { short: 'The clinician sent it back', act: 'Open', title: 'The clinician sent the assessment back', why: String(now.review_comment ?? '') || 'Open it to see what has to change.', action: 'Open the assessment', to };
    if (isSigned(now)) { const mine = review?.reviewer_id === meta.user.id; return { short: mine ? 'Needs your signature' : review?.reviewer_id ? `${personName(review.reviewer_id)} signs it last` : 'Needs a clinician’s signature', act: mine ? 'Read and sign' : 'Open', title: mine ? 'The assessment waits for your signature' : 'The assessment waits for a clinician’s signature', why: `${now.signer_name ? `${String(now.signer_name)} signed it on ${formatDate(now.signed_at)}. ` : ''}${mine ? 'You sign last.' : review?.reviewer_id ? `${personName(review.reviewer_id)} has it now.` : 'A licensed clinician signs last.'}`, action: mine ? 'Read and sign' : 'Open the assessment', to }; }
    if (now.status === 'completed') return { short: 'Filled in, needs your signature', act: 'Read and sign', title: `${called} is filled in and not signed`, why: `${now.completed_by ? `${personName(now.completed_by)} filled it in. ` : ''}It counts once it is signed.`, action: 'Open and sign', to };
    return { short: 'Started, not finished', act: 'Continue', title: `${first}’s assessment is started and not finished`, why: 'Its answers are kept. Finish and sign it, and its needs become goals.', action: 'Continue the assessment', to };
  })();
  return { ready, failed: Boolean(source.error || own.error || forms.error), retry: () => { void source.refetch(); void own.refetch(); if (byPlan) void forms.refetch(); }, signed, planName: byPlan ? source.data?.planName ?? 'Health plan' : null, planForm: source.data?.done ?? null, usable, missing };
}
