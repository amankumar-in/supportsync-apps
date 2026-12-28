// Everything that failed or waits too long, in one list: what it is, why, and what is safe to do. No job shows who it is for.
// Precedents: Sidekiq's retry set and Stripe's failed events, with a trial count before anything runs.
import { App, Button, type ButtonProps, Drawer, Form, Input, Modal, Select, Space, Switch } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { count, formatDateTime, formatNumber, fromNow } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { searchBox } from '../../ui/Choose';
import { Facts, Page, Section } from '../../ui/Page';
import { capi, useConsole } from '../api';
import { Problem, PageHead, ListCard, ListName, QueryState, Status } from '../bits';
import { useSave } from '../useSave';

type Act = 'retry' | 'stop' | 'release' | 'aside';
interface Group { key: string; kind: string; kindName: string; cause: string; title: string; why: string; help: string; to: { path: string; label: string } | null; agencyId: string; agency: string; practice: boolean; n: number; old: number; since: string; tries: number | null; next: string | null; can: Act[] }
interface List { groups: Group[]; kinds: Array<{ value: string; label: string }>; days: number }
interface Job { id: string; number: string; since: string; tries: number | null; next: string | null; old: boolean }
interface Trial { n: number; old: number; left: number; password: boolean; said: string }

const NAME: Record<Act, string> = { retry: 'Try again', stop: 'Stop trying', release: 'Release', aside: 'Set aside' }; const DONE: Record<Act, string> = { retry: 'tried again', stop: 'stopped', release: 'released', aside: 'set aside' };
const AFTER: Record<Act, string> = { retry: 'Nothing is sent twice: only what never left is tried again.', stop: 'They are not tried again. The agency sees this in its history.', release: 'Another server goes on where the last one stopped.', aside: 'They leave this list and stay as they are. They come back if something happens to them again.' };

export function StuckWorkPage() {
  const query = useConsole<List>(['stuck'], '/api/console/stuck-work', { refetchInterval: 60_000 }); const [params, setParams] = useSearchParams(); const kind = params.get('kind') ?? undefined; const agency = params.get('agency') ?? undefined; const openKey = params.get('open');
  const put = (key: string, value?: string) => setParams((p) => { const next = new URLSearchParams(p); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: true });
  return (
    <Page cards sheet className="lk">
      <PageHead title="Stuck work" />
      <QueryState query={query}>{(d) => {
        const agencies = [...new Map(d.groups.map((g) => [g.agencyId, { value: g.agencyId, label: g.agency }])).values()].sort((a, b) => a.label.localeCompare(b.label)); const rows = d.groups.filter((g) => (!kind || g.kind === kind) && (!agency || g.agencyId === agency)); const open = d.groups.find((g) => g.key === openKey);
        return <>
          <ListName name="Stuck work" count={rows.length} />
          <ListCard narrow={d.groups.length > 0 || kind || agency ? [{ label: 'Kind of work', set: Boolean(kind), children: <Select allowClear aria-label="Kind of work" className="pc-pick" placeholder="All kinds" value={kind} onChange={(v?: string) => put('kind', v)} options={d.kinds} showSearch={searchBox(d.kinds.length)} /> }, { label: 'Agency', set: Boolean(agency), children: <Select allowClear aria-label="Agency" className="pc-pick" placeholder="All agencies" value={agencies.some((a) => a.value === agency) ? agency : undefined} onChange={(v?: string) => put('agency', v)} options={agencies} showSearch={searchBox(agencies.length)} /> }] : []}><DataTable<Group> rowKey="key" pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Jobs', 'Agency', 'Since']} dataSource={rows} opens={{ run: (g) => put('open', g.key) }} locale={{ emptyText: 'Nothing is stuck' }} columns={[
            { title: 'Cause', render: (_, g) => <><strong>{g.title}</strong><div className="pc-quiet">{g.kindName}</div></> }, { title: 'Agency', render: (_, g) => <>{g.agency}{g.practice && <div className="pc-quiet">Practice</div>}</> },
            { title: 'Jobs', align: 'right', render: (_, g) => formatNumber(g.n) }, { title: 'Since', render: (_, g) => <span title={formatDateTime(g.since)}>{fromNow(g.since)}</span> }, { title: 'Tries', align: 'right', render: (_, g) => formatNumber(g.tries) }, { title: 'Next try', render: (_, g) => (g.next ? formatDateTime(g.next) : 'None') },
          ]} /></ListCard>
          {open && <GroupPanel key={open.key} g={open} onClose={() => put('open')} />}
        </>;
      }}</QueryState>
    </Page>
  );
}

function GroupPanel({ g, onClose }: { g: Group; onClose: () => void }) {
  const query = useConsole<{ jobs: Job[]; more: number }>(['stuck', g.key], `/api/console/agencies/${g.agencyId}/stuck-work?kind=${g.kind}&cause=${g.cause}`); const [picked, setPicked] = useState<string[]>([]); const [doing, setDoing] = useState<Act | null>(null); const main = g.can[0];
  // A job that is gone by now is not chosen any more.
  const chosen = picked.filter((id) => query.data?.jobs.some((j) => j.id === id));
  return (
    <Drawer open size={960} title={g.title} onClose={onClose} extra={<Space>{g.can.slice(1).map((a) => <Button key={a} onClick={() => setDoing(a)}>{NAME[a]}</Button>)}{main && <Button type={main === 'aside' ? 'default' : 'primary'} onClick={() => setDoing(main)}>{NAME[main]}</Button>}</Space>}>
      <p>{g.why}</p><p><strong>{g.help}</strong>{g.to && <> <Link to={g.to.path}>{g.to.label}</Link></>}</p>
      <Facts items={[['Agency', <Link key="a" to={`/console/agencies/${g.agencyId}`}>{g.agency}</Link>], ['Kind', g.kindName], ['Jobs', `${formatNumber(g.n)}${g.old ? `, ${formatNumber(g.old)} older than 7 days` : ''}`]]} />
      <Section title={chosen.length ? `Jobs, ${chosen.length} chosen` : 'Jobs'}>
        <QueryState query={query}>{(d) => <DataTable<Job> rowKey="id" size="small" pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Since', 'Tries', 'Next try']} dataSource={d.jobs} opens={null} locale={{ emptyText: 'Nothing is left here' }} footer={d.more > 0 ? () => `${count(d.more, 'more job')}. They follow when these are done.` : undefined}
          rowSelection={g.can.length ? { selectedRowKeys: chosen, preserveSelectedRowKeys: true, onChange: (keys) => setPicked(keys.map(String)), getCheckboxProps: (j) => ({ 'aria-label': `Choose job ${j.number}` }) as object } : undefined} columns={[
            { title: 'Job', render: (_, j) => <span className="ss-num">{j.number}</span> }, { title: 'Since', render: (_, j) => <>{formatDateTime(j.since)}{j.old && <> <Status tone="warn">Older than 7 days</Status></>}</> }, { title: 'Tries', align: 'right', render: (_, j) => formatNumber(j.tries) }, { title: 'Next try', render: (_, j) => (j.next ? formatDateTime(j.next) : 'None') },
          ]} />}</QueryState>
      </Section>
      {doing && <DoIt g={g} act={doing} ids={chosen} onClose={() => setDoing(null)} onDone={() => { setDoing(null); setPicked([]); }} />}
    </Drawer>
  );
}

/** First the number, then the button. */
function DoIt({ g, act, ids, onClose, onDone }: { g: Group; act: Act; ids: string[]; onClose: () => void; onDone: () => void }) {
  const [form] = Form.useForm<{ reason?: string }>(); const { message } = App.useApp(); const { save, busy, problem } = useSave(); const [old, setOld] = useState(true); const path = `/api/console/agencies/${g.agencyId}/stuck-work/${act}`; const what = { kind: g.kind, cause: g.cause, old, ...(ids.length ? { ids } : {}) };
  const trial = useQuery({ queryKey: ['stuck-trial', g.key, act, old, ids], queryFn: () => capi<Trial>(`${path}/preview`, { json: what }), gcTime: 0, retry: false }); const t = trial.data; const asks = act === 'stop' || act === 'aside';
  const run = async (v: { reason?: string }) => { const r = await save<{ done: number; skipped: number; left: number }>(path, 'POST', { ...what, expected: t!.n, reason: v.reason ?? null }, ''); if (!r) { void trial.refetch(); return; } void message.info([`${count(r.done, 'job')} ${DONE[act]}`, r.skipped && `${formatNumber(r.skipped)} left alone, because they had moved on`, r.left && `${formatNumber(r.left)} still to do`].filter(Boolean).join('. '), 6); onDone(); };
  return (
    <Modal open title={NAME[act]} okText={NAME[act]} okButtonProps={{ disabled: !t?.n, loading: busy, 'data-saves': 'true' } as ButtonProps} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Problem error={problem ?? trial.error} />
      <p role="status"><strong>{t ? t.said : 'Counting'}</strong>{t && t.left > 0 && <>. {count(t.left, 'more job')} after that: at most 500 at once.</>}</p>
      {(!old || (t && t.old > 0)) && <p><label className="pc-switch-line"><Switch checked={old} onChange={setOld} aria-label="Include those older than 7 days" /> Include those older than 7 days</label></p>}
      <p>{act === 'stop' && g.kind === 'reports' ? 'The schedule is paused. Its owner can turn it on again.' : AFTER[act]}</p>
      <Form form={form} layout="vertical" onFinish={(v) => void run(v)}>{asks && <Form.Item name="reason" label="Reason" extra="No names of members." rules={[{ required: true, whitespace: true, min: 3, message: 'Reason is required.' }]}><Input.TextArea rows={2} maxLength={500} /></Form.Item>}</Form>
    </Modal>
  );
}
