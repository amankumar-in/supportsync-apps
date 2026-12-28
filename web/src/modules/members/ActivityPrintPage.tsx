// The activity of a record for paper or a file: choose the kinds and the dates, then print or export.
import { useQuery } from '@tanstack/react-query';
import { Button, Checkbox, Form } from 'antd';
import { useState } from 'react';
import { useParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { memberWay } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useWayBack } from '../../lib/way-back';
import { Icon } from '../../ui/Icon';
import { Back, Page, Panel } from '../../ui/Page';
import '../../styles/member-papers.css';
import type { RecordRow } from '../../lib/types';
import { DateInput } from '../../platform/FieldInput';
import { LoadError, PrintPage } from '../clinical/shared';
import { saveBytes } from '../documents/api';
import { act } from '../cards/data';
import { useChartPrint } from './print';

interface Entry { id: string; type: string; subject: string | null; body: string | null; occurred_at: string; user_name: string | null; meta: Record<string, unknown> }
const KINDS: Array<[string, string]> = [['note', 'Notes'], ['call', 'Calls'], ['email', 'Emails'], ['sms', 'Texts'], ['meeting', 'Meetings'], ['related', 'Record events']];
const ONE: Record<string, string> = { note: 'Note', call: 'Call', email: 'Email', sms: 'Text', meeting: 'Meeting', related: 'Record event', stage_change: 'Status change' };
const cell = (v: string) => { const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export function ActivityPrintPage() {
  const { object = '', id } = useParams();
  const { object: defOf, option } = useMeta();
  const [kinds, setKinds] = useState(['note', 'call', 'email', 'sms', 'meeting']); const [from, setFrom] = useState<string | null>(null); const [to, setTo] = useState<string | null>(null);
  const record = useQuery({ queryKey: ['record', object, id, 'print'], queryFn: () => api<RecordRow>(`/api/o/${object}/${id}`) });
  const { data, error, refetch } = useQuery({ queryKey: ['activity', object, id, 'print'], queryFn: () => api<{ entries: Entry[] }>(`/api/o/${object}/${id}/activity`) });
  useChartPrint(object, id, 'activity'); const called = String(record.data?._name ?? defOf(object)?.label ?? 'Record'); const back = useWayBack(object === 'member' ? memberWay(String(id), called, 'story') : { to: `/o/${object}/${id}`, label: called });
  if (error || record.error) return <LoadError page error={error ?? record.error} onRetry={() => void refetch()} />;
  if (!data || !record.data) return <div className="ss-page" aria-busy="true" />;
  const text = (e: Entry) => [e.meta?.outcome ? option('outreach_outcome', e.meta.outcome)?.label ?? String(e.meta.outcome) : '', e.subject, e.type === 'related' ? [e.meta.verb, e.meta.text].filter(Boolean).join(' ') : '', e.body].filter(Boolean).join('\n');
  const localDay = (iso: string) => new Intl.DateTimeFormat('en-CA').format(new Date(iso));
  const shown = data.entries.filter((e) => kinds.includes(e.type === 'stage_change' ? 'related' : e.type) && (!from || localDay(e.occurred_at) >= from) && (!to || localDay(e.occurred_at) <= to)).sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  const save = () => {
    const csv = [['Date and time', 'Type', 'Staff', 'Text'], ...shown.map((e) => [formatDateTime(e.occurred_at), ONE[e.type] ?? e.type, e.user_name ?? '', text(e)])].map((r) => r.map(cell).join(',')).join('\r\n');
    void act('record_chart_print', { object, record_id: String(id), what: 'activity' }).catch(() => undefined);
    saveBytes(new TextEncoder().encode(`\uFEFF${csv}`).buffer as ArrayBuffer, 'text/csv', 'activity.csv');
  };
  return (
    <>
      <Back {...back} />
      <Page cards className="cl-no-print ap-choose"><Panel title="What goes on the paper" extra={<Button icon={<Icon name="download" />} onClick={save} disabled={!shown.length}>Export CSV</Button>}>
        <Form layout="vertical" className="mpp-paper">
          <Form.Item label="Include"><Checkbox.Group value={kinds} onChange={(v) => setKinds(v)} options={KINDS.map(([value, label]) => ({ value, label }))} /></Form.Item>
          <Form.Item label="From"><DateInput value={from ?? undefined} onChange={(v) => setFrom((v as string | null) ?? null)} /></Form.Item>
          <Form.Item label="To"><DateInput value={to ?? undefined} onChange={(v) => setTo((v as string | null) ?? null)} /></Form.Item>
        </Form>
      </Panel></Page>
      <PrintPage title="Activity" sub={<><span>{String(record.data._name ?? defOf(object)?.label ?? '')}</span>{Boolean(record.data.number) && <span>{String(record.data.number)}</span>}</>}>
        {shown.length ? <table className="fs-table ap-table"><thead><tr><th scope="col">Date and time</th><th scope="col">Type</th><th scope="col">Staff</th><th scope="col">Text</th></tr></thead>
          <tbody>{shown.map((e) => <tr key={e.id}><td>{formatDateTime(e.occurred_at)}</td><td>{ONE[e.type] ?? e.type}</td><td>{e.user_name}</td><td className="l-any l-preline">{text(e)}</td></tr>)}</tbody></table> : <p>No activity</p>}
      </PrintPage>
    </>
  );
}
