// Where a workflow step that says "prepare the plan's form" opens: the plan's forms for that referral, member or case.
import { useSearchParams } from 'react-router';
import { Head, Nothing, Page } from '../../ui/Page';
import { KIND } from './api';
import { PlanFormsCard } from './PlanFormsCard';

export function PlanFormsForPage() {
  const [params] = useSearchParams(); const subject = { memberId: params.get('member'), referralId: params.get('referral'), episodeId: params.get('episode') }; const kinds = (params.get('kind') ?? '').split(',').filter((k) => k in KIND);
  const back = subject.referralId ? { to: `/referrals/${subject.referralId}`, label: 'Referral' } : subject.memberId ? { to: `/o/member/${subject.memberId}`, label: 'Member' } : subject.episodeId ? { to: `/o/episode/${subject.episodeId}`, label: 'Case' } : { to: '/o/plan_form', label: 'Plan forms' };
  return <Page><Head title="Plan forms" back={back} />{!subject.memberId && !subject.referralId && !subject.episodeId ? <Nothing title="No case is chosen">Plan forms are opened from a referral, a member or a case.</Nothing> : <PlanFormsCard subject={subject} kinds={kinds.length ? kinds : undefined} title="" />}</Page>;
}
