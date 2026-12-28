// One list of notes, used by the notes page and the chart's Notes tab: member or date first, one status per row (lateness is
// part of the status), and on a phone each row is a block. Precedent: the signature list of behavioral health records.
import { Select, type TablePaginationConfig } from 'antd';
import dayjs from 'dayjs';
import type { ReactNode } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { searchBox } from '../../../ui/Choose';
import { Nothing, Status, type Tone } from '../../../ui/Page';
import { usePickLabel } from '../shared';
import { type NoteAging, type NoteRow, type UnsignedNote } from './data';
import '../../../styles/notes.css';

export interface NoteListRow {
  id: string; number: string; memberName: string; service_date: string; type: string; status: NoteRow['status']; authorName: string; late_entry?: boolean | null; sensitive?: boolean | null;
  returned_at?: string | null; frozen_at?: string | null; encounter_status?: string | null; aging?: NoteAging | null; waitingDays?: number | null; comment?: string | null;
}
export const rowFromNote = (n: NoteRow): NoteListRow => {
  const overdue = n.status === 'draft' && n.sign_due_at ? dayjs().diff(n.sign_due_at, 'day', true) : null;
  return {
    id: n.id, number: n.number, memberName: n._labels?.member_id ?? 'Member', service_date: n.service_date, type: n.type, status: n.status, authorName: n._labels?.author_id ?? '', late_entry: n.late_entry, sensitive: n.sensitive,
    returned_at: n.returned_at, frozen_at: (n as { frozen_at?: string | null }).frozen_at, encounter_status: n.encounter_status,
    aging: overdue !== null && overdue > 0 ? { bucket: 'overdue', hoursLeft: -overdue * 24, daysOverdue: Math.floor(overdue) } : null,
  };
};
export const rowFromUnsigned = (n: UnsignedNote & { frozen_at?: string | null; sensitive?: boolean | null; encounter_status?: string | null }): NoteListRow => ({
  id: n.id, number: n.number, memberName: `${n.last_name}, ${n.first_name}`, service_date: n.service_date, type: n.type, status: n.status, authorName: n.author_name, late_entry: n.late_entry, sensitive: n.sensitive,
  returned_at: n.returned_at, frozen_at: n.frozen_at, encounter_status: n.encounter_status, aging: n.aging, waitingDays: n.days_waiting_for_cosign, comment: n.status === 'draft' && n.returned_at ? n.return_comment : null,
});

/** How the note stands, in one tag: what needs doing first. */
export function standing(row: NoteListRow): [Tone, string] {
  if (row.status === 'draft') {
    if (row.frozen_at) return ['bad', 'Frozen'];
    if (row.returned_at) return ['warn', 'Returned'];
    if (row.aging?.bucket.startsWith('overdue')) return ['bad', row.aging.daysOverdue >= 1 ? `Overdue ${row.aging.daysOverdue} ${row.aging.daysOverdue === 1 ? 'day' : 'days'}` : 'Overdue'];
    if (row.aging?.bucket === 'due_soon') return ['warn', 'Due soon'];
    return ['none', 'Draft'];
  }
  if (row.status === 'pending_cosign') return ['info', row.waitingDays ? `To co-sign, ${row.waitingDays} ${row.waitingDays === 1 ? 'day' : 'days'}` : 'To co-sign'];
  if (row.status === 'signed') return ['good', 'Signed'];
  if (row.status === 'amended') return ['good', 'Amended'];
  if (row.status === 'entered_in_error') return ['bad', 'Entered in error'];
  return ['none', row.status === 'superseded' ? 'Superseded' : 'Closed, never signed'];
}

export function NoteList({ rows, loading, showMember = true, showAuthor = true, pagination, empty, onChange }: {
  rows: NoteListRow[]; loading?: boolean; showMember?: boolean; showAuthor?: boolean; pagination?: TablePaginationConfig | false; empty?: ReactNode; onChange?: (pagination: TablePaginationConfig) => void;
}) {
  const label = usePickLabel();
  if (!loading && !rows.length) return <>{empty ?? <Nothing title="No notes" />}</>;
  const more = (row: NoteListRow) => [row.number, row.late_entry ? 'Late entry' : '', row.sensitive ? 'Restricted' : '', row.encounter_status && row.encounter_status !== 'completed' ? label('encounter_status', row.encounter_status) : ''].filter(Boolean).join(' · ');
  return (
    <DataTable<NoteListRow> locale={{ emptyText: 'No notes' }} opens={{ to: (row) => `/notes/${row.id}` }} cards={['Status', 'Date of service', 'Type']}
      rowKey="id" size="middle" loading={loading} dataSource={rows} pagination={pagination ?? false} scroll={{ x: 'max-content' }} onChange={(p) => onChange?.(p)}
      columns={[
        { title: showMember ? 'Member' : 'Note', key: 'name', render: (_, row) => <div className="nt-name"><strong>{showMember ? row.memberName : label('note_type', row.type)}</strong><span>{more(row)}</span>{row.comment && <span className="nt-comment">{row.comment}</span>}</div> },
        { title: 'Date of service', key: 'date', render: (_: unknown, row: NoteListRow) => formatDate(row.service_date) },
        ...(showMember ? [{ title: 'Type', key: 'type', render: (_: unknown, row: NoteListRow) => label('note_type', row.type) }] : []),
        ...(showAuthor ? [{ title: 'Author', dataIndex: 'authorName', key: 'author' }] : []),
        { title: 'Status', key: 'status', render: (_: unknown, row: NoteListRow) => { const [tone, words] = standing(row); return <Status tone={tone}>{words}</Status>; } },
      ]}
    />
  );
}

/** Filter dropdowns for the toolbars above a list. */
export function PickFilter({ list, only, value, onChange, placeholder }: { list: string; /** Only these answers of the list. */ only?: string[]; value: string | null; onChange: (value: string | null) => void; placeholder: string }) {
  const { picklist } = useMeta(); const options = (picklist(list)?.options ?? []).filter((o) => o.active !== false && (!only || only.includes(o.value))).map((o) => ({ value: o.value, label: o.label }));
  return <Select className="cln-filter" allowClear showSearch={searchBox(options.length)} placeholder={placeholder} aria-label={placeholder} value={value ?? undefined} onChange={(v) => onChange(v ?? null)} options={options} />;
}
export function PersonFilter({ value, onChange, placeholder }: { value: string | null; onChange: (value: string | null) => void; placeholder: string }) {
  const { meta } = useMeta(); const options = meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }));
  return <Select className="cln-filter" allowClear showSearch={searchBox(options.length)} placeholder={placeholder} aria-label={placeholder} value={value ?? undefined} onChange={(v) => onChange(v ?? null)} options={options} />;
}
