// Admin, Integrations: every system the agency is connected to or can be, whether it works now, and what to do when it does not.
// Precedent: Workato's connections (state in the list, test and errors beside it) and Zapier's app connections. Requirements: PLAT-229, 231, 233.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Drawer, Input } from 'antd';
import { useState } from 'react';
import { PartTabs } from '../../platform/Views';
import { Link, useSearchParams } from 'react-router';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Count, Facts, Head, Nothing, Notice, Page, Section, Status, type Tone } from '../../ui/Page';
import { act } from '../cards/data';
import { OutsideServices } from './OutsideServices';
import { FailedTab, RoutesTab, SentTab } from './Sends';
import '../../styles/integrations.css';
import { errorText } from '../visits/Ask';

type State = 'connected' | 'test' | 'missing' | 'off' | 'paused' | 'trouble';
interface Row { key: string; name: string; group: string; group_name: string; agreement: string; does: string; shares: string; state: State; note: string; provider: string | null; needs: string[]; facts: Array<[string, string]>; by: 'agency' | 'supportsync' | 'person'; setup: { label: string; to: string } | null; good: string | null; simulated: string | null; failed: number; waiting: number; logs: boolean; testable: boolean; checked: { at: string; ok: boolean; message: string; by: string | null } | null }
interface Exchange { at: string; ok: boolean | null; simulated: boolean; what: string; why: string | null }

const STATE: Record<State, [string, Tone]> = { trouble: ['Not working', 'bad'], connected: ['Connected', 'good'], test: ['Test only', 'info'], missing: ['Not connected', 'none'], paused: ['Paused', 'warn'], off: ['Off', 'none'] };
const BY = { agency: 'Your agency', supportsync: 'SupportSync', person: 'Each staff member' }; const tagOf = (s: State) => <Status tone={STATE[s][1]}>{STATE[s][0]}</Status>;
/** In use: something goes through it, or should. The rest can be added. */
const USED: State[] = ['trouble', 'connected', 'test', 'paused'];
const last = (r: Row) => (r.good ? formatDateTime(r.good) : r.simulated ? 'Simulated only' : r.logs ? 'None yet' : 'Not tracked');
/** In the list only a real time stands: that nothing leaves is said by the status. */
const when = (r: Row) => (r.good ? formatDateTime(r.good) : r.logs && !r.simulated ? 'None yet' : '');

export function IntegrationsPage() {
  const { can } = useMeta();
  const [params, setParams] = useSearchParams(); const [find, setFind] = useState(''); const q = useQuery({ queryKey: ['integrations'], queryFn: () => act<{ integrations: Row[] }>('list_integrations', {}) });
  const set = (next: Record<string, string | null>) => setParams((p) => { for (const [k, v] of Object.entries(next)) if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true });
  const head = <Head title="Integrations" />; if (q.error) return <Page cards parts>{head}<Nothing title="The integrations could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Nothing></Page>;
  const all = q.data?.integrations ?? []; const tab = ['available', 'routes', 'sent', 'failed', 'services'].includes(params.get('tab') ?? '') ? params.get('tab')! : 'used'; const of = (t: string) => all.filter((r) => USED.includes(r.state) === (t === 'used')); const words = find.trim().toLowerCase();
  const rows = of(tab).filter((r) => `${r.name} ${r.group_name} ${r.provider ?? ''} ${r.does}`.toLowerCase().includes(words)).sort((a, b) => Number(b.state === 'trouble') - Number(a.state === 'trouble')); const bad = all.filter((r) => r.state === 'trouble'); const label = (name: string, t: string) => <>{name}{q.data && <Count n={of(t).length} />}</>;
  return (
    <Page cards parts>
      {head}
      <Notice of={bad.length > 1 ? [{ tone: 'bad', title: `${bad.length} connections are not working`, why: bad.map((r) => r.name).join(', ') }] : bad.map((r) => ({ tone: 'bad' as const, title: `${r.name} is not working`, why: r.note, action: <Button onClick={() => set({ open: r.key })}>Show errors</Button> }))} />
      <PartTabs activeKey={tab} onChange={(t) => set({ tab: t === 'used' ? null : t })} items={[{ key: 'used', label: label('Set up', 'used') }, { key: 'available', label: label('Not connected', 'available') }, { key: 'routes', label: 'Routes' }, { key: 'sent', label: 'Sent' }, { key: 'failed', label: 'Failed' }, ...(can('setup.agency') ? [{ key: 'services', label: 'Outside services' }] : [])]} />
      {tab === 'services' ? <OutsideServices /> : tab === 'routes' ? <RoutesTab /> : tab === 'sent' ? <SentTab /> : tab === 'failed' ? <FailedTab /> : <>
      <section className="pg-sheet"><div className="ss-list-toolbar"><Input className="ss-list-search" allowClear prefix={<Icon name="search" />} placeholder="Search integrations" aria-label="Search integrations" value={find} onChange={(e) => setFind(e.target.value)} /></div>
      <DataTable<Row> className="pg-rows" rowKey="key" loading={q.isLoading} dataSource={rows} pagination={false} opens={{ run: (r) => set({ open: r.key }) }} cards={['Status', 'Last exchange', 'Provider']} locale={{ emptyText: words ? 'No integrations match your search' : tab === 'used' ? 'No integrations set up' : 'No other integrations' }}
        columns={[
          { title: 'Name', key: 'name', render: (_, r) => <><b>{r.name}</b><div className="l-quiet l-small l-any">{r.does}</div></> }, { title: 'Category', dataIndex: 'group_name', width: 150 }, { title: 'Status', key: 'state', width: 130, render: (_, r) => tagOf(r.state) },
          ...(tab === 'used' ? [{ title: 'Provider', key: 'provider', width: 170, render: (_: unknown, r: Row) => r.provider ?? '' }, ...(rows.some(when) ? [{ title: 'Last exchange', key: 'last', width: 170, render: (_: unknown, r: Row) => when(r) }] : []), ...(rows.some((r) => r.failed) ? [{ title: 'Failed, 24 hours', key: 'failed', width: 120, render: (_: unknown, r: Row) => (r.failed ? <Status tone="bad">{r.failed}</Status> : '') }] : []), ...(rows.some((r) => r.waiting) ? [{ title: 'Waiting', key: 'waiting', width: 90, render: (_: unknown, r: Row) => r.waiting || '' }] : [])]
            : [{ title: 'Needed', key: 'needs', render: (_: unknown, r: Row) => (r.needs.length ? r.needs.join('; ') : r.note) }, { title: 'Set up by', key: 'by', width: 170, render: (_: unknown, r: Row) => BY[r.by] }]),
        ]} /></section>
      </>}
      <Details id={params.get('open')} close={() => set({ open: null })} />
    </Page>
  );
}

function Details({ id, close }: { id: string | null; close: () => void }) {
  const { message } = App.useApp(); const [failed, setFailed] = useState(false); const [busy, setBusy] = useState(false); const q = useQuery({ queryKey: ['integrations', id, failed], enabled: Boolean(id), placeholderData: (before) => (before?.key === id ? before : undefined), queryFn: () => act<Row & { exchanges: Exchange[] }>('get_integration', { key: id, only_failed: failed }) }); const r = q.data;
  // Every open panel reloads after an action, so the new state shows by itself.
  const check = async () => { setBusy(true); try { const a = await act<{ ok: boolean; message: string }>('check_integration', { key: id }); void (a.ok ? message.success(a.message) : message.error(a.message)); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const shut = () => { setFailed(false); close(); };
  return (
    <Drawer open={Boolean(id)} onClose={shut} size={640} title={r?.name ?? 'Integration'} destroyOnHidden className="ss-form-drawer" extra={r && tagOf(r.state)}
      footer={r && (r.testable || r.setup) ? <div className="l-flex l-g8 l-end">{r.testable && <Button loading={busy} onClick={() => void check()}>Check connection</Button>}{r.setup && <Link to={r.setup.to}><Button type="primary">Open settings</Button></Link>}</div> : null}>
      {q.error ? <Nothing title="The integration could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Nothing> : !r ? null : <>
        <Notice of={[r.state === 'trouble' && { tone: 'bad', title: 'Not working', why: r.note }, r.state === 'paused' && { tone: 'warn', title: 'Paused', why: r.note }]} />
        <p>{r.does}{!['trouble', 'paused'].includes(r.state) && ` ${r.note}`}</p>
        {r.needs.length > 0 && <Section title="Needed"><ul className="ig-needs">{r.needs.map((x) => <li key={x}>{x}</li>)}</ul></Section>}
        <Facts items={[['Provider', r.provider ?? 'None'], ['Set up by', BY[r.by]], ['Data shared', r.shares], r.agreement && ['Agreement', r.agreement], ...r.facts, r.logs && ['Last exchange', last(r)], r.logs && ['Failed in 24 hours', String(r.failed)], r.logs && ['Waiting', String(r.waiting)],
          r.checked && ['Last check', <>{r.checked.message} <span className="l-quiet l-small l-any">{formatDateTime(r.checked.at)}{r.checked.by && `, ${r.checked.by}`}</span></>]]} />
        {r.logs && <Section title="Exchanges" extra={<Choose view label="Which exchanges" value={failed ? 'failed' : 'all'} onChange={(v) => setFailed(v === 'failed')} options={[{ value: 'all', label: 'All' }, { value: 'failed', label: 'Failed' }]} />}>
          <DataTable<Exchange> className="pg-rows" opens={null} rowKey={(x) => `${x.at}${x.what}${x.why ?? ''}`} dataSource={r.exchanges} pagination={false} locale={{ emptyText: failed ? 'No failures in the last 90 days' : 'No exchanges in the last 90 days' }} cards={['Result', 'Time']}
            columns={[{ title: 'Exchange', key: 'what', render: (_, x) => <>{x.what}{x.why && <div className="l-quiet l-small l-any">{x.why}</div>}</> }, { title: 'Result', key: 'ok', width: 110, render: (_, x) => (x.ok === null ? <Status tone="none">Waiting</Status> : !x.ok ? <Status tone="bad">Failed</Status> : x.simulated ? <Status tone="info">Simulated</Status> : <Status tone="good">Worked</Status>) }, { title: 'Time', dataIndex: 'at', width: 180, render: (v: string) => formatDateTime(v) }]} />
        </Section>}
      </>}
    </Drawer>
  );
}
