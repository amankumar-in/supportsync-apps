// Where a workflow step that says "prepare the plan's form" opens: the plan's forms for that referral, member or case.
import { useSearchParams } from 'react-router';
import { Link } from 'react-router';
import { useRecord } from '../../lib/records';
import { Head, Nothing, Page } from '../../ui/Page';
import { MemberLink } from '../clinical/shared';
import { MemberFacts } from '../members/Head';
import { KIND } from './api';
import { PlanFormsCard } from './PlanFormsCard';

export function PlanFormsForPage() {
  const [params] = useSearchParams(); const subject = { memberId: params.get('member'), referralId: params.get('referral'), episodeId: params.get('episode') }; const kinds = (params.get('kind') ?? '').split(',').filter((k) => k in KIND);
  const back = subject.referralId ? { to: `/referrals/${subject.referralId}`, label: 'Referral' } : subject.memberId ? { to: `/o/member/${subject.memberId}`, label: 'Member' } : subject.episodeId ? { to: `/o/episode/${subject.episodeId}`, label: 'Case' } : { to: '/o/plan_form', label: 'Plan forms' };
  // Whose forms these are: the page opens from a task or a closing, where nothing else says it.
  const episode = useRecord('episode', subject.episodeId ?? undefined).data; const referral = useRecord('referral', subject.memberId || subject.episodeId ? undefined : subject.referralId ?? undefined).data;
  const memberId = subject.memberId ?? (episode?.member_id as string | undefined) ?? (referral?.member_id as string | undefined); const member = useRecord('member', memberId).data;
  const about = memberId ? <span className="pg-who"><MemberLink id={memberId} name={member?._name as string | undefined} /><MemberFacts id={memberId} />{episode && <span><Link to={`/o/episode/${String(episode.id)}`}>Case {String(episode.number)}</Link></span>}</span> : referral ? <span className="pg-who"><span>Referral {String(referral.number)}</span></span> : undefined;
  return <Page><Head title="Plan forms" back={back} about={about} />{!subject.memberId && !subject.referralId && !subject.episodeId ? <Nothing title="No case selected">Plan forms are opened from a referral, a member or a case.</Nothing> : <PlanFormsCard subject={subject} kinds={kinds.length ? kinds : undefined} title="" />}</Page>;
}
