// What to know before the session, each line with the record it comes from. Precedents: Abridge pre-visit summary, Epic chart review. Requirement: TELE-250.
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { act } from '../cards/data';
import { errorText } from './Ask';
import type { Brief as Data, BriefLine } from './api';

export function Brief({ memberId }: { memberId: string }) {
  const q = useQuery({ queryKey: ['session-brief', memberId], queryFn: () => act<Data>('get_session_brief', { member_id: memberId }), staleTime: 60_000 });
  if (q.isError) return <p>{errorText(q.error)}{!(q.error instanceof ApiError && (q.error.code === 'switched_off' || q.error.status < 500)) && <> <Button size="small" onClick={() => void q.refetch()}>Try again</Button></>}</p>; if (!q.data) return <Skeleton active paragraph={{ rows: 3 }} title={false} />;
  const row = (l: BriefLine, i: number) => <li key={i}>{l.text} <Link to={l.source.to}>{l.source.label}</Link></li>;
  return <div className="vv-brief">{q.data.items.length ? <ul>{q.data.items.map(row)}</ul> : <p className="vv-quiet">No information on file</p>}{q.data.ask.length > 0 && <><b>Topics for today</b><ul>{q.data.ask.map(row)}</ul></>}<small>As of {formatDateTime(q.data.made_at)}</small></div>;
}
