// Every check made for one member, newest first, with what changed between one check and the next.
import { Alert, Button, Empty, Skeleton, Tag, Timeline, Typography } from 'antd';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMemberHistory } from './data';
import { errorText, methodLabel, statusMeta, StatusTag } from './shared';

export function MemberTimeline({ memberId, currentId, onOpen, limit }: { memberId: string; currentId?: string | null; onOpen?: (checkId: string) => void; limit?: number }) {
  const history = useMemberHistory(memberId);
  if (history.isLoading) return <Skeleton active paragraph={{ rows: 4 }} />;
  if (history.error) return <Alert type="error" showIcon title="Could not load the history" description={errorText(history.error, 'Please try again.')} action={<Button size="small" onClick={() => void history.refetch()}>Try again</Button>} />;
  const checks = (history.data?.checks ?? []).slice(0, limit ?? 100);
  if (!checks.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No eligibility checks yet for this member" />;
  return (
    <Timeline
      className="elig-timeline"
      items={checks.map((check) => {
        const meta = statusMeta(check.status);
        const changes = check.changes ?? [];
        return {
          key: check.id,
          icon: <span className={`elig-tl-dot elig-tone-${meta.tone}`} aria-hidden>{meta.icon}</span>,
          content: (
            <div className={`elig-tl-item${check.id === currentId ? ' elig-tl-current' : ''}${changes.length ? ' elig-tl-changed' : ''}`}>
              <div className="elig-tl-head">
                <StatusTag status={check.status} />
                <Typography.Text strong>{check.payer_name ?? 'Payer not recorded'}</Typography.Text>
                <Typography.Text type="secondary">for {formatDate(check.service_date)}</Typography.Text>
                {check.id === currentId && <Tag variant="filled" color="blue">Showing now</Tag>}
              </div>
              {(check.headline || check.reject_reason) && <div>{check.headline || check.reject_reason}</div>}
              {changes.length > 0 && (
                <ul className="elig-change-list elig-tl-changes">
                  {changes.map((change, i) => (
                    <li key={i} className={change.importance === 'important' ? 'elig-change elig-change-important' : 'elig-change'}>
                      <span>{change.message}</span>
                      {change.from && change.to && <Typography.Text type="secondary" className="elig-change-diff"><s>{change.from}</s> → <strong>{change.to}</strong></Typography.Text>}
                    </li>
                  ))}
                </ul>
              )}
              <div className="elig-tl-foot">
                <Typography.Text type="secondary">
                  {formatDateTime(check.run_at ?? check.created_at)} · {check.run_by_name ?? (check.run_by ? 'Someone no longer listed' : 'SupportSync (automatic)')} · {methodLabel(check.method)}
                </Typography.Text>
                {onOpen && check.id !== currentId && <Button type="link" size="small" onClick={() => onOpen(check.id)} aria-label={`Open check ${check.number}`}>Open {check.number}</Button>}
              </div>
            </div>
          ),
        };
      })}
    />
  );
}
