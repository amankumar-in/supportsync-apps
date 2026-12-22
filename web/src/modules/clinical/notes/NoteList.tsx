// A list of notes: a table on wide screens, cards on a phone. Used by the notes page and the chart's Notes tab.
import { Grid, Select, type TablePaginationConfig } from 'antd';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Blank, PickTag } from '../shared';
import { agingText, formatMinutes, type NoteAging, type NoteRow, type UnsignedNote } from './data';
import { NoteTags } from './NoteParts';
import { DataTable } from '../../../platform/DataTable';

export interface NoteListRow {
  id: string; number: string; memberId: string; memberName: string; service_date: string; type: string; status: NoteRow['status']; authorName: string; late_entry?: boolean | null; sensitive?: boolean | null;
  returned_at?: string | null; encounter_status?: string | null; duration_minutes?: number | null; aging?: NoteAging | null; waitingDays?: number | null; preview?: string | null; extra?: ReactNode;
}
export const rowFromNote = (n: NoteRow): NoteListRow => ({
  id: n.id, number: n.number, memberId: n.member_id, memberName: n._labels?.member_id ?? 'Member', service_date: n.service_date, type: n.type, status: n.status, authorName: n._labels?.author_id ?? '', late_entry: n.late_entry, sensitive: n.sensitive,
  returned_at: n.returned_at, encounter_status: n.encounter_status, duration_minutes: n.duration_minutes, preview: n._masked?.includes('narrative') ? null : n.narrative,
});
export const rowFromUnsigned = (n: UnsignedNote): NoteListRow => ({
  id: n.id, number: n.number, memberId: n.member_id, memberName: `${n.last_name}, ${n.first_name}`, service_date: n.service_date, type: n.type, status: n.status, authorName: n.author_name, late_entry: n.late_entry, returned_at: n.returned_at,
  aging: n.aging, waitingDays: n.days_waiting_for_cosign, preview: n.status === 'draft' && n.returned_at ? n.return_comment : null,
});

function Due({ row }: { row: NoteListRow }) {
  if (row.status === 'pending_cosign' && row.waitingDays !== null && row.waitingDays !== undefined) return <span className={row.waitingDays >= 3 ? 'cln-aging-warn' : undefined}>{row.waitingDays === 0 ? 'Sent today' : `Pending ${row.waitingDays} day${row.waitingDays === 1 ? '' : 's'}`}</span>;
  const aging = agingText(row.aging);
  return aging ? <span className={`cln-aging-${aging.tone}`}>{aging.text}</span> : null;
}

export function NoteList({ rows, loading, showMember = true, showAuthor = true, showDue, pagination, empty, onChange }: {
  rows: NoteListRow[]; loading?: boolean; showMember?: boolean; showAuthor?: boolean; showDue?: boolean; pagination?: TablePaginationConfig | false; empty?: ReactNode; onChange?: (pagination: TablePaginationConfig) => void;
}) {
  const screens = Grid.useBreakpoint();
  const blank = empty ?? <Blank>No notes</Blank>;
  if (!screens.md) {
    return (
      <div className="cln-cards" aria-busy={loading}>
        {!rows.length && !loading && blank}
        {rows.map((row) => (
          <Link key={row.id} to={`/notes/${row.id}`} className="cln-card-row">
            <div className="cl-row-between"><strong>{showMember ? row.memberName : formatDate(row.service_date)}</strong><span className="cl-muted cl-small">{row.number}</span></div>
            <div className="cl-muted">{[showMember ? formatDate(row.service_date) : '', formatMinutes(row.duration_minutes), showAuthor ? row.authorName : ''].filter(Boolean).join(' · ')}</div>
            <div className="cln-tags"><PickTag list="note_type" value={row.type} /><NoteTags note={row} compact /></div>
            {showDue && <Due row={row} />}
            {row.preview && <div className="cln-preview">{row.preview}</div>}
          </Link>
        ))}
        {pagination && pagination.total !== undefined && pagination.total > rows.length && <div className="cl-muted cl-small">Showing {rows.length} of {pagination.total}</div>}
      </div>
    );
  }
  return (
    <div className="cl-table">
      <DataTable<NoteListRow> opens={{ to: (row) => `/notes/${row.id}` }}
        rowKey="id" size="middle" loading={loading} dataSource={rows} pagination={pagination ?? false} locale={{ emptyText: blank }} scroll={{ x: 'max-content' }} onChange={(p) => onChange?.(p)}
        columns={[
          { title: 'Note', key: 'note', render: (_, row) => <Link to={`/notes/${row.id}`} className="ss-row-link">{showMember ? row.memberName : row.number}</Link> },
          ...(showMember ? [{ title: 'Number', dataIndex: 'number', key: 'number' }] : []),
          { title: 'Date of service', key: 'date', render: (_: unknown, row: NoteListRow) => <span className="ss-num">{formatDate(row.service_date)}</span> },
          { title: 'Type', key: 'type', render: (_: unknown, row: NoteListRow) => <PickTag list="note_type" value={row.type} /> },
          ...(showAuthor ? [{ title: 'Author', dataIndex: 'authorName', key: 'author' }] : []),
          { title: 'Status', key: 'status', render: (_: unknown, row: NoteListRow) => <NoteTags note={row} compact /> },
          ...(showDue ? [{ title: 'Due', key: 'due', render: (_: unknown, row: NoteListRow) => <Due row={row} /> }] : []),
          ...(rows.some((r) => r.preview) ? [{ title: showDue ? 'Reviewer comment' : 'Narrative', key: 'preview', render: (_: unknown, row: NoteListRow) => <div className="cln-preview cln-preview-cell">{row.preview}</div> }] : []),
        ]}
      />
    </div>
  );
}

/** Filter dropdowns for the toolbars above a list. */
export function PickFilter({ list, value, onChange, placeholder }: { list: string; value: string | null; onChange: (value: string | null) => void; placeholder: string }) {
  const { picklist } = useMeta();
  return <Select className="cln-filter" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder={placeholder} aria-label={placeholder} value={value ?? undefined} onChange={(v) => onChange(v ?? null)} options={(picklist(list)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} />;
}
export function PersonFilter({ value, onChange, placeholder }: { value: string | null; onChange: (value: string | null) => void; placeholder: string }) {
  const { meta } = useMeta();
  return <Select className="cln-filter" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder={placeholder} aria-label={placeholder} value={value ?? undefined} onChange={(v) => onChange(v ?? null)} options={meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }))} />;
}
