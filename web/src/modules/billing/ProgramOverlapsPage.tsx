// Services one member had in two programs at the same time, by month. A clinician and a biller each say whether they were separate; a correction becomes a task.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Form, Input } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Cut, ListHead, Named, ViewSwitch, Said } from '../../ui/ListBar';
import { Choose } from '../../ui/Choose';
import { Facts, Nothing, Page, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { count, FormDialog, LoadError, NoAccess, required } from './shared';

type Side = 'clinical' | 'billing';
interface Line { id: string; number: string; program: string; code: string | null; on: string; from: string; to: string; staff: string | null }
interface Answer { answer: 'separate' | 'correct'; note: string | null; by: string; at: string }
interface Overlap { first: Line; second: Line; member_id: string; member: string; kind: 'full' | 'partial' | 'back_to_back'; same_staff: boolean; clinical: Answer | null; billing: Answer | null }
const KIND = { full: 'Full overlap', partial: 'Partial overlap', back_to_back: 'Back to back' } as const; const SIDE: Record<Side, string> = { clinical: 'Clinical', billing: 'Billing' };
const clock = (t: string) => { const [h, m] = t.split(':').map(Number) as [number, number]; return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const said = (a: Answer | null) => (!a ? <Status tone="warn">To review</Status> : <Status tone={a.answer === 'separate' ? 'good' : 'bad'}>{a.answer === 'separate' ? 'Separate' : 'Needs correction'}</Status>);
const service = (l: Line) => (l.staff ? <Said words={l.staff} className="ss-keep">{`${l.program}, ${clock(l.from)}`}</Said> : <span className="ss-keep">{`${l.program}, ${clock(l.from)}`}</span>);
const todo = (r: Overlap, may: Side[]) => (may.some((s) => !r[s]) ? 'Say if these were two services' : !r.clinical || !r.billing ? 'Waiting for the other review' : r.clinical.answer === 'correct' || r.billing.answer === 'correct' ? 'Correct the record' : '');

export function ProgramOverlapsPage() {
  const { can } = useMeta(); const client = useQueryClient(); const [params, setParams] = useSearchParams(); const [asked, setAsked] = useState<Overlap | null>(null);
  const month = params.get('month') ?? dayjs(agencyToday()).subtract(1, 'month').format('YYYY-MM'); const allowed = can('service_line.view');
  const q = useQuery({ queryKey: ['program-overlaps', month], enabled: allowed, queryFn: () => act<{ may: Side[]; overlaps: Overlap[] }>('list_program_overlaps', { month }) });
  if (!allowed) return <Page><NoAccess what="see charges" /></Page>;
  const may = q.data?.may ?? []; const rows = q.data?.overlaps ?? [];
  return (
    <Page className="ss-list ls-led">
      <ListHead title="Program overlaps" view={<ViewSwitch value="all" views={[{ key: 'all', name: 'Program overlaps', count: q.data ? rows.length : undefined }]} />}><DatePicker variant="borderless" inputReadOnly picker="month" allowClear={false} format="MMMM YYYY" aria-label="Month" value={dayjs(`${month}-01`)} onChange={(d) => { if (d) setParams({ month: d.format('YYYY-MM') }); }} /></ListHead>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load program overlaps" /> : (
        <DataTable<Overlap> opens={{ run: (r) => setAsked(r) }} rowKey={(r) => `${r.first.id}${r.second.id}`} loading={q.isLoading} dataSource={rows} scroll={{ x: 'max-content' }} cards={['What to do', 'Date']} locale={{ emptyText: <Nothing title="No services in two programs at the same time" /> }}
          pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (n) => count(n, 'overlap') }} columns={[
            { title: 'Member', key: 'm', render: (_, r) => <Named name={r.member} number={formatDate(r.first.on)} /> },
            { title: 'What to do', key: 'w', className: 'ls-wide', render: (_, r) => <Cut>{todo(r, may)}</Cut> },
            { title: 'Clinical review', key: 'c', render: (_, r) => said(r.clinical) }, { title: 'Billing review', key: 'l', render: (_, r) => said(r.billing) }, { title: 'Overlap', key: 'k', render: (_, r) => <Cut>{`${KIND[r.kind]}${r.same_staff ? ', same staff' : ''}`}</Cut> },
            { title: 'First service', key: 'a', render: (_, r) => service(r.first) }, { title: 'Second service', key: 'b', render: (_, r) => service(r.second) },
          ]} />
      )}
      {asked && <Review of={asked} may={may} onClose={() => setAsked(null)} onSaved={() => { setAsked(null); void client.invalidateQueries({ queryKey: ['program-overlaps'] }); }} />}
    </Page>
  );
}

function Review({ of, may, onClose, onSaved }: { of: Overlap; may: Side[]; onClose: () => void; onSaved: () => void }) {
  const line = (l: Line) => `${l.number}, ${l.program}, ${clock(l.from)} to ${clock(l.to)}${l.code ? `, ${l.code}` : ''}${l.staff ? `, ${l.staff}` : ''}`;
  const facts: Array<[string, string] | false> = [['Date', formatDate(of.first.on)], ['First service', line(of.first)], ['Second service', line(of.second)], ['Overlap', KIND[of.kind]], ...(['clinical', 'billing'] as Side[]).map((s): [string, string] | false => Boolean(of[s]) && [`${SIDE[s]} review`, `${of[s]!.answer === 'separate' ? 'Separate services' : 'Needs correction'}. ${of[s]!.note ?? ''} ${of[s]!.by}, ${formatDate(of[s]!.at)}`])];
  return (
    <FormDialog<{ side: Side; answer: string; note: string }> wide title={`Review overlap for ${of.member}`} ok="Save review" disabled={!may.length} onClose={onClose} initial={{ side: may.find((s) => !of[s]) ?? may[0] }}
      onSave={async (v) => { await act('review_program_overlap', { first_line: of.first.id, second_line: of.second.id, side: v.side, answer: v.answer, note: v.note }); onSaved(); }}>
      <Facts items={facts} />
      {may.length > 0 && <>
        <Form.Item name="side" label="Review" hidden={may.length < 2} rules={[required('Review')]}><Choose label="Review" options={may.map((s) => ({ value: s, label: SIDE[s] }))} /></Form.Item>
        <Form.Item name="answer" label="Decision" rules={[required('Decision')]}><Choose label="Decision" options={[{ value: 'separate', label: 'Separate services' }, { value: 'correct', label: 'Needs correction', note: 'Billing gets a task.' }]} /></Form.Item>
        <Form.Item name="note" label="Reason" rules={[required('Reason')]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>
      </>}
    </FormDialog>
  );
}
