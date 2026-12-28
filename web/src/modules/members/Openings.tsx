// Who opened this member's record: name, role, time and reason. Precedent: the access report on a chart in Epic.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Button, Pagination, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import { formatDateTime, formatNumber } from '../../lib/format';
import { DateInput } from '../../platform/FieldInput';
import { LeftOut } from '../../platform/LeftOut';
import { Rows } from '../../ui/Cards';
import { searchBox } from '../../ui/Choose';
import { Nothing, Notice, Status } from '../../ui/Page';
import '../../styles/member-papers.css';
import { act } from '../cards/data';
import { actionName, needsReason, ReasonToOpen } from '../setup/AuditTrail';

interface Opening { id: number; at: string; user_name: string; role: string | null; what: string | null; record: string | null; action: string; refused: boolean; emergency: boolean; reason: string | null }

export function Openings({ memberId }: { memberId: string }) {
  const [page, setPage] = useState(1); const [staff, setStaff] = useState<Array<{ id: string; name: string }>>([]);
  const [only, setOnly] = useState<{ user_id?: string; from?: string; to?: string }>({}); const narrow = (patch: typeof only) => { setPage(1); setOnly((v) => ({ ...v, ...patch })); };
  const q = useQuery({ queryKey: ['record-openings', memberId, page, only], retry: (n, e) => !(e instanceof ApiError) && n < 2, placeholderData: keepPreviousData, queryFn: async () => { const list = await act<{ openings: Opening[]; total: number; people: number; staff: Array<{ id: string; name: string }> }>('list_record_openings', { object: 'member', id: memberId, page, ...only }); if (page === 1) setStaff(list.staff); return list; } });
  if (needsReason(q.error)) return <ReasonToOpen onOpened={() => q.refetch()} />;
  const rows = q.data?.openings ?? []; const total = q.data?.total ?? 0; const narrowed = Object.values(only).some(Boolean);
  return (
    <div className="mpp-stack">
      <Notice of={[q.error && { tone: 'bad', title: (q.error as Error).message }]} />
      <LeftOut what="Restricted records are not listed here." />
      <div className="mpp-filters">
        <Select allowClear showSearch={searchBox(staff.length)} placeholder="Anybody" aria-label="Staff member" value={only.user_id} onChange={(v) => narrow({ user_id: v })} options={staff.map((p) => ({ value: p.id, label: p.name }))} />
        <DateInput aria-label="From" placeholder="From" allowClear value={only.from} onChange={(from) => narrow({ from: from ?? undefined })} />
        <DateInput aria-label="To" placeholder="To" allowClear value={only.to} onChange={(to) => narrow({ to: to ?? undefined })} />
      </div>
      {q.isPending ? <Skeleton active /> : !rows.length && !q.error ? <Nothing title={narrowed ? 'Nothing matches.' : 'Nobody opened this record yet.'} action={narrowed ? <Button onClick={() => { setPage(1); setOnly({}); }}>Clear filters</Button> : undefined} /> : (
        <Rows label="Who opened this record" items={rows.map((o) => ({
          key: String(o.id), face: o.user_name, title: <>{o.user_name}{o.role && <span className="mpp-kin">{o.role}</span>}</>,
          note: <>{[o.refused ? null : actionName(o.action), [o.what, o.record].filter(Boolean).join(': ')].filter(Boolean).join('. ')}{o.reason && <span className="mpp-line">Reason: {o.reason}</span>}</>,
          end: <>{o.refused && <Status tone="bad">Refused</Status>}{o.emergency && <Status tone="warn">Emergency access</Status>}<span className="mpp-line">{formatDateTime(o.at)}</span></>,
        }))} />
      )}
      {total > 0 && <div className="mpp-foot"><span className="l-quiet">{formatNumber(total)} {total === 1 ? 'entry' : 'entries'} by {q.data?.people ?? 0} {q.data?.people === 1 ? 'person' : 'people'}</span>{total > 50 && <Pagination size="small" current={page} pageSize={50} total={total} onChange={setPage} showSizeChanger={false} />}</div>}
    </div>
  );
}
