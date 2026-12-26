// How billing stands for each of the signed-in person's own contacts (a view of Tasks), and where a billing fix is made. What the person has to put
// right stands in the one list of Tasks (tasks/Waiting.tsx): each fix leads to the field where it is made, so people who cannot see charges can still
// clear them; the charge is checked again by itself. No rate or amount is shown here.
import { useQuery } from '@tanstack/react-query';
import { Select } from 'antd';
import dayjs from 'dayjs';
import { useSearchParams } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Nothing, Status, type Tone } from '../../ui/Page';
import { act } from '../cards/data';
import { fixFor } from './fixes';
import { LoadError } from './shared';

export interface Fix { /** The task of a problem that several charges share, when it stands in this person's list. */ task_id?: string | null; charges?: number; line_id: string; code: string; message: string; line_number: string; service_date: string; since: string; note_id: string | null; note_number: string | null; note_status: string | null; attempt_id: string | null; member_id: string | null; member_name: string | null; authorization_id: string | null; contract_id: string | null; coverage_id: string | null; episode_id: string | null; rendering_user_id: string | null }
interface MyService { kind: 'note' | 'outreach_attempt'; id: string; number: string | null; date: string; member: string; mark: 'billed' | 'ready' | 'needs_fix' | 'not_billable' | 'not_signed' | 'no_charge'; fixes: Array<{ message: string; owner: string | null }>; reason: string | null }
const MARKS: Record<MyService['mark'], { label: string; tone: Tone }> = { billed: { label: 'Billed', tone: 'good' }, ready: { label: 'Ready to bill', tone: 'good' }, needs_fix: { label: 'Needs a fix', tone: 'warn' }, not_billable: { label: 'Not billable', tone: 'none' }, not_signed: { label: 'Not signed', tone: 'warn' }, no_charge: { label: 'No charge yet', tone: 'none' } };
export const place = (f: Fix) => fixFor({ code: f.code }, { id: f.line_id, member_id: f.member_id, note_id: f.note_id, outreach_attempt_id: f.attempt_id, authorization_id: f.authorization_id, contract_id: f.contract_id, coverage_id: f.coverage_id, episode_id: f.episode_id, rendering_user_id: f.rendering_user_id, service_date: f.service_date }) ?? (f.note_id ? { label: 'Note', to: `/notes/${f.note_id}` } : f.attempt_id ? { label: 'Outreach attempt', to: `/o/outreach_attempt/${f.attempt_id}` } : null);

export function MyServices() {
  const [params, setParams] = useSearchParams(); const days = Number(params.get('days')) || 30; const mark = params.get('mark'); const set = (k: string, v?: string) => setParams((now) => { const next = new URLSearchParams(now); if (v) next.set(k, v); else next.delete(k); return next; });
  const from = dayjs(agencyToday()).subtract(days, 'day').format('YYYY-MM-DD'); const q = useQuery({ queryKey: ['billing', 'my-services', from], queryFn: () => act<{ services: MyService[] }>('list_my_services', { from }) }); const all = q.data?.services ?? []; const list = mark ? all.filter((s) => s.mark === mark) : all;
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load your services" />;
  return (
    <>
      <div className="ss-list-toolbar">
        <Select className="bl-filter" aria-label="Period" value={days} onChange={(v) => set('days', String(v))} options={[{ value: 30, label: 'Last 30 days' }, { value: 90, label: 'Last 90 days' }, { value: 180, label: 'Last 6 months' }]} />
        <Select allowClear className="bl-filter" placeholder="Billing" aria-label="Billing" value={mark ?? undefined} onChange={(v?: string) => set('mark', v)} options={Object.entries(MARKS).map(([value, m]) => ({ value, label: `${m.label} (${all.filter((s) => s.mark === value).length})` }))} />
      </div>
      <DataTable<MyService> scroll={{ x: 'max-content' }} rowKey={(s) => `${s.kind}:${s.id}`} loading={q.isLoading} dataSource={list} pagination={{ pageSize: 50, hideOnSinglePage: true }} opens={{ to: (s) => (s.kind === 'note' ? `/notes/${s.id}` : `/o/outreach_attempt/${s.id}`) }} cards={['Billing', 'Why', 'Date']} locale={{ emptyText: <Nothing title="No services" /> }} columns={[
        { title: 'Member', render: (_, s) => <b>{s.member}</b> }, { title: 'Date', render: (_, s) => formatDate(s.date) }, { title: 'Record', render: (_, s) => (s.kind === 'note' ? `Note ${s.number}` : 'Outreach attempt') }, { title: 'Billing', render: (_, s) => <Status tone={MARKS[s.mark].tone}>{MARKS[s.mark].label}</Status> }, { title: 'Why', render: (_, s) => s.reason ?? s.fixes.map((f) => f.message).join(' ') },
      ]} />
    </>
  );
}
