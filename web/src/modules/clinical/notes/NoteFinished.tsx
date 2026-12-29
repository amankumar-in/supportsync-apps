// A note was signed, co-signed or returned: what that means and what usually comes next, so that nobody is left on the page they just closed. A next draft of the same member comes first.
import { Button } from 'antd';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { memberAddress, memberWay } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import { useWayBack } from '../../../lib/way-back';
import { Finished, type RowItem } from '../../../ui/Cards';
import { Back } from '../../../ui/Page';
import type { NoteRow, NoteView } from './data';

export interface NoteDone { what: 'signed' | 'cosigned' | 'returned'; /** Who co-signs now, where somebody has to. */ cosigner?: string | null; waits?: boolean; /** Next steps that became tasks. */ steps?: number }

export function NoteFinished({ view, done, onRead }: { view: NoteView; done: NoteDone; onRead: () => void }) {
  const { note, head } = view; const { can, meta, personName } = useMeta(); const id = note.member_id ? String(note.member_id) : null; const called = head.member ?? note._labels?.member_id ?? null; const name = called ?? 'the member';
  const back = useWayBack(id ? memberWay(id, called, 'notes') : { to: '/notes', label: 'Notes' }); const mine = done.what === 'signed';
  // The next piece of the same work: another draft of this person for the author, another note to co-sign for the supervisor.
  const more = useRecords('note', { filters: mine ? [{ field: 'member_id', op: 'eq', value: id }, { field: 'status', op: 'eq', value: 'draft' }, { field: 'author_id', op: 'eq', value: meta.user.id }] : [{ field: 'status', op: 'eq', value: 'pending_cosign' }, { field: 'cosigner_id', op: 'eq', value: meta.user.id }], sort: [{ field: 'service_date', dir: 'asc' }], pageSize: 5 }, !mine || Boolean(id));
  const next = ((more.data?.records ?? []) as NoteRow[]).find((n) => n.id !== note.id); const about = `member=${id}${note.episode_id ? `&episode=${note.episode_id}` : ''}`; const visit = id && mine && can('calendar_event.create') ? `${memberAddress(id, 'visits')}&add=visit` : null;
  const others: RowItem[] = [
    ...(id && mine && can('care_plan.view') ? [{ key: 'plan', icon: 'target' as const, title: 'Update the care plan', note: note.goal_links?.length ? 'The progress you wrote is on its goals' : 'Record how far the goals are', to: memberAddress(id, 'care-plan') }] : []),
    ...(visit && next ? [{ key: 'visit', icon: 'calendar' as const, title: 'Book the next visit', to: visit }] : []),
    ...(id && mine && can('outreach_attempt.create') ? [{ key: 'contact', icon: 'phone' as const, title: 'Add another note or contact', to: `${memberAddress(id, 'notes')}&contact=1` }] : []),
    ...(id && done.steps ? [{ key: 'tasks', icon: 'tasks' as const, title: done.steps === 1 ? '1 task was made from the next steps' : `${done.steps} tasks were made from the next steps`, to: memberAddress(id, 'tasks') }] : id && mine && can('task.create') ? [{ key: 'task', icon: 'tasks' as const, title: 'Add a task', to: `${memberAddress(id, 'tasks')}&add=task` }] : []),
    ...(id && mine && can('note.create') && !can('outreach_attempt.create') ? [{ key: 'note', icon: 'note' as const, title: 'Write another note', to: `/notes/new?${about}` }] : []),
    { key: 'read', icon: 'file' as const, title: mine ? 'Read the signed note' : 'Read the note', onClick: onRead },
  ];
  const step = next ? <Link to={`/notes/${next.id}`}><Button type="primary">{mine ? `Finish the note of ${formatDate(next.service_date)}` : 'Co-sign the next note'}</Button></Link> : visit ? <Link to={visit}><Button type="primary">Book the next visit</Button></Link> : undefined;
  return (
    <>
      <Back {...back} />
      <Finished title={{ signed: 'Note signed', cosigned: 'Note co-signed', returned: `Returned to ${personName(note.author_id)}`}[done.what]} next={step} others={others} back={<Link to={back.to} replace>{id ? `Back to ${name}’s notes` : 'Back to Notes'}</Link>}>
        {done.what === 'signed' ? (done.waits ? `${done.cosigner ?? 'A supervisor'} co-signs it or sends it back. Until then it is not billed and not in reports.` : `The note of ${formatDate(note.service_date)} is locked. Later changes are added below it.`) : done.what === 'cosigned' ? `The note of ${formatDate(note.service_date)} is final.` : 'They see your comment on the note and can change it.'}
      </Finished>
    </>
  );
}
