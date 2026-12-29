// The register of every way out, everything that was sent, and the sends that failed for good (PLAT-218, 219, 221, 226). Nothing is set up here: a line opens where it is kept.
// Precedents: the partner and channel register and message list of a B2B gateway, and the error work queue of Epic Bridges.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Input, Modal } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { UserInput } from '../../platform/FieldInput';
import { Nothing, Section, Status, type Tone } from '../../ui/Page';
import { act } from '../cards/data';
import { errorText } from '../visits/Ask';

interface OutRoute { id: string; receiver: string; programs: string[]; what: string; way: string; status: string; status_label: string; from: string | null; to: string | null; approval: string | null; destination: string | null; link: string | null }
interface Sent { id: string; number: string; kind: string; receiver: string; way: string; status: string; status_label: string; at: string | null; link: string }
interface Failed { source: string; ref: string; kind: string; what: string; why: string | null; at: string; link: string | null; owner: string }
interface Waiting { id: string; what: string; user_name: string; state: string; asked_at: string; error: string | null }

const TONE: Record<string, Tone> = { production: 'good', test: 'info', pending: 'warn', planned: 'none', not_offered: 'none', accepted: 'good', received: 'info', transmitted: 'info', signed: 'none', drafted: 'none', rejected: 'bad', failed: 'bad', cancelled: 'none' };
const WAITING: Record<string, string> = { waiting: 'Waiting', sending: 'Sending', sent: 'Sent', failed: 'Failed', expired: 'Not sent', cancelled: 'Canceled' };
const failedTo = (e: unknown) => <Nothing title="This list could not be loaded">{errorText(e)}</Nothing>;

export function RoutesTab() {
  const go = useNavigate(); const q = useQuery({ queryKey: ['outside-routes'], queryFn: () => act<{ routes: OutRoute[] }>('list_outside_routes', {}) });
  if (q.error) return failedTo(q.error);
  return <DataTable<OutRoute> className="pg-rows" rowKey="id" loading={q.isLoading} dataSource={q.data?.routes ?? []} opens={{ run: (r) => { if (r.link) void go(r.link); } }} cards={['Sends', 'Status', 'By']} locale={{ emptyText: 'No routes' }}
    columns={[{ title: 'Receiver', key: 'receiver', render: (_, r) => <><b>{r.receiver}</b>{r.programs.length > 0 && <div className="l-quiet l-small l-any">{r.programs.join(', ')}</div>}</> }, { title: 'Sends', dataIndex: 'what' }, { title: 'By', key: 'way', render: (_, r) => <>{r.way}{r.destination && <div className="l-quiet l-small l-any">{r.destination}</div>}</> },
      { title: 'Status', key: 'status', width: 180, render: (_, r) => <Status tone={TONE[r.status] ?? 'none'}>{r.status_label}</Status> }, { title: 'In effect', key: 'dates', width: 200, render: (_, r) => (r.from || r.to ? `${r.from ? formatDate(r.from) : 'Now'}${r.to ? ` to ${formatDate(r.to)}` : ''}` : '') }, { title: 'Approval', dataIndex: 'approval' }]} />;
}

export function SentTab() {
  const go = useNavigate(); const q = useQuery({ queryKey: ['sent-items'], queryFn: () => act<{ items: Sent[] }>('list_sent_items', {}) });
  if (q.error) return failedTo(q.error);
  return <DataTable<Sent> className="pg-rows" rowKey="id" loading={q.isLoading} dataSource={q.data?.items ?? []} opens={{ run: (r) => void go(r.link) }} cards={['Receiver', 'Status', 'Time']} locale={{ emptyText: 'No sent items' }}
    columns={[{ title: 'Item', key: 'item', render: (_, r) => <><b>{r.kind} {r.number}</b></> }, { title: 'Receiver', dataIndex: 'receiver' }, { title: 'By', dataIndex: 'way' }, { title: 'Status', key: 'status', width: 130, render: (_, r) => <Status tone={TONE[r.status] ?? 'none'}>{r.status_label}</Status> }, { title: 'Time', dataIndex: 'at', width: 190, render: (v: string | null) => (v ? formatDateTime(v) : '') }]} />;
}

export function FailedTab() {
  const { message } = App.useApp(); const go = useNavigate(); const q = useQuery({ queryKey: ['failed-sends'], queryFn: () => act<{ items: Failed[] }>('list_failed_sends', {}) });
  const waiting = useQuery({ queryKey: ['waiting-sends'], queryFn: () => act<{ sends: Waiting[] }>('list_waiting_sends', {}) });
  const [asked, setAsked] = useState<{ row: Failed; kind: 'assign' | 'handled' } | null>(null); const [owner, setOwner] = useState<string | null>(null); const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
  if (q.error) return failedTo(q.error);
  const run = async (name: string, input: Record<string, unknown>, said: string) => { setBusy(true); try { await act(name, input); void message.success(said); setAsked(null); setOwner(null); setNote(''); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const which = asked ? { source: asked.row.source, ref: asked.row.ref } : {};
  return (
    <>
      <DataTable<Failed> className="pg-rows" rowKey={(r) => `${r.source}:${r.ref}`} loading={q.isLoading} dataSource={q.data?.items ?? []} opens={{ run: (r) => { if (r.link) void go(r.link); } }} cards={['Reason', 'Owner', 'Time']} locale={{ emptyText: 'No failed sends' }}
        columns={[{ title: 'Send', key: 'what', render: (_, r) => <><b>{r.what}</b><div className="l-quiet l-small l-any">{r.kind}</div></> }, { title: 'Reason', dataIndex: 'why' }, { title: 'Owner', dataIndex: 'owner', width: 170 }, { title: 'Time', dataIndex: 'at', width: 190, render: (v: string) => formatDateTime(v) },
          { title: '', key: 'more', width: 60, render: (_, r) => <Dropdown trigger={['click']} menu={{ items: [{ key: 'handled', label: 'Mark handled' }, { key: 'assign', label: 'Assign' }], onClick: ({ key }) => setAsked({ row: r, kind: key as 'assign' | 'handled' }) }}><Button type="text" aria-label={`More for ${r.what}`}>…</Button></Dropdown> }]} />
      {(waiting.data?.sends.length ?? 0) > 0 && <Section title="Waiting for a paused service">
        <DataTable<Waiting> className="pg-rows" rowKey="id" opens={null} dataSource={waiting.data!.sends} pagination={false} cards={['Result', 'Asked']}
          columns={[{ title: 'Send', key: 'what', render: (_, w) => <><b>{w.what}</b><div className="l-quiet l-small l-any">{w.error ?? w.user_name}</div></> }, { title: 'Result', key: 'state', width: 120, render: (_, w) => WAITING[w.state] ?? w.state }, { title: 'Asked', dataIndex: 'asked_at', width: 190, render: (v: string) => formatDateTime(v) },
            { title: '', key: 'cancel', width: 100, render: (_, w) => (w.state === 'waiting' ? <Button onClick={() => void run('cancel_waiting_send', { id: w.id }, 'Canceled')}>Cancel</Button> : null) }]} />
      </Section>}
      <Modal open={asked !== null} title={asked?.kind === 'assign' ? 'Assign the failed send' : 'Mark handled'} okText={asked?.kind === 'assign' ? 'Assign' : 'Mark handled'} confirmLoading={busy} onCancel={() => setAsked(null)} destroyOnHidden
        onOk={() => void (asked!.kind === 'assign' ? run('assign_failed_send', { ...which, user_id: owner ?? '' }, 'Assigned') : run('settle_failed_send', { ...which, note }, 'Marked handled'))}>
        {asked?.kind === 'assign' ? <UserInput value={owner ?? undefined} onChange={(v) => setOwner((v as string | null) ?? null)} /> : <Input.TextArea aria-label="What was done" placeholder="What was done" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />}
      </Modal>
    </>
  );
}
