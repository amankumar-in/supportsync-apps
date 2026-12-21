// One transition: who owns it and whether they have seen it, its follow-up tasks, the care plan to review, and, where
// the change may end ECM with this agency, the state's rule shown as information for a person's decision.
import { Alert, App, Button, Drawer, Skeleton, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecord } from '../../../lib/records';
import { cPost, errorText, useClinical, useRefreshClinical } from '../api';
import { Facts, LoadError, MemberLink, PickTag } from '../shared';

interface Guide {
  endsEcm: boolean; information: string[];
  tasks: Array<{ id: string; subject: string; status: string; due_date: string | null; assignee: string | null }>;
  acknowledgment: { hours: number; due_at: string | null; acknowledged_at: string | null; late: boolean; escalated_at: string | null };
  carePlan: { id: string; number: string; version: number; status: string } | null; episodeId: string | null; canTakeOver: boolean;
}

export function TransitionDrawer({ id, onClose, onFollowUp }: { id: string | null; onClose: () => void; onFollowUp?: () => void }) {
  const { can, personName } = useMeta();
  const { message } = App.useApp();
  const refresh = useRefreshClinical();
  const record = useRecord('transition_event', id ?? undefined);
  const guide = useClinical<Guide>(['transition-guide', id], id ? `/transitions/${id}/guide` : null);
  const [busy, setBusy] = useState<string | null>(null);
  const t = record.data;
  const g = guide.data;
  const canEdit = can('transition_event.edit');
  const run = async (key: string, work: () => Promise<unknown>, said: string) => {
    setBusy(key);
    try { await work(); message.success(said); refresh(); void record.refetch(); void guide.refetch(); }
    catch (e) { message.error(errorText(e)); }
    finally { setBusy(null); }
  };
  const open = g?.tasks.filter((x) => !['done', 'cancelled'].includes(x.status)) ?? [];

  return (
    <Drawer open={Boolean(id)} onClose={onClose} size="large" destroyOnHidden title={t ? <span className="cl-row">{String(t.number)} <PickTag list="transition_type" value={String(t.type)} /></span> : 'Transition'}>
      {record.isLoading && <Skeleton active paragraph={{ rows: 8 }} />}
      {!record.isLoading && (record.error || !t) && <LoadError error={record.error} onRetry={() => void record.refetch()} />}
      {t && (
        <div className="cl-stack">
          {g?.endsEcm && (
            <Alert
              type="warning" showIcon title={String(t.type) === 'death' ? 'The member has died' : 'This change may end ECM with this agency'}
              description={<><ul className="clc-unknown">{g.information.map((line) => <li key={line}>{line}</li>)}</ul>{g.episodeId && <Link to={`/o/episode/${g.episodeId}`}>Open the case to start closing</Link>}</>}
            />
          )}
          {g && !g.acknowledgment.acknowledged_at && (
            <Alert
              type={g.acknowledgment.late ? 'error' : 'info'} showIcon
              title={g.acknowledgment.late ? 'Not acknowledged in time' : 'Waiting for the owner to acknowledge'}
              description={`${g.acknowledgment.due_at ? `Due by ${formatDateTime(g.acknowledgment.due_at)}. ` : ''}${g.acknowledgment.escalated_at ? `Escalated to the backup and the supervisors ${formatDateTime(g.acknowledgment.escalated_at)}. ` : `If nobody acknowledges it within ${g.acknowledgment.hours} hours it goes to the backup and the supervisors. `}This time is your agency’s setting.`}
              action={canEdit ? <Button size="small" loading={busy === 'ack'} onClick={() => void run('ack', () => cPost(`/transitions/${t.id}/acknowledge`), 'Acknowledged')}>Acknowledge</Button> : undefined}
            />
          )}
          <Facts columns={2} items={[
            { label: 'Member', value: <MemberLink id={String(t.member_id)} name={String(t._labels?.member_id ?? '')} /> },
            { label: 'When', value: `${formatDate(t.admit_date as string | null) || 'Date not recorded'}${t.discharge_date ? ` to ${formatDate(t.discharge_date as string)}` : ''}` },
            { label: 'Where', value: (t.facility as string | null) || '—' },
            { label: 'How we learned of it', value: <><PickTag list="transition_source" value={String(t.source ?? '')} />{t.source_detail ? ` ${String(t.source_detail)}` : ''}</> },
            { label: 'Owner', value: t.owner_user_id ? personName(String(t.owner_user_id)) : <Tag color="gold" variant="filled">No owner</Tag> },
            { label: 'Backup', value: t.backup_user_id ? personName(String(t.backup_user_id)) : 'None named' },
            { label: 'Acknowledged', value: t.acknowledged_at ? `${formatDateTime(String(t.acknowledged_at))}${t.acknowledged_by ? ` by ${personName(String(t.acknowledged_by))}` : ''}` : 'Not yet' },
            ...(t.taken_over_from ? [{ label: 'Taken over from', value: personName(String(t.taken_over_from)) }] : []),
            ...(t.follow_up_due ? [{ label: 'Follow-up contact', value: t.follow_up_done_on ? `Done ${formatDate(String(t.follow_up_done_on))}` : `Due ${formatDate(String(t.follow_up_due))}` }] : []),
          ]} />
          <div className="cl-row">
            {g?.canTakeOver && <Button loading={busy === 'take'} onClick={() => void run('take', () => cPost(`/transitions/${t.id}/take-over`), 'It is yours now, with its open tasks')}>Take it over</Button>}
            {canEdit && !t.follow_up_done_on && onFollowUp && <Button type="primary" onClick={onFollowUp}>Record the follow-up contact</Button>}
            <Link to={`/o/transition_event/${String(t.id)}`}>Details and change history</Link>
          </div>

          <section aria-label="Follow-up tasks">
            <Typography.Title level={5} className="clc-section-title">Follow-up tasks</Typography.Title>
            {guide.isLoading ? <Skeleton active paragraph={{ rows: 2 }} title={false} /> : !g?.tasks.length
              ? <Typography.Text type="secondary">No tasks were made for this transition.</Typography.Text>
              : (
                <ul className="clc-duties">
                  {g.tasks.map((task) => (
                    <li key={task.id}>
                      <Tag color={task.status === 'done' ? 'green' : task.status === 'cancelled' ? 'default' : 'blue'} variant="filled">{task.status === 'done' ? 'Done' : task.status === 'cancelled' ? 'Cancelled' : 'Open'}</Tag>
                      <span><Link to={`/tasks?task=${task.id}`}>{task.subject}</Link><br /><Typography.Text type="secondary">{task.assignee ?? 'Nobody'}{task.due_date ? ` · due ${formatDate(task.due_date)}` : ''}</Typography.Text></span>
                    </li>
                  ))}
                </ul>
              )}
            {open.length > 0 && <Typography.Paragraph type="secondary" className="cl-small">These come from your agency’s template for this kind of transition. The backup watches each one.</Typography.Paragraph>}
          </section>

          {!g?.endsEcm && (
            <section aria-label="Care plan">
              <Typography.Title level={5} className="clc-section-title">Care plan</Typography.Title>
              {g?.carePlan
                ? <Typography.Paragraph>A transition is a reason to review the care plan with the member. <Link to={`/care-plans/${g.carePlan.id}`}>Open care plan {g.carePlan.number}, version {g.carePlan.version}</Link> and start a new version there if goals or services change. Signed versions stay as they are.</Typography.Paragraph>
                : <Typography.Paragraph type="secondary">There is no care plan on this case yet.</Typography.Paragraph>}
            </section>
          )}
        </div>
      )}
    </Drawer>
  );
}
