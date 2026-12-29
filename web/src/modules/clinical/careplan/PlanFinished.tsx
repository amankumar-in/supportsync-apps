// A care plan was sent for approval, approved or returned: what that means, the one step that usually comes next, and the other likely ones. Nobody is left on the document they just let go.
import { Button } from 'antd';
import { Link } from 'react-router';
import { memberAddress, memberWay } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { useWayBack } from '../../../lib/way-back';
import { Finished, type RowItem } from '../../../ui/Cards';
import { Back } from '../../../ui/Page';
import { useMemberEpisodes } from '../api';
import type { PlanView } from './data';
import { usePlanActs, usePlanRun, type PlanDone } from './PlanActs';

export function PlanFinished({ view, done, onRead, reload }: { view: PlanView; done: PlanDone; /** Back to the document. */ onRead: () => void; reload: () => void }) {
  const { plan, head } = view; const { can, personName } = useMeta(); const id = String(plan.member_id); const name = head.member ?? 'the member'; const back = useWayBack(memberWay(id, head.member ?? plan._labels?.member_id, 'care-plan'));
  const run = usePlanRun(reload); const { may, signature, open, sign, windows } = usePlanActs({ view, run, reload, onOpenPlan: () => undefined, onDone: () => undefined }); const about = `member=${id}&episode=${plan.episode_id}`;
  const waits = useMemberEpisodes(id).data?.find((e) => e.id === plan.episode_id); const contact = waits?.stage === 'closed' ? false : can('calendar_event.create');
  const reviewer = plan.reviewer_id ? personName(plan.reviewer_id) : head.reviewer; const sent = done.what === 'sent'; const approved = done.what === 'approved'; const toSign = done.what !== 'returned' && may.sign;
  const others: RowItem[] = [
    ...(approved && may.summary && !plan.summary_shared_at && toSign ? [{ key: 'give', icon: 'send' as const, title: `Give ${name} the plan`, note: 'A short summary for the member website', onClick: () => open('summary') }] : []),
    ...(approved && view.copy_id ? [{ key: 'send', icon: 'documents' as const, title: 'Send it to the health plan or the care team', note: 'From the approved copy (PDF)', to: `/o/document/${view.copy_id}` }] : []),
    ...(approved && done.tasks ? [{ key: 'tasks', icon: 'tasks' as const, title: done.tasks === 1 ? '1 task was made from the plan' : `${done.tasks} tasks were made from the plan`, to: memberAddress(id, 'tasks') }] : []),
    ...(done.what !== 'returned' && contact ? [{ key: 'visit', icon: 'calendar' as const, title: 'Book the next visit', to: `${memberAddress(id, 'visits')}&add=visit` }] : []),
    ...(done.what !== 'returned' && can('note.create') ? [{ key: 'note', icon: 'note' as const, title: 'Write note', to: `/notes/new?${about}` }] : []),
    ...(done.what !== 'sent' && can('review_item.view') ? [{ key: 'queue', icon: 'list' as const, title: 'What else waits for review', to: '/supervision' }] : []),
    { key: 'read', icon: 'file' as const, title: 'Read the plan', onClick: onRead },
  ];
  const next = toSign ? <Button type="primary" onClick={sign}>{signature.mayAsk ? 'Ask the member to sign' : 'Record the member’s signature'}</Button> : approved && may.summary && !plan.summary_shared_at ? <Button type="primary" onClick={() => open('summary')}>Send summary</Button> : undefined;
  return (
    <>
      <Back {...back} />
      <Finished title={sent ? 'Sent for approval' : approved ? 'Care plan approved' : `Returned to ${personName(plan.submitted_by ?? plan.author_id)}`} next={next} others={others} back={<Link to={back.to} replace>Back to {name}’s care plan</Link>}>
        {sent ? `${reviewer ?? 'A supervisor'} approves the plan or sends it back.${toSign ? ` Meanwhile ${name} can sign it.` : ''}` : approved ? `Version ${plan.version} is in effect.${toSign ? ` ${name} has not signed it yet.` : ''}` : 'They see your comment on the plan and can change it.'}
      </Finished>
      {windows}
    </>
  );
}
