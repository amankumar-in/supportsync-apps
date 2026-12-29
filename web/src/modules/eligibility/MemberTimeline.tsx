// Every check made for one member, newest first: the day asked about, the result, who asked, and what changed.
import { Button, Skeleton } from 'antd';
import { formatDate } from '../../lib/format';
import { Rows } from '../../ui/Cards';
import { Nothing, Status } from '../../ui/Page';
import { useMemberHistory } from './data';
import { errorText, methodLabel, statusShort, statusTone } from './shared';

export function MemberTimeline({ memberId, without, onOpen, limit }: { memberId: string; /** The check that is open already. */ without?: string | null; onOpen?: (checkId: string) => void; limit?: number }) {
  const history = useMemberHistory(memberId); if (history.isLoading) return <Skeleton active paragraph={{ rows: 4 }} title={false} />;
  if (history.error) return <Nothing title="Checks could not be loaded" action={<Button size="small" onClick={() => void history.refetch()}>Try again</Button>}>{errorText(history.error, '')}</Nothing>;
  const checks = (history.data?.checks ?? []).filter((c) => c.id !== without).slice(0, limit ?? 100); if (!checks.length) return <p className="mm-line">{without ? 'No other checks.' : 'No checks yet. The payer’s answer shows here.'}</p>;
  return <Rows label="Checks" items={checks.map((c) => ({
    key: c.id, day: c.service_date?.slice(0, 10) ?? String(c.run_at ?? c.created_at).slice(0, 10), past: Boolean(c.replaced_by_id) || c.status !== 'active',
    title: c.payer_name ?? 'No payer',
    note: <>{(c.previous_check_id ? c.changes ?? [] : []).map((x, i) => <span key={i}>{x.message} </span>)}{[String(c.run_at ?? c.created_at).slice(0, 10) !== c.service_date?.slice(0, 10) && `Asked ${formatDate(c.run_at ?? c.created_at)}`, c.run_by_name ?? (c.run_by ? 'Former user' : c.scheduled_by !== null && c.scheduled_by !== undefined ? 'Scheduled check' : 'Automatic'), methodLabel(c.method)].filter(Boolean).join(', ')}</>,
    end: <Status tone={c.replaced_by_id ? 'none' : statusTone(c.status)}>{c.replaced_by_id ? `${statusShort(c.status)}, corrected` : statusShort(c.status)}</Status>,
    ...(onOpen ? { onClick: () => onOpen(c.id) } : {}),
  }))} />;
}
