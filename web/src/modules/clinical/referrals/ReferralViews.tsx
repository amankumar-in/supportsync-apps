// The table and the board used by the referrals page and the member's referrals tab.
import { DndContext, KeyboardSensor, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { ClockCircleOutlined, DownOutlined } from '@ant-design/icons';
import { Badge, Button, Dropdown, Tag, Tooltip } from 'antd';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Blank, memberPath, PickTag, usePickLabel } from '../shared';
import { LOOP_STATUSES, type LoopStatus, type RefRow } from './data';
import { DataTable } from '../../../platform/DataTable';

function AgeText({ row, staleDays }: { row: RefRow; staleDays?: number }) {
  if (!row.aging) return <span className="ss-empty">—</span>;
  return (
    <span className="ss-num">
      {row.aging.ageDays} {row.aging.ageDays === 1 ? 'day' : 'days'}
      {row.aging.stale && <Tooltip title={`No update for ${row.aging.daysSinceUpdate} ${row.aging.daysSinceUpdate === 1 ? 'day' : 'days'}${staleDays ? ` (limit ${staleDays})` : ''}`}><Tag color="orange" variant="outlined" className="clc-tag-gap">Stale</Tag></Tooltip>}
    </span>
  );
}
function FollowUpText({ row }: { row: RefRow }) {
  if (!row.open) return <span className="ss-empty">Closed</span>;
  if (!row.follow_up_date) return <span className="ss-empty">—</span>;
  return <span className={row.follow_up_overdue ? 'clc-late' : undefined}>{row.follow_up_overdue && <ClockCircleOutlined aria-hidden />} <span className="ss-num">{formatDate(row.follow_up_date)}</span>{row.follow_up_overdue ? ' (overdue)' : ''}</span>;
}

export function ReferralTable({ rows, loading, onOpen, showMember = true, staleDays, empty }: { rows: RefRow[]; loading?: boolean; onOpen: (id: string) => void; showMember?: boolean; staleDays?: number; empty: React.ReactNode }) {
  const label = usePickLabel();
  return (
    <div className="cl-table">
      <DataTable<RefRow> opens={{ run: (row) => onOpen(row.id), to: (row) => `/o/referral_out/${row.id}` }}
        rowKey="id" size="middle" loading={loading} dataSource={rows} scroll={{ x: showMember ? 1080 : 900 }} pagination={rows.length > 25 ? { pageSize: 25, showSizeChanger: false } : false}
        locale={{ emptyText: <Blank>{empty}</Blank> }}
        columns={[
          { title: 'Service', key: 'number', width: 190, render: (_, r) => <span><Link className="ss-row-link" to={`/o/referral_out/${r.id}`} onClick={(e) => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); onOpen(r.id); } }}>{label('referral_out_service', r.service)}</Link><div className="cl-muted cl-small">{r.number}{r.service_detail ? ` · ${r.service_detail}` : ''}</div></span> },
          ...(showMember ? [{ title: 'Member', key: 'member', render: (_: unknown, r: RefRow) => <Link to={memberPath(r.member_id)}>{r.member_name || 'Open member'}</Link> }] : []),
          { title: 'Organization', dataIndex: 'organization_name' },
          { title: 'Date sent', dataIndex: 'sent_on', width: 120, render: (v: string | null) => <span className="ss-num">{formatDate(v)}</span>, sorter: (a, b) => String(a.sent_on).localeCompare(String(b.sent_on)) },
          { title: 'Status', key: 'status', width: 190, render: (_, r) => <span><PickTag list="referral_loop_status" value={r.loop_status} />{r.outcome ? <PickTag list="referral_out_outcome" value={r.outcome} /> : null}{r.waiting_for_plan_decision && r.open ? <div className="cl-muted cl-small">Pending plan decision</div> : null}</span> },
          { title: 'Age', key: 'age', width: 170, render: (_, r) => (r.open ? <AgeText row={r} staleDays={staleDays} /> : <span className="cl-muted">Closed {formatDate(r.closed_on)}</span>), sorter: (a, b) => (a.aging?.ageDays ?? 0) - (b.aging?.ageDays ?? 0) },
          { title: 'Follow-up', key: 'follow', width: 180, render: (_, r) => <FollowUpText row={r} />, sorter: (a, b) => String(a.follow_up_date ?? '9').localeCompare(String(b.follow_up_date ?? '9')) },
          { title: 'Owner', dataIndex: 'follow_up_owner_name', width: 150 },
        ]}
      />
    </div>
  );
}

function BoardCard({ row, canEdit, onOpen, onMove }: { row: RefRow; canEdit: boolean; onOpen: (id: string) => void; onMove: (row: RefRow, status: LoopStatus) => void }) {
  const { picklist } = useMeta();
  const label = usePickLabel();
  const draggable = canEdit && row.open && !row.waiting_for_plan_decision;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: row.id, disabled: !draggable });
  const options = (picklist('referral_loop_status')?.options ?? []).filter((o) => o.value !== row.loop_status && (LOOP_STATUSES as readonly string[]).includes(o.value));
  return (
    <div ref={setNodeRef} className={`clc-ref-card${draggable ? ' clc-ref-card-drag' : ''}${isDragging ? ' clc-ref-card-dragging' : ''}${row.follow_up_overdue ? ' clc-ref-card-late' : ''}`} {...(draggable ? listeners : {})} {...(draggable ? attributes : {})} aria-roledescription={draggable ? 'Referral card' : undefined}>
      <Button type="link" className="clc-ref-card-title" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} onClick={() => onOpen(row.id)}>{label('referral_out_service', row.service)}</Button>
      <div>{row.member_name}</div>
      <div className="clc-ref-card-meta"><span>{row.organization_name}</span><span>{row.number}</span></div>
      <div className="clc-ref-card-meta">
        {row.open ? <span>{row.aging ? `${row.aging.ageDays} ${row.aging.ageDays === 1 ? 'day' : 'days'}` : `Sent ${formatDate(row.sent_on)}`}</span> : <span>Closed {formatDate(row.closed_on)}</span>}
        {row.open && row.follow_up_date && <span className={row.follow_up_overdue ? 'clc-late' : undefined}>Follow-up {formatDate(row.follow_up_date)}</span>}
      </div>
      {row.open && (row.aging?.stale || row.waiting_for_plan_decision) && <div>{row.aging?.stale && <Tag color="orange" variant="outlined">Stale</Tag>}{row.waiting_for_plan_decision && <Tag variant="outlined">Pending plan decision</Tag>}</div>}
      {draggable && (
        <div className="clc-ref-card-foot">
          <Dropdown trigger={['click']} menu={{ items: options.map((o) => ({ key: o.value, label: o.label, onClick: () => onMove(row, o.value as LoopStatus) })) }}>
            <Button size="small" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} aria-label={`Change status of ${row.number ?? 'referral'}`}>Status <DownOutlined /></Button>
          </Dropdown>
        </div>
      )}
    </div>
  );
}
function BoardColumn({ status, title, rows, canEdit, onOpen, onMove }: { status: LoopStatus; title: string; rows: RefRow[]; canEdit: boolean; onOpen: (id: string) => void; onMove: (row: RefRow, status: LoopStatus) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <section ref={setNodeRef} className={`clc-column${isOver ? ' clc-column-over' : ''}`} aria-label={`${title}: ${rows.length}`}>
      <div className="clc-column-head"><span>{title}</span><Badge count={rows.length} showZero color="var(--ant-color-text-quaternary)" /></div>
      <div className="clc-column-cards">
        {rows.length === 0 ? <div className="clc-column-empty">{status === 'loop_closed' ? 'None' : 'None'}</div> : rows.map((row) => <BoardCard key={row.id} row={row} canEdit={canEdit} onOpen={onOpen} onMove={onMove} />)}
      </div>
    </section>
  );
}

/** One column per referral status. Dropping a card on a column (or using its Move button) opens the status dialog. */
export function ReferralBoard({ rows, canEdit, onOpen, onMove }: { rows: RefRow[]; canEdit: boolean; onOpen: (id: string) => void; onMove: (row: RefRow, status: LoopStatus) => void }) {
  const { picklist } = useMeta();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));
  const titles = new Map((picklist('referral_loop_status')?.options ?? []).map((o) => [o.value, o.label]));
  const onDragEnd = (event: DragEndEvent) => {
    const row = rows.find((r) => r.id === event.active.id);
    const target = event.over?.id as LoopStatus | undefined;
    if (row && target && target !== row.loop_status) onMove(row, target);
  };
  return (
    <DndContext sensors={sensors} onDragEnd={onDragEnd}>
      <div className="clc-board">
        {LOOP_STATUSES.map((status) => <BoardColumn key={status} status={status} title={titles.get(status) ?? status} rows={rows.filter((r) => r.loop_status === status && (status === 'loop_closed' || r.open))} canEdit={canEdit} onOpen={onOpen} onMove={onMove} />)}
      </div>
    </DndContext>
  );
}
