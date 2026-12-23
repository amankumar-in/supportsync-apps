// Every check made for one member, newest first: the result, the day asked about, who asked, and what changed.
import { Button, Skeleton } from 'antd';
import { formatDate, formatDateTime } from '../../lib/format';
import { Nothing, Status } from '../../ui/Page';
import { useMemberHistory } from './data';
import { errorText, methodLabel, statusShort, statusTone } from './shared';

export function MemberTimeline({ memberId, currentId, onOpen, limit }: { memberId: string; currentId?: string | null; onOpen?: (checkId: string) => void; limit?: number }) {
  const history = useMemberHistory(memberId); if (history.isLoading) return <Skeleton active paragraph={{ rows: 4 }} title={false} />;
  if (history.error) return <Nothing title="Checks could not be loaded" action={<Button size="small" onClick={() => void history.refetch()}>Try again</Button>}>{errorText(history.error, '')}</Nothing>;
  const checks = (history.data?.checks ?? []).slice(0, limit ?? 100); if (!checks.length) return <p className="elig-none">No checks</p>;
  return (
    <ul className="elig-checks">
      {checks.map((c) => {
        const inside = <><span><Status tone={c.replaced_by_id ? 'none' : statusTone(c.status)}>{c.replaced_by_id ? `${statusShort(c.status)}, corrected` : statusShort(c.status)}</Status><b>{formatDate(c.service_date)}</b></span><span>{c.payer_name ?? 'No payer'}</span>{(c.previous_check_id ? c.changes ?? [] : []).map((x, i) => <span key={i} className="elig-was">{x.message}</span>)}<small>{[formatDateTime(c.run_at ?? c.created_at), c.run_by_name ?? (c.run_by ? 'Former user' : 'SupportSync (automatic)'), methodLabel(c.method)].join(' · ')}</small></>;
        return <li key={c.id} className={c.id === currentId ? 'is-here' : undefined}>{onOpen && c.id !== currentId ? <button type="button" onClick={() => onOpen(c.id)} aria-label={`Check ${c.number}`}>{inside}</button> : <div aria-current={c.id === currentId ? 'true' : undefined}>{inside}</div>}</li>;
      })}
    </ul>
  );
}
