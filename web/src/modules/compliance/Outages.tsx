// Outages: when staff worked on paper, and what was entered afterwards, to compare with the paper log. Precedent: the reconciliation list after downtime in Epic,
// which a supervisor works through before the paper is filed.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { count, formatClock, formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { LeftOut } from '../../platform/LeftOut';
import { recordPath } from '../../platform/FieldValue';
import { DateInput } from '../../platform/FieldInput';
import { Section, Status } from '../../ui/Page';
import { Ask } from '../programs/Ask';

interface Outage { id: string; started_at: string; ended_at: string | null; cause: string; place: string | null; note: string | null; checked_at: string | null; checked_by_name: string | null; made_by_name: string; entered: number | null }
interface Answer { outages: Outage[]; causes: Record<string, string>; measured: Array<{ from: string; to: string }> }
interface Entered { object: string; plural: string; count: number; rows: Array<{ id: string; number: string | null; took_place: string; timed: boolean; entered_at: string; member: string | null }> }
const over = (from: string, to: string | null) => (to ? `${formatDateTime(from)} to ${formatDate(from) === formatDate(to) ? formatClock(to) : formatDateTime(to)}` : `Since ${formatDateTime(from)}`);

export function Outages() {
  const q = useQuery({ queryKey: ['compliance', 'outages'], queryFn: () => act<Answer>('list_outages', {}) }); const [asking, setAsking] = useState<Partial<Outage> | null>(null); const [open, setOpen] = useState<string | null>(null); const d = q.data;
  if (!d) return q.isError ? <p className="cp-quiet">Outages could not be loaded.</p> : <Skeleton active />;
  return (
    <Section title="Outages" extra={<Button data-saves type="link" className="cp-flat" onClick={() => setAsking({})}>Record outage</Button>}>
      {d.measured.length > 0 && <p className="cp-quiet">SupportSync noticed these itself. They are not recorded yet.</p>}
      {d.measured.map((m) => <div key={m.from} className="cp-bar"><span>SupportSync did not answer, {formatDateTime(m.from)} to {formatDate(m.from) === formatDate(m.to) ? formatClock(m.to) : formatDateTime(m.to)}.</span><Button data-saves size="small" onClick={() => setAsking({ started_at: m.from, ended_at: m.to, cause: 'system' })}>Record this outage</Button></div>)}
      {(d.outages.length > 0 || d.measured.length === 0) && <DataTable<Outage> rowKey="id" dataSource={d.outages} opens={{ run: (o) => setOpen(o.id) }} pagination={{ pageSize: 10, hideOnSinglePage: true }} cards={['Cause', 'Entered after', 'Paper log']} locale={{ emptyText: 'No outages recorded' }} columns={[
        { title: 'Outage', render: (_, o) => <strong>{over(o.started_at, o.ended_at)}</strong> }, { title: 'Cause', render: (_, o) => d.causes[o.cause] }, { title: 'Site', dataIndex: 'place' },
        { title: 'Entered after', render: (_, o) => (o.entered === null ? '' : count(o.entered, 'record')) }, { title: 'Paper log', render: (_, o) => (o.checked_at ? <Status tone="good">Compared</Status> : o.ended_at ? <Status tone="warn">Not compared</Status> : <Status tone="bad">Still down</Status>) },
      ]} />}
      {asking && <Save outage={asking} causes={d.causes} onClose={() => setAsking(null)} />}
      {open && <Compare id={open} onClose={() => setOpen(null)} onEdit={(o) => { setOpen(null); setAsking(o); }} />}
    </Section>
  );
}

function Save({ outage: o, causes, onClose }: { outage: Partial<Outage>; causes: Record<string, string>; onClose: () => void }) {
  return (
    <Ask title={o.id ? 'Edit outage' : 'Record outage'} ok={o.id ? 'Save' : 'Record outage'} done="Outage saved" wide initial={{ started_at: o.started_at, ended_at: o.ended_at, cause: o.cause, place: o.place, note: o.note }} onClose={onClose}
      run={(v) => act('save_outage', { id: o.id ?? null, started_at: new Date(String(v.started_at)).toISOString(), ended_at: v.ended_at ? new Date(String(v.ended_at)).toISOString() : null, cause: v.cause, place: v.place || null, note: v.note || null })}>
      <div className="cp-two"><Form.Item name="started_at" label="Start" rules={[{ required: true, message: 'Start is required.' }]}><DateInput showTime /></Form.Item><Form.Item name="ended_at" label="End" extra="Leave empty while it lasts."><DateInput showTime /></Form.Item></div>
      <div className="cp-two"><Form.Item name="cause" label="Cause" rules={[{ required: true, message: 'Cause is required.' }]}><Select options={Object.entries(causes).map(([value, label]) => ({ value, label }))} /></Form.Item><Form.Item name="place" label="Site" extra="Only if other sites kept working."><Input maxLength={120} /></Form.Item></div>
      <Form.Item name="note" label="What happened" extra="No member names."><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>
    </Ask>
  );
}

function Compare({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit: (o: Outage) => void }) {
  const q = useQuery({ queryKey: ['compliance', 'outage', id], queryFn: () => act<{ outage: Outage; cause: string; entered: Entered[] }>('show_outage', { id }) }); const { message } = App.useApp(); const client = useQueryClient(); const [busy, setBusy] = useState(false); const d = q.data; const o = d?.outage;
  const finish = async () => { setBusy(true); try { await act('finish_outage', { id }); await client.invalidateQueries(); void message.success('Paper log compared'); onClose(); } catch (e) { void message.error(e instanceof Error ? e.message : 'This could not be saved. Try again.'); setBusy(false); } };
  return (
    <Drawer open onClose={onClose} size={720} title={o ? over(o.started_at, o.ended_at) : 'Outage'} footer={o && <div className="ss-drawer-footer"><Button onClick={() => onEdit(o)}>Edit</Button>{o.ended_at && !o.checked_at && <Button type="primary" loading={busy} onClick={() => void finish()}>Mark paper log as compared</Button>}</div>}>
      {!d || !o ? q.isError ? <p className="cp-quiet">This outage could not be loaded.</p> : <Skeleton active /> : <>
        <p>{[d.cause, o.place].filter(Boolean).join(', ')}{o.note && <><br />{o.note}</>}</p>
        <p className="cp-quiet">{o.checked_at ? `Compared with the paper log by ${o.checked_by_name}, ${formatDateTime(o.checked_at)}` : o.ended_at ? 'Compare each line of the paper log with the records below. Enter what is missing with its real date and time.' : 'Enter the end when staff can work again.'}</p>
        {o.ended_at && d.entered.length === 0 && <p className="cp-quiet">No records from this time were entered after the outage.</p>}
        {d.entered.map((g) => <Section key={g.object} title={g.plural} count={g.count}>
          <DataTable rowKey="id" dataSource={g.rows} opens={{ to: (r) => (recordPath(g.object, r.id)) }} pagination={{ pageSize: 20, hideOnSinglePage: true }} cards={['Took place', 'Entered']} locale={{ emptyText: 'Your role cannot open these records' }} columns={[
            { title: 'Member', render: (_, r) => <strong>{r.member ?? r.number}</strong> }, { title: 'Number', render: (_, r) => r.number }, { title: 'Took place', render: (_, r) => (r.timed ? formatDateTime(r.took_place) : `${formatDate(r.took_place)}, no time recorded`) }, { title: 'Entered', render: (_, r) => formatDateTime(r.entered_at) }]} />
        </Section>)}
        {d.entered.length > 0 && <LeftOut what="Restricted records are counted, but not listed." />}
      </>}
    </Drawer>
  );
}
