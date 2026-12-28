// Where a workflow step that says "prepare the plan's form" opens: the plan's forms for that referral, member or case, of the kinds the step names.
import { Link, useSearchParams } from 'react-router';
import { memberWay } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { useWayBack } from '../../lib/way-back';
import { Head, Nothing, Page, Panel } from '../../ui/Page';
import { MemberLink } from '../clinical/shared';
import { MemberFacts } from '../members/Head';
import { KIND } from './api';
import { PlanFormsCard } from './PlanFormsCard';

export function PlanFormsForPage() {
  const [params] = useSearchParams(); const { can } = useMeta(); const subject = { memberId: params.get('member'), referralId: params.get('referral'), episodeId: params.get('episode') }; const kinds = (params.get('kind') ?? '').split(',').filter((k) => k in KIND);
  // Whose forms these are: the page opens from a task or a closing, where nothing else says it.
  const episode = useRecord('episode', subject.episodeId ?? undefined).data; const referral = useRecord('referral', subject.memberId || subject.episodeId ? undefined : subject.referralId ?? undefined).data;
  const memberId = subject.memberId ?? (episode?.member_id as string | undefined) ?? (referral?.member_id as string | undefined); const member = useRecord('member', memberId).data;
  const back = useWayBack(subject.referralId ? { to: `/referrals/${subject.referralId}`, label: 'Referral' } : memberId && can('member.view') ? memberWay(memberId, member?._name as string | undefined, 'authorization') : subject.episodeId ? { to: `/o/episode/${subject.episodeId}`, label: 'Case' } : { to: '/o/plan_form', label: 'Plan forms' });
  const about = memberId ? <span className="pg-who"><MemberLink id={memberId} name={member?._name as string | undefined} /><MemberFacts id={memberId} />{episode && <span><Link to={`/o/episode/${String(episode.id)}`}>Case {String(episode.number)}</Link></span>}</span> : referral ? <span className="pg-who"><span>Referral {String(referral.number)}</span></span> : undefined;
  const none = !subject.memberId && !subject.referralId && !subject.episodeId;
  return <Page cards><Head title={kinds.length === 1 ? `${KIND[kinds[0]!]}: forms of the health plan` : 'Forms of the health plan'} back={back} about={about} />{none ? <Panel><Nothing title="No case selected">Plan forms are opened from a referral, a member or a case.</Nothing></Panel> : <PlanFormsCard subject={subject} kinds={kinds.length ? kinds : undefined} title="Forms" />}</Page>;
}
