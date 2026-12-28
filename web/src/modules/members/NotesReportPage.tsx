// The member's notes as a report (MEMB-031): narrowed by date of service, author and note type, then printed or exported.
// Precedent: the chart's "print notes" in Epic: one document, oldest first, with each note's words.
import { useQuery } from '@tanstack/react-query';
import { Button, Form } from 'antd';
import { useState } from 'react';
import { useParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { memberWay } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useWayBack } from '../../lib/way-back';
import { Icon } from '../../ui/Icon';
import { Back, Notice, Page, Panel } from '../../ui/Page';
import '../../styles/member-papers.css';
import { listRecords } from '../../lib/records';
import type { Filter, RecordRow } from '../../lib/types';
import { count } from '../eligibility/shared';
import { act } from '../cards/data';
import { NOT_IN_CHART } from '../clinical/notes/data';
import { PersonFilter, PickFilter } from '../clinical/notes/NoteList';
import { LoadError, PrintPage } from '../clinical/shared';
import { saveBytes } from '../documents/api';
import { DateInput } from '../../platform/FieldInput';
import { useChartPrint } from './print';
import '../../styles/clinical.css';
import '../../styles/members.css';

const LIMIT = 500;
const PARTS: Array<[string, string]> = [['narrative', 'Narrative'], ['member_response', 'Member response'], ['plan', 'Plan']];
const cell = (v: string) => { const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export function NotesReportPage() {
  const { id = '' } = useParams();
  const { option, personName } = useMeta();
  const [from, setFrom] = useState<string | null>(null); const [to, setTo] = useState<string | null>(null);
  const [type, setType] = useState<string | null>(null); const [author, setAuthor] = useState<string | null>(null);
  const filters: Filter[] = [
    { field: 'member_id', op: 'eq', value: id }, { field: 'status', op: 'not_in', value: NOT_IN_CHART },
    ...(type ? [{ field: 'type', op: 'eq' as const, value: type }] : []), ...(author ? [{ field: 'author_id', op: 'eq' as const, value: author }] : []),
    ...(from ? [{ field: 'service_date', op: 'gte' as const, value: from }] : []), ...(to ? [{ field: 'service_date', op: 'lte' as const, value: to }] : []),
  ];
  const member = useQuery({ queryKey: ['record', 'member', id, 'print'], queryFn: () => api<RecordRow>(`/api/o/member/${id}`) });
  const notes = useQuery({ queryKey: ['notes-report', id, filters], queryFn: () => listRecords('note', { filters, sort: [{ field: 'service_date', dir: 'asc' }], pageSize: LIMIT }), placeholderData: (before) => before });
  useChartPrint('member', id, 'notes'); const back = useWayBack(memberWay(id, member.data?._name as string | undefined, 'notes'));
  if (notes.error || member.error) return <LoadError page error={notes.error ?? member.error} onRetry={() => void notes.refetch()} />;
  if (!notes.data || !member.data) return <div className="ss-page" aria-busy="true" />;
  const rows = notes.data.records;
  const label = (list: string, value: unknown) => (value ? option(list, String(value))?.label ?? String(value) : '');
  const writer = (n: RecordRow) => personName(n.author_id as string) || '';
  const save = () => {
    const csv = [['Date of service', 'Note', 'Type', 'Author', 'Status', ...PARTS.map(([, l]) => l)], ...rows.map((n) => [formatDate(n.service_date as string), String(n.number), label('note_type', n.type), writer(n), label('note_status', n.status), ...PARTS.map(([k]) => String(n[k] ?? ''))])].map((r) => r.map(cell).join(',')).join('\r\n');
    void act('record_chart_print', { object: 'member', record_id: id, what: 'notes' }).catch(() => undefined);
    saveBytes(new TextEncoder().encode(`\uFEFF${csv}`).buffer as ArrayBuffer, 'text/csv', 'notes.csv');
  };
  return (
    <>
      <Back {...back} />
      <Page cards className="cl-no-print ap-choose"><Panel title="Which notes go on the paper" extra={<Button icon={<Icon name="download" />} onClick={save} disabled={!rows.length}>Export CSV</Button>}>
        <Form layout="vertical" className="mpp-paper">
          <Form.Item label="From"><DateInput value={from ?? undefined} onChange={(v) => setFrom((v as string | null) ?? null)} /></Form.Item>
          <Form.Item label="To"><DateInput value={to ?? undefined} onChange={(v) => setTo((v as string | null) ?? null)} /></Form.Item>
          <Form.Item label="Note type"><PickFilter list="note_type" placeholder="All types" value={type} onChange={setType} /></Form.Item>
          <Form.Item label="Author"><PersonFilter placeholder="Anyone" value={author} onChange={setAuthor} /></Form.Item>
        </Form>
        <Notice of={[notes.data.total > LIMIT && { tone: 'warn', title: `Only the first ${LIMIT} of ${notes.data.total} notes are shown. Narrow the date range.` }]} />
      </Panel></Page>
      <PrintPage title="Notes report" sub={<><span>{String(member.data._name ?? '')}</span><span>{String(member.data.number ?? '')}</span><span>{count(rows.length, 'note')}</span></>}>
        {rows.length ? rows.map((n) => (
          <section key={n.id} className="ap-note">
            <h2>{[formatDate(n.service_date as string), label('note_type', n.type), String(n.number)].join(' · ')}</h2>
            <p className="ap-note-by">{[writer(n), label('note_status', n.status)].filter(Boolean).join(' · ')}</p>
            {PARTS.filter(([k]) => n[k]).map(([k, l]) => <div key={k}><h3>{l}</h3><p className="l-any l-preline">{String(n[k])}</p></div>)}
            {!PARTS.some(([k]) => n[k]) && <p>This note has no narrative. Open the note for its form answers.</p>}
          </section>
        )) : <p>No notes</p>}
      </PrintPage>
    </>
  );
}
