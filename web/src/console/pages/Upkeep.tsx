// What SupportSync does to keep the shared lists and official links current for every agency: the jobs, who does them, and the state of the three lists.
// Precedents: PagerDuty schedules (one owner, one backup), Vanta's recurring tasks.
import { App, Button, Drawer, Form, Input, Select, Spin, Switch, Upload } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ReactNode } from 'react';
import { count, formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { searchBox } from '../../ui/Choose';
import { Fold, Notice, Page, Section } from '../../ui/Page';
import { capi, errorText, useConsole, type ConsoleOption } from '../api';
import { PageHead, Problem, ListCard, ListName, QueryState, Status } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';

type ListKey = 'oig' | 'sam' | 'medical';
interface Job { key: string; title: string; every: number | null; link: string | null; owner_id: string | null; backup_id: string | null; due_on: string | null; last_done_on: string | null; last_done_by: string | null; list: ListKey | null; sets: 'key' | 'account' | null; missed: string; late: boolean; /** Runs by itself: nothing to open. */ itself?: boolean }
interface List { list: ListKey; title: string; trouble: string | null; source_date: string | null; records: number | null; loaded_at: string | null; loaded_by: string | null; automatic: boolean; is_on: boolean; problem: string | null }
interface OfficialLink { url: string; label: string; used: number; new_url: string | null; by: string | null; at: string | null }
interface Upkeep { today: string; in_use: boolean; jobs: Job[]; owners: ConsoleOption[]; lists: List[]; sam: { key_end: string | null; key_made_on: string | null; account_ends_on: string | null; tested_at: string | null }; links: OfficialLink[] }

const ROOT = '/api/console/upkeep'; const MOST = 80; const EVERY: Record<number, string> = { 7: 'Every week', 30: 'Every month', 90: 'Every 3 months', 365: 'Every year' };
const TAKES: Record<ListKey, string> = { oig: '.csv,.zip', sam: '.zip,.csv', medical: '.csv,.zip' }; const WORKSPACE = 'https://sam.gov/workspace/profile/workspace';
const often = (j: Job) => (j.every ? EVERY[j.every] ?? `Every ${j.every} days` : null);
const Out = ({ to, children }: { to: string; children: ReactNode }) => <a href={to} target="_blank" rel="noopener noreferrer">{children}</a>;

export function UpkeepPage() {
  const query = useConsole<Upkeep>(['upkeep'], ROOT); const client = useQueryClient(); const { message } = App.useApp(); const { save, busy, problem } = useSave(); const [open, setOpen] = useState<string | null>(null);
  // Loading a list takes a while. It is kept here, not in the panel, so that closing and opening the panel cannot send the file twice.
  const running = useRef(false); const [loading, setLoading] = useState<ListKey | null>(null); const [refused, setRefused] = useState<{ list: ListKey; why: string } | null>(null);
  const load = async (list: ListKey, file: File) => {
    if (running.current) return; if (file.size > MOST * 1024 * 1024) { setRefused({ list, why: `The file is larger than ${MOST} MB.` }); return; }
    running.current = true; setLoading(list); setRefused(null); const body = new FormData(); body.append('file', file, file.name);
    try {
      const done = await capi<{ records: number }>(`${ROOT}/lists/${list}`, { method: 'POST', body }); await client.invalidateQueries({ queryKey: ['console'] });
      void message.success(`List loaded, ${count(done.records, 'record')}`); setOpen((now) => (now === `${list}_file` ? null : now));
    } catch (e) { setRefused({ list, why: errorText(e) }); } finally { running.current = false; setLoading(null); }
  };
  return (
    <Page cards sheet className="lk">
      <PageHead title="Upkeep" subtitle={query.data && !query.data.in_use ? 'No agency uses this yet. Downloads and reminders start when one does.' : undefined} />
      <Problem error={problem ?? (open ? null : refused?.why)} />
      <QueryState query={query}>{(d) => {
        const name = (id: string | null) => d.owners.find((o) => o.value === id)?.label ?? 'Not chosen'; const oig = d.lists.find((l) => l.list === 'oig'); const job = d.jobs.find((j) => j.key === open);
        const rows: Job[] = oig?.automatic && d.in_use && !d.jobs.some((j) => j.key === 'oig_file') ? [...d.jobs, { key: 'oig_auto', title: 'Load the newest OIG list', every: null, link: null, owner_id: null, backup_id: null, due_on: null, last_done_on: oig.loaded_at, last_done_by: oig.loaded_by, list: null, sets: null, missed: '', late: false, itself: true }] : d.jobs;
        return <>
          <ListName name="Upkeep" count={d.jobs.length} />
          <ListCard><DataTable<Job> rowKey="key" pagination={false} scroll={{ x: 'max-content' }} cards={['Due', 'Owner', 'Backup']} dataSource={rows} opens={{ when: (j) => !j.itself, run: (j) => { setRefused(null); setOpen(j.key); } }} locale={{ emptyText: 'No jobs' }} columns={[
            { title: 'Job', render: (_, j) => <><strong>{j.title}</strong><div className="pc-quiet">{j.itself ? 'Nothing to do. We’ll add a job here if a download fails.' : often(j)}</div></> },
            { title: 'Owner', render: (_, j) => (j.itself ? '' : name(j.owner_id)) }, { title: 'Backup', render: (_, j) => (j.itself ? '' : name(j.backup_id)) },
            { title: 'Due', render: (_, j) => (j.itself ? <Status tone="good">Automatic</Status> : j.late ? <Status tone="bad">Late since {formatDate(j.due_on)}</Status> : j.due_on === d.today ? <Status tone="warn">Today</Status> : formatDate(j.due_on)) },
            { title: 'Last done', render: (_, j) => (j.last_done_on ? <>{formatDate(j.last_done_on)}{j.last_done_by && <div className="pc-quiet">{j.last_done_by}</div>}</> : 'Never') },
          ]} /></ListCard>
          <Section title="Lists">
            <DataTable<List> rowKey="list" pagination={false} scroll={{ x: 'max-content' }} cards={['State', 'List date', 'Records']} dataSource={d.lists} opens={null} columns={[
              { title: 'List', render: (_, l) => <><strong>{l.title}</strong>{l.problem && <div className="pc-quiet">{l.problem}</div>}</> },
              { title: 'State', render: (_, l) => (l.trouble ? <Status tone={d.in_use ? 'bad' : 'none'}>{l.trouble}</Status> : l.problem ? <Status tone="warn">Download failed</Status> : <Status tone="good">Up to date</Status>) },
              { title: 'List date', render: (_, l) => (l.source_date ? formatDate(l.source_date) : '') }, { title: 'Records', align: 'right', render: (_, l) => formatNumber(l.records) },
              { title: 'Loaded by', render: (_, l) => (l.loaded_by ? <>{l.loaded_by}<div className="pc-quiet">{formatDateTime(l.loaded_at)}</div></> : '') },
              { title: 'Automatic', render: (_, l) => (l.list === 'oig' || (l.list === 'sam' && d.sam.tested_at) ? <><Switch data-saves checked={l.is_on} disabled={busy} aria-label={`Automatic download, ${l.title}`} onChange={(on) => void save(`${ROOT}/lists/${l.list}/automatic`, 'POST', { on }, on ? 'Automatic download turned on' : 'Automatic download turned off')} />{l.is_on && !l.automatic && <div className="pc-quiet">The key has expired</div>}</> : 'By hand') },
            ]} />
          </Section>
          {job && <JobPanel key={job.key} job={job} d={d} loading={loading} refused={refused && refused.list === job.list ? refused.why : null} onFile={(f) => { if (job.list) void load(job.list, f); }} onClose={() => setOpen(null)} />}
        </>;
      }}</QueryState>
    </Page>
  );
}

function JobPanel({ job: j, d, loading, refused, onFile, onClose }: { job: Job; d: Upkeep; loading: ListKey | null; refused: string | null; onFile: (file: File) => void; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const own = !j.list && !j.sets; const known = (id: string | null) => (d.owners.some((o) => o.value === id) ? id : null); const owner = known(j.owner_id); const backup = known(j.backup_id);
  const assign = (who: { owner_id: string | null; backup_id: string | null }) => void save(`${ROOT}/jobs/${j.key}`, 'POST', who, 'Saved');
  const done = async () => { if (await save(`${ROOT}/jobs/${j.key}/done`, 'POST', {}, 'Job done')) onClose(); };
  const pick = (label: string, value: string | null, other: string | null, change: (id: string | null) => void) => { const options = d.owners.filter((o) => o.value !== other); return <Form.Item label={label}><Select allowClear aria-label={label} className="ss-full" placeholder="Not chosen" value={value ?? undefined} disabled={busy} showSearch={searchBox(options.length)} options={options} onChange={(id?: string) => change(id ?? null)} /></Form.Item>; };
  return (
    <Drawer open size={640} title={j.title} onClose={onClose} extra={own && <Button data-saves type="primary" loading={busy} onClick={() => void done()}>Done</Button>}>
      <Notice of={[j.late && { tone: 'warn', title: `Late since ${formatDate(j.due_on)}`, why: j.missed }]} />
      <Problem error={problem ?? refused} />
      {j.list && <>
        <ol className="pc-steps">
          <li>{j.link ? <Out to={j.link}>Download the list</Out> : 'Download the list'}</li>
          <li>Drop it here<Upload.Dragger accept={TAKES[j.list]} multiple={false} showUploadList={false} disabled={loading !== null} beforeUpload={(f) => { onFile(f as unknown as File); return false; }}>
            {loading === j.list ? <p role="status"><Spin size="small" /> Checking and loading. This can take a few minutes.</p> : <p>{loading ? 'Another list is loading' : 'Choose or drop the file'}</p>}
          </Upload.Dragger></li>
        </ol>
        {j.list === 'sam' && !d.sam.tested_at && <Fold title={<span className="ss-keep">Don’t want to do this every week?</span>}>
          <ol className="pc-steps">
            <li>Register the company on <Out to="https://sam.gov/">SAM.gov</Out>. It’s free.</li>
            <li>In the <Out to={WORKSPACE}>SAM.gov Workspace</Out>, choose System Accounts.</li>
            <li>Request an account that can read public data, and wait for approval.</li>
            <li>Set its password, get its key, and add the key here.<KeyForm d={d} onSaved={onClose} /></li>
          </ol>
        </Fold>}
      </>}
      {j.sets === 'key' && <ol className="pc-steps">
        <li>{j.link ? <Out to={j.link}>Set a new password and get a new key</Out> : 'Set a new password and get a new key'}{d.sam.key_end && <div className="pc-quiet">Key in use ends in {d.sam.key_end}{d.sam.key_made_on && `, made ${formatDate(d.sam.key_made_on)}`}</div>}</li>
        <li>Add the new key<KeyForm d={d} onSaved={onClose} /></li>
      </ol>}
      {j.sets === 'account' && <ol className="pc-steps">
        <li>{j.link ? <Out to={j.link}>Open System Accounts</Out> : 'Open System Accounts'}, then choose Actions and Renew Account</li>
        <li>Enter the new end date<AccountForm d={d} onSaved={onClose} /></li>
      </ol>}
      {own && <>
        {j.link && <p><Out to={j.link}>Open the site</Out></p>}
        {j.key === 'credential_links' && <><ol className="pc-steps"><li>Open each link</li><li>Replace it if the site moved</li></ol><ul className="pc-links">{d.links.map((l) => <LinkRow key={l.url} link={l} />)}</ul></>}
      </>}
      <Section title="Who does it"><Form layout="vertical" requiredMark={false} className="pc-two">
        {pick('Owner', owner, backup, (id) => assign({ owner_id: id, backup_id: backup }))}
        {pick('Backup', backup, owner, (id) => assign({ owner_id: owner, backup_id: id }))}
      </Form></Section>
    </Drawer>
  );
}

/** The key is sent once and then forgotten here, also when it was refused. The server tries it before it keeps it. */
function KeyForm({ d, onSaved }: { d: Upkeep; onSaved: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm<{ key: string; made_on: string; account_ends_on: string }>();
  const submit = async (v: { key: string; made_on: string; account_ends_on: string }) => { const saved = await save(`${ROOT}/sam-key`, 'POST', v, 'Key saved'); form.resetFields(['key']); if (saved) onSaved(); };
  return (
    <Form form={form} layout="vertical" disabled={busy} className="ss-gap-top" initialValues={{ made_on: d.today, account_ends_on: d.sam.account_ends_on }} onFinish={(v) => void submit(v)}>
      <Problem error={problem} />
      <Form.Item name="key" label="Key" rules={[{ required: true, whitespace: true, message: 'Key is required.' }]}><Input.Password autoComplete="new-password" maxLength={200} /></Form.Item>
      <div className="pc-two">
        <Form.Item name="made_on" label="Key made on" rules={[{ required: true, message: 'Key made on is required.' }]}><DayInput /></Form.Item>
        <Form.Item name="account_ends_on" label="Account ends on" rules={[{ required: true, message: 'Account ends on is required.' }]}><DayInput /></Form.Item>
      </div>
      <Button data-saves type="primary" htmlType="submit" loading={busy}>Test and save key</Button>
    </Form>
  );
}

function AccountForm({ d, onSaved }: { d: Upkeep; onSaved: () => void }) {
  const { save, busy, problem } = useSave();
  return (
    <Form layout="vertical" className="ss-gap-top" onFinish={(v: { account_ends_on: string }) => void save(`${ROOT}/sam-account`, 'POST', v, 'End date saved').then((ok) => { if (ok) onSaved(); })}>
      <Problem error={problem} />
      <Form.Item name="account_ends_on" label="Account ends on" extra={d.sam.account_ends_on ? `Now ${formatDate(d.sam.account_ends_on)}` : undefined} rules={[{ required: true, message: 'Account ends on is required.' }]}><DayInput /></Form.Item>
      <Button data-saves type="primary" htmlType="submit" loading={busy}>Save end date</Button>
    </Form>
  );
}

function LinkRow({ link: l }: { link: OfficialLink }) {
  const { save, busy, problem, clear } = useSave(); const [text, setText] = useState<string | null>(null); const now = l.new_url ?? l.url;
  const send = async (url: string | null) => { if (await save(`${ROOT}/links`, 'POST', { url: l.url, new_url: url }, 'Link saved')) setText(null); };
  return (
    <li>
      <div className="pc-link-row"><div><Out to={now}>{l.label}</Out><div className="pc-quiet">Used by {count(l.used, 'credential')}{l.new_url && l.by ? `, changed by ${l.by} ${formatDate(l.at)}` : ''}</div></div>
        {text === null && <Button size="small" aria-label={`Replace ${l.label}`} onClick={() => { clear(); setText(now); }}>Replace</Button>}</div>
      {text !== null && <div className="ss-gap-top"><Problem error={problem} /><Input type="url" autoFocus aria-label={`New address, ${l.label}`} maxLength={500} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} onPressEnter={() => void send(text.trim())} />
        <div className="pc-link-do">{l.new_url && <Button data-saves type="text" disabled={busy} onClick={() => void send(null)}>Use the original</Button>}<Button disabled={busy} onClick={() => setText(null)}>Cancel</Button><Button data-saves loading={busy} disabled={!text.trim()} onClick={() => void send(text.trim())}>Save link</Button></div></div>}
    </li>
  );
}
