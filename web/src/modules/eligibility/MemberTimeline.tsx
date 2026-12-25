// Every check made for one member, newest first: the result, the day asked about, who asked, and what changed.
import { Button, Skeleton } from 'antd';
import { formatDate, formatDateTime } from '../../lib/format';
import { Nothing, Status } from '../../ui/Page';
import { useMemberHistory } from './data';
import { errorText, methodLabel, statusShort, statusTone } from './shared';

export function MemberTimeline({ memberId, without, onOpen, limit }: { memberId: string; /** The check that is open already. */ without?: string | null; onOpen?: (checkId: string) => void; limit?: number }) {
  const history = useMemberHistory(memberId); if (history.isLoading) return <Skeleton active paragraph={{ rows: 4 }} title={false} />;
  if (history.error) return <Nothing title="Checks could not be loaded" action={<Button size="small" onClick={() => void history.refetch()}>Try again</Button>}>{errorText(history.error, '')}</Nothing>;
  const checks = (history.data?.checks ?? []).filter((c) => c.id !== without).slice(0, limit ?? 100); if (!checks.length) return <p className="elig-none">{without ? 'No other checks' : 'No checks'}</p>;
  // With one payer its name stands above already, and a check run on the day it asks about gives that day once.
  const manyPayers = new Set((history.data?.checks ?? []).map((c) => c.payer_name)).size > 1;
  const ran = (at: string, day: string | null) => (day && formatDateTime(at).startsWith(formatDate(day)) ? formatDateTime(at).slice(formatDate(day).length).replace(/^[\s,]+/, '') : formatDateTime(at));
  return (
    <ul className="elig-checks">
      {checks.map((c) => {
        const inside = <><span><Status tone={c.replaced_by_id ? 'none' : statusTone(c.status)}>{c.replaced_by_id ? `${statusShort(c.status)}, corrected` : statusShort(c.status)}</Status><b>{formatDate(c.service_date)}</b></span>{manyPayers && <span>{c.payer_name ?? 'No payer'}</span>}{(c.previous_check_id ? c.changes ?? [] : []).map((x, i) => <span key={i} className="elig-was">{x.message}</span>)}<small>{[ran(c.run_at ?? c.created_at, c.service_date), c.run_by_name ?? (c.run_by ? 'Former user' : c.scheduled_by !== null && c.scheduled_by !== undefined ? 'Scheduled check' : 'SupportSync (automatic)'), methodLabel(c.method)].join(' · ')}</small></>;
        return <li key={c.id}>{onOpen ? <button type="button" onClick={() => onOpen(c.id)} aria-label={`Check ${c.number}`}>{inside}</button> : <div>{inside}</div>}</li>;
      })}
    </ul>
  );
}
