// The list and the board of outgoing referrals, for the whole agency and on the member's record.
import { DndContext, KeyboardSensor, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { Button, Dropdown } from 'antd';
import { Link } from 'react-router';
import { agencyToday, dueWords, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { PicklistOption } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { useSize } from '../../../ui/size';
import { Count, Nothing, Status, type Tone } from '../../../ui/Page';
import { memberPath, usePickLabel } from '../shared';
import type { RefRow } from './data';

const TONE: Record<string, Tone> = { green: 'good', gold: 'warn', orange: 'warn', red: 'bad', blue: 'info', cyan: 'info' }; const pathOf = (id: string) => `/referrals-out/${id}`; const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
type Stands = { plan_tracked?: unknown; status?: unknown; loop_status?: unknown; sent_on?: unknown; closed_on?: unknown; authorization_decision_on?: unknown};
/** Where a referral stands, on whichever of the two paths it is. */
export function StateTag({ r }: { r: Stands | Record<string, unknown> }) {
  const { option } = useMeta(); if (r.plan_tracked === true && !r.sent_on) return <Status tone="none">Draft</Status>; if (r.plan_tracked === true && !r.loop_status) return <Status tone="info">Waiting for plan decision</Status>;
  const o = option(r.plan_tracked === true ? 'referral_loop_status' : 'referral_out_status', r.plan_tracked === true ? r.loop_status : r.status); return <Status tone={o?.closed ? 'none' : TONE[o?.color ?? ''] ?? 'none'}>{o?.label ?? 'Not recorded'}</Status>;
}
export function ReferralTable({ rows, loading, showMember = true, empty, view = 'open' }: { rows: RefRow[]; loading?: boolean; showMember?: boolean; empty: string; view?: 'open' | 'draft' | 'closed' }) {
  const label = usePickLabel(); const named = useSize() === 'phone' && showMember;
  return (
    <DataTable<RefRow> rowKey="id" opens={{ to: (r) => pathOf(r.id) }} loading={loading} dataSource={rows} scroll={{ x: 'max-content' }} pagination={{ pageSize: 25, hideOnSinglePage: true }} cards={named ? ['Status', 'Service'] : ['Status', 'Organization', 'Follow-up']}
      // On a phone a referral is named by its member; under the name the service and who it went to, and the follow-up day once it is late.
      when={named ? (r) => (r.follow_up_overdue && r.follow_up_date ? <span className="ss-due is-late">{dueWords(r.follow_up_date, agencyToday()).words}</span> : null) : undefined} locale={{ emptyText: <Nothing title={empty} /> }}
      columns={[
        ...(named ? [{ title: 'Member', key: 'm', render: (_: unknown, r: RefRow) => <b>{r.member_name || 'Member'}</b> }, { title: 'Service', key: 's', render: (_: unknown, r: RefRow) => [label('referral_out_service', r.service), r.organization_name].filter(Boolean).join(' · ') }] : [
          { title: 'Service', key: 's', render: (_: unknown, r: RefRow) => <><b>{label('referral_out_service', r.service)}</b><span className="bl-under">{[r.number, r.service_detail].filter(Boolean).join(', ')}</span></> },
          ...(showMember ? [{ title: 'Member', key: 'm', render: (_: unknown, r: RefRow) => <Link to={memberPath(r.member_id)}>{r.member_name || 'Open member'}</Link> }] : []),
          { title: 'Organization', dataIndex: 'organization_name' }]), { title: 'Status', key: 'st', render: (_, r) => <StateTag r={r} /> },
        ...(view !== 'draft' ? [{ title: 'Sent', dataIndex: 'sent_on', render: (v: string | null) => <span className="ss-keep">{v ? formatDate(v) : 'Not sent'}</span>, sorter: (a: RefRow, b: RefRow) => String(a.sent_on).localeCompare(String(b.sent_on)) }] : []),
        ...(view === 'open' ? [{ title: 'Last update', key: 'u', render: (_: unknown, r: RefRow) => (r.aging ? r.aging.stale ? <Status tone="warn">{`${days(r.aging.daysSinceUpdate)} ago`}</Status> : r.aging.daysSinceUpdate === 0 ? 'Today' : `${days(r.aging.daysSinceUpdate)} ago` : null), sorter: (a: RefRow, b: RefRow) => (a.aging?.daysSinceUpdate ?? 0) - (b.aging?.daysSinceUpdate ?? 0) },
          { title: 'Follow-up', key: 'f', render: (_: unknown, r: RefRow) => (!r.follow_up_date ? null : r.follow_up_overdue ? <Status tone="bad">{formatDate(r.follow_up_date)}</Status> : <span className="ss-keep">{formatDate(r.follow_up_date)}</span>), sorter: (a: RefRow, b: RefRow) => String(a.follow_up_date ?? '9').localeCompare(String(b.follow_up_date ?? '9')) }] : []),
        ...(view === 'closed' ? [{ title: 'Closed', dataIndex: 'closed_on', render: (v: string | null) => <span className="ss-keep">{formatDate(v)}</span>, sorter: (a: RefRow, b: RefRow) => String(a.closed_on).localeCompare(String(b.closed_on)) }, { title: 'Result', key: 'r', render: (_: unknown, r: RefRow) => (r.plan_tracked ? label('referral_loop_closure', r.closure_reason) : label('referral_out_outcome', r.outcome)) }] : []),
        { title: 'Owner', dataIndex: 'follow_up_owner_name' },
      ]} />
  );
}

type Move = (row: RefRow, status: string) => void; const at = (r: RefRow) => (r.plan_tracked ? r.loop_status ?? 'waiting' : r.status);
function BoardCard({ row, canEdit, columns, onMove }: { row: RefRow; canEdit: boolean; columns: PicklistOption[]; onMove: Move }) {
  const label = usePickLabel(); const moves = canEdit && !row.closed_on && !row.draft && !row.waiting_for_plan_decision; const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: row.id, disabled: !moves });
  return (
    <div ref={setNodeRef} className={`cr-card${isDragging ? ' is-dragging' : ''}`} {...(moves ? { ...listeners, ...attributes } : {})} aria-roledescription={moves ? 'Referral card' : undefined}>
      <div className="cr-card-top"><Link to={pathOf(row.id)} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>{label('referral_out_service', row.service)}</Link>
        {moves && <Dropdown trigger={['click']} menu={{ items: columns.filter((c) => c.value !== at(row) && !['waiting', 'draft'].includes(c.value)).map((c) => ({ key: c.value, label: c.label, onClick: () => onMove(row, c.value) })) }}><Button type="text" size="small" icon={<Icon name="more" />} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} aria-label={`Change status of ${row.number ?? 'referral'}`} /></Dropdown>}</div>
      <span>{row.member_name}</span><small>{row.organization_name}</small>
      {(row.follow_up_overdue || row.aging?.stale) && <span className="cr-card-tags">{row.follow_up_overdue && <Status tone="bad">Follow-up overdue</Status>}{row.aging?.stale && <Status tone="warn">{`No response for ${days(row.aging.daysSinceUpdate)}`}</Status>}</span>}
    </div>
  );
}
function BoardColumn({ column, rows, ...rest }: { column: PicklistOption; rows: RefRow[]; canEdit: boolean; columns: PicklistOption[]; onMove: Move }) {
  const { setNodeRef, isOver } = useDroppable({ id: column.value });
  return <section ref={setNodeRef} className={`cr-column${isOver ? ' is-over' : ''}`} aria-label={`${column.label}: ${rows.length}`}><h2>{column.label}<Count n={rows.length} /></h2>{rows.map((r) => <BoardCard key={r.id} row={r} {...rest} />)}</section>;
}
/** One column for each status of one path. Dropping a card, or its menu, opens the status dialog with that status chosen. */
export function ReferralBoard({ rows, tracked, canEdit, onMove }: { rows: RefRow[]; tracked: boolean; canEdit: boolean; onMove: Move }) {
  const { picklist } = useMeta(); const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor)); const list = (picklist(tracked ? 'referral_loop_status' : 'referral_out_status')?.options ?? []).filter((o) => o.active !== false || rows.some((r) => at(r) === o.value));
  const columns: PicklistOption[] = [...(tracked ? [{ value: 'waiting', label: 'Waiting for plan decision' }] : []), ...list];
  const end = (e: DragEndEvent) => { const row = rows.find((r) => r.id === e.active.id); const to = e.over?.id as string | undefined; if (row && to && to !== at(row) && !['waiting', 'draft'].includes(to)) onMove(row, to); };
  return <DndContext sensors={sensors} onDragEnd={end}><div className="cr-board">{columns.map((c) => <BoardColumn key={c.value} column={c} columns={columns} canEdit={canEdit} onMove={onMove} rows={rows.filter((r) => at(r) === c.value)} />)}</div></DndContext>;
}
