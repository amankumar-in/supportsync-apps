// Credentials › Exclusion checks, with saved proof. Follows Checkr: one button checks a person against every list, each list says where it stands,
// a similar name waits for a person's decision beside the facts it is compared with, and everything that was found can be opened again.
import { App, Button, Drawer, Form, Input, Modal, Progress, Skeleton, Upload } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { api, download } from '../../../lib/api';
import { formatDate, formatDateTime, formatNumber } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { DateInput } from '../../../platform/FieldInput';
import { Choose } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { MoreActions, Facts, Fold, Lead, Notice, Nothing, Standing as Status, type Tone } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { DropPage, failure, HowToSave, pagesForm, SiteLink, Step, Steps } from './OfficialPage';
import { SavedFile } from './SavedFile';
import { useWorkforce, useWorkforceRefresh } from './shared';

type Source = 'oig' | 'sam' | 'medical'; type State = 'never' | 'no_match' | 'not_a_match' | 'possible_match' | 'confirmed_match' | 'missing_proof'; type Standing = 'clear' | 'not_finished' | 'on_hold' | 'blocked';
interface OnList { list: Source; state: State; checked_on: string | null; due: boolean; screening_id: string | null; list_date: string | null }
interface Run { id: string; started_at: string; finished_at: string | null; total: number; done: number; user_ids: string[]; results: Record<string, { status: Standing | 'needs_name' | 'could_not_check'; why: string | null }> }
interface Row { user_id: string; name: string; title: string | null; image: string | null; start_date: string | null; names_confirmed: boolean; status: Standing; lists: OnList[] }
interface Overview { everyDays: number; today: string; me: string; mayManage: boolean; run: Run | null; lists: Array<{ list: Source; title: string; date: string | null; records: number | null; trouble: string | null }>; people: Row[] }
interface Listed { last: string; first: string; middle: string; aka: string; dob: string | null; dobFrom?: 'oig'; state: string; city: string; address?: string; work: string; since: string | null }
interface Compared { why: string; record: Listed; birthDate: 'same' | 'unknown' | 'different' }
interface Check { id: string; number: string; list: Source; result: 'no_match' | 'possible_match' | 'confirmed_match' | 'not_a_match'; checked_on: string | null; checked_by: string; automatic: boolean; ruled: boolean; names: string[]; list_date: string | null; decision: { note: string | null; by: string | null; at: string | null } | null; compared: Compared[]; needs_page: boolean; files: Array<{ id: string; kind: 'record' | 'decision' | 'page' | 'answer'; name: string; mime: string; by: string; at: string }> }
interface Names { first: string; middle: string; last: string; former: string[]; birth_date: string | null; confirmed: boolean }
interface One { user_id: string; name: string; npi: string | null; names: Names; searched: string[]; mayManage: boolean; self: boolean; director: boolean; trouble: Partial<Record<Source, string | null>>; status: Standing; lists: OnList[]; checks: Check[] }
interface Outcome { list: Source; state: State | 'could_not_check'; reason?: string }

const NAME: Record<Source, string> = { oig: 'OIG', sam: 'SAM.gov', medical: 'Medi-Cal' };
const SITE = { oig: 'https://exclusions.oig.hhs.gov/', sam: 'https://sam.gov/search/?index=ex' }; const STATE_FILE = 'https://data.chhs.ca.gov/dataset/provider-suspended-and-ineligible-list-s-i-list';
const STATE: Record<State | 'could_not_check', { tone: Tone; label: string }> = {
  never: { tone: 'none', label: 'Never checked' }, no_match: { tone: 'good', label: 'No match' }, not_a_match: { tone: 'good', label: 'Not the same person' }, possible_match: { tone: 'warn', label: 'Possible match' },
  confirmed_match: { tone: 'bad', label: 'Confirmed match' }, missing_proof: { tone: 'warn', label: 'Missing proof' }, could_not_check: { tone: 'warn', label: 'Couldn’t check' },
};
const passes = (l: OnList) => l.state === 'no_match' || l.state === 'not_a_match';
const standingOf = (p: Pick<Row, 'status' | 'lists' | 'names_confirmed'>): { tone: Tone; label: string } =>
  p.status === 'blocked' ? { tone: 'bad', label: 'Can’t start work' } : p.status === 'on_hold' ? { tone: 'warn', label: 'On hold for HR' } : p.lists.every((l) => l.state === 'never') ? { tone: 'none', label: 'Never checked' }
    : p.status === 'not_finished' ? { tone: 'warn', label: p.lists.some((l) => l.state === 'missing_proof') ? 'Missing proof' : 'Not finished' } : p.lists.some((l) => l.due) ? { tone: 'warn', label: 'Due' } : { tone: 'good', label: 'Passed' };
const whole = (r: Listed) => [r.first, r.middle, r.last].filter(Boolean).join(' '); const placeOf = (r: Listed) => r.address || [r.city, r.state].filter(Boolean).join(', ') || 'Not listed';
const born = (r: Listed) => (r.dob ? `${formatDate(r.dob)}${r.dobFrom ? ' (from the OIG list)' : ''}` : 'Not listed');
const since = (r: Listed) => (r.since ? (/^\d{4}-\d\d-\d\d$/.test(r.since) ? formatDate(r.since) : r.since) : 'Not listed');
const and = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

export function ExclusionChecks() {
  const [params, setParams] = useSearchParams(); const person = params.get('person'); const wanted = params.get('list'); const refresh = useWorkforceRefresh(); const { message } = App.useApp();
  const q = useWorkforce<Overview>('exclusions'); const [text, setText] = useState(''); const [view, setView] = useState<'all' | 'open'>('all'); const [round, setRound] = useState(false); const [lists, setLists] = useState(false); const [picking, setPicking] = useState(false); const [busy, setBusy] = useState(false);
  const phone = useSize() === 'phone';
  const running = Boolean(q.data?.run && !q.data.run.finished_at); const { refetch } = q;
  useEffect(() => { if (!running) return undefined; const t = window.setInterval(() => void refetch(), 1200); return () => window.clearInterval(t); }, [running, refetch]);
  const open = (id: string | null) => setParams((now) => { const next = new URLSearchParams(now); next.delete('list'); if (id) next.set('person', id); else next.delete('person'); return next; }, { replace: true });
  if (q.error) return <Nothing title="Could not load the exclusion checks" action={<Button onClick={() => void refetch()}>Try again</Button>}>{failure(q.error)}</Nothing>;
  if (!q.data) return <Skeleton active />;
  const d = q.data; const needs = (p: Row) => p.status !== 'clear' || p.lists.some((l) => l.due); const waiting = d.people.filter(needs); const fresh = d.people.filter((p) => p.lists.every((l) => l.state === 'never'));
  const rows = (view === 'open' ? waiting : d.people).filter((p) => p.name.toLowerCase().includes(text.trim().toLowerCase()));
  const everyone = async () => { setBusy(true); try { await api('/api/workforce/exclusions/everyone', { method: 'POST' }); await refetch(); setRound(true); } catch (e) { void message.error(failure(e)); } finally { setBusy(false); } };
  const missing = d.lists.filter((l) => l.trouble); const newHire = d.mayManage && fresh.length > 0 ? () => (fresh.length === 1 ? open(fresh[0]!.user_id) : setPicking(true)) : null;
  return (
    <div className="wf-stack l-flex l-col l-g16">
      <Notice of={[missing.length > 0 && { tone: 'warn', title: `The ${and(missing.map((l) => NAME[l.list]))} ${missing.length === 1 ? 'list isn’t' : 'lists aren’t'} ready`, why: missing.length === 1 && missing[0]!.list === 'medical' ? 'SupportSync has been told. You can load the state’s file for one person.' : 'SupportSync has been told. You can finish a check with a page from the official site.' }]} />
      <div className="wf-filters wf-checks">
        {d.people.length > 0 && <Choose view label="Show" value={view} onChange={setView} options={[{ value: 'all', label: `All (${d.people.length})` }, { value: 'open', label: `Needs attention (${waiting.length})` }]} />}
        {d.people.length > 7 && <Input.Search className="wf-search" allowClear aria-label="Search staff" placeholder="Search staff" value={text} onChange={(e) => setText(e.target.value)} />}
        <span className="wf-spacer" />
        <MoreActions items={[...(phone && newHire ? [{ key: 'new', label: 'Check a new hire', onClick: newHire }] : []), { key: 'lists', label: 'See the lists', onClick: () => setLists(true) }, ...(d.run && !running ? [{ key: 'last', label: 'Last results', onClick: () => setRound(true) }] : [])]} />
        {!phone && newHire && <Button onClick={newHire}>Check a new hire</Button>}
        {d.mayManage && d.people.length > 0 && <Button type="primary" loading={busy} onClick={() => (running ? setRound(true) : void everyone())}>{running ? `Checking, ${d.run!.done} of ${d.run!.total}` : 'Check everyone'}</Button>}
      </div>
      <DataTable opens={{ run: (r) => open(r.user_id) }} rowKey="user_id" size="middle" dataSource={rows} pagination={rows.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} cards={['Status']}
        locale={{ emptyText: text || view === 'open' ? 'Nobody needs attention' : 'No staff' }}
        columns={[
          { title: 'Staff member', key: 'n', render: (_, r) => <><strong>{r.name}</strong>{r.title && <span className="wf-sub l-quiet l-block l-small">{r.title}</span>}</> },
          ...d.lists.map(({ list }) => ({ title: NAME[list], key: list, render: (_: unknown, r: Row) => { const l = r.lists.find((x) => x.list === list)!; return passes(l) ? formatDate(l.checked_on) : <span className={l.state === 'never' ? 'l-quiet' : undefined}>{STATE[l.state].label}</span>; } })),
          { title: 'Status', key: 's', render: (_, r) => { const s = standingOf(r); return <Status tone={s.tone}>{s.label}</Status>; } },
        ]} />
      {person && <PersonDrawer key={person} userId={person} start={(['oig', 'sam', 'medical'] as Source[]).find((s) => wanted && (wanted === s || (s === 'oig' && wanted.startsWith('oig')) || (s === 'medical' && wanted.startsWith('medi')))) ?? null} onClose={() => { open(null); refresh(); }} />}
      {round && d.run && <Round run={d.run} people={d.people} onClose={() => setRound(false)} onOpen={(id) => { setRound(false); open(id); }} />}
      <Modal title="The lists" open={lists} onCancel={() => setLists(false)} footer={<Button onClick={() => setLists(false)}>Close</Button>}>
        <DataTable opens={null} rowKey="list" size="small" pagination={false} dataSource={d.lists} cards={['List from', 'Records']}
          columns={[{ title: 'List', key: 'l', render: (_, l) => <><b>{l.title}</b>{l.trouble && <span className="l-warn l-block l-small">{l.trouble}</span>}</> }, { title: 'List from', key: 'd', render: (_, l) => l.date ?? 'Not loaded' }, { title: 'Records', key: 'r', align: 'right', render: (_, l) => (l.records === null ? '' : formatNumber(l.records)) }]} />
      </Modal>
      <Modal title="Check a new hire" open={picking} onCancel={() => setPicking(false)} footer={<Button onClick={() => setPicking(false)}>Cancel</Button>}>
        <DataTable opens={{ run: (r) => { setPicking(false); open(r.user_id); } }} rowKey="user_id" size="small" pagination={fresh.length > 8 ? { pageSize: 8, showSizeChanger: false } : false} dataSource={fresh} cards={['Start date']}
          columns={[{ title: 'Staff member', key: 'n', render: (_, r) => <b>{r.name}</b> }, { title: 'Start date', key: 's', render: (_, r) => formatDate(r.start_date) }]} />
      </Modal>
    </div>
  );
}

// ---------- Everybody at once ----------
const ROUND: Record<string, string> = { not_finished: 'A check is still open.', on_hold: 'A similar name came up. HR needs to review it.', blocked: 'A match was confirmed. The director decides what’s next.', needs_name: 'Confirm the first and last name.', could_not_check: 'Couldn’t check.' };
function Round({ run, people, onClose, onOpen }: { run: Run; people: Row[]; onClose: () => void; onOpen: (userId: string) => void }) {
  const nameOf = (id: string) => people.find((p) => p.user_id === id)?.name ?? 'Former staff member'; const over = Boolean(run.finished_at);
  const good = run.user_ids.filter((id) => run.results[id]?.status === 'clear'); const open = run.user_ids.filter((id) => run.results[id] && run.results[id]!.status !== 'clear');
  return (
    <Drawer open size={640} title={over ? (open.length ? `${good.length} of ${run.total} passed` : 'Everyone passed') : 'Checking everyone'} onClose={onClose} footer={<div className="ss-drawer-footer"><Button onClick={onClose}>{over ? 'Close' : 'Keep checking in the background'}</Button></div>}>
      {!over && <div className="l-mb12" role="status"><p className="l-m0">{run.done} of {run.total}</p><Progress percent={Math.round((run.done / Math.max(1, run.total)) * 100)} showInfo={false} status="active" /></div>}
      {!over && <ul className="wf-round l-list">{run.user_ids.map((id) => { const r = run.results[id]; return <li key={id}><Icon name={!r ? 'clock' : r.status === 'clear' ? 'check' : 'warning'} /><span>{nameOf(id)}</span>{r && r.status !== 'clear' && <Status tone="warn">Needs attention</Status>}</li>; })}</ul>}
      {over && <>
        <p className="l-quiet">{formatDateTime(run.finished_at)}. Saved automatically to each person’s credentials.</p>
        {open.length > 0 && <><h3 className="ss-gap-top">Needs attention</h3><ul className="wf-round l-list">{open.map((id) => <li key={id}><div className="l-grow"><button type="button" className="wf-link l-strong" onClick={() => onOpen(id)}>{nameOf(id)}</button><span className="l-block l-quiet">{run.results[id]!.why ?? ROUND[run.results[id]!.status]}</span></div></li>)}</ul></>}
        {good.length > 0 && <><h3 className="ss-gap-top">Passed all the checks</h3><p className="l-quiet">You can add OIG’s or SAM.gov’s own page under a name. It’s optional.</p><ul className="wf-round l-list">{good.map((id) => <li key={id}><Icon name="check" /><button type="button" className="wf-link" onClick={() => onOpen(id)}>{nameOf(id)}</button></li>)}</ul></>}
      </>}
    </Drawer>
  );
}

// ---------- One person ----------
type Mode = { at: 'home' } | { at: 'names' } | { at: 'hand'; list: Source; extra?: boolean } | { at: 'review'; id: string } | { at: 'proof'; id: string };
function PersonDrawer({ userId, start, onClose }: { userId: string; start: Source | null; onClose: () => void }) {
  const q = useWorkforce<One>(`exclusions/people/${encodeURIComponent(userId)}`); const [mode, setMode] = useState<Mode>({ at: 'home' }); const [told, setTold] = useState<Outcome[]>([]); const [said, setSaid] = useState<string | null>(null); const [problem, setProblem] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const p = q.data; const go = (m: Mode, words: string | null = null) => { setProblem(null); setSaid(words); setMode(m); }; const home = (words: string | null = null) => go({ at: 'home' }, words);
  if (!p) return <Drawer open size={640} title="Exclusion checks" onClose={onClose}>{q.error ? <Nothing title="Could not load this person" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{failure(q.error)}</Nothing> : <Skeleton active />}</Drawer>;
  const base = `/api/workforce/exclusions/people/${encodeURIComponent(userId)}`; const first = p.names.first || p.name;
  const check = async () => { setBusy(true); setProblem(null); setSaid(null); try { setTold(await api<Outcome[]>(`${base}/check`, { method: 'POST' })); await q.refetch(); } catch (e) { setProblem(failure(e)); } finally { setBusy(false); } };
  const shared: Shared = { p, first, base, back: home, go, reload: async () => { await q.refetch(); } };
  if (!p.names.confirmed && p.mayManage) return <NamesForm {...shared} onClose={onClose} />;
  if (mode.at === 'names') return <NamesForm {...shared} onClose={onClose} />;
  if (mode.at === 'hand' && mode.list === 'medical') return <LoadFile {...shared} onClose={onClose} />;
  if (mode.at === 'hand') return <ByHand key={`${mode.list}${mode.extra ? 1 : 0}`} {...shared} list={mode.list as 'oig' | 'sam'} extra={mode.extra} said={said} onClose={onClose} />;
  if (mode.at === 'review') return <Review {...shared} check={p.checks.find((c) => c.id === mode.id)!} onClose={onClose} />;
  if (mode.at === 'proof') return <Proof {...shared} check={p.checks.find((c) => c.id === mode.id)!} onClose={onClose} />;
  const left = p.lists.filter((l) => !passes(l)); const never = p.lists.every((l) => l.state === 'never'); const due = p.lists.some((l) => l.due); const reason = (l: OnList) => told.find((o) => o.list === l.list && o.state === 'could_not_check')?.reason;
  const failed = (l: OnList) => Boolean(reason(l)) && (l.state === 'never' || l.state === 'missing_proof' || l.due);
  const head = p.status === 'blocked' ? { icon: 'warning' as const, tone: 'bad' as const, title: `Don’t start ${first}`, text: 'A match was confirmed. The director or administrator decides what to do.' }
    : p.status === 'on_hold' ? { icon: 'warning' as const, tone: 'warn' as const, title: `${first} is on hold`, text: `HR needs to review a name before ${first} can start.` }
    : p.status === 'clear' ? { icon: 'check' as const, tone: 'good' as const, title: `${first} passed all ${p.lists.length === 3 ? 'three' : p.lists.length} checks`, text: told.length ? `Saved automatically to ${first}’s credentials. You can move to the next hiring step.` : `Last checked ${formatDate(p.lists.map((l) => l.checked_on ?? '').sort()[0])}.` }
    : never && !told.length ? null : { icon: 'clock' as const, tone: 'warn' as const, title: `${left.length} ${left.length === 1 ? 'thing' : 'things'} left for ${first}`, text: told.length && p.lists.some(passes) ? `The finished checks were saved automatically to ${first}’s credentials.` : null };
  const older = p.checks.filter((c) => !p.lists.some((l) => l.screening_id === c.id)); const lacksPage = (l: OnList) => passes(l) && l.list !== 'medical' && !p.checks.find((c) => c.id === l.screening_id)?.files.some((f) => f.kind === 'page');
  const next = left.find((l) => l.state === 'possible_match' && !p.self) ?? null; const save = async () => { setBusy(true); try { await download(`${base}/proof`); } catch (e) { setProblem(failure(e)); } finally { setBusy(false); } };
  const main = p.mayManage && next ? <Button type="primary" onClick={() => go({ at: 'review', id: next.screening_id! })}>Review the match</Button> : p.mayManage && (never || due || told.length === 0) && p.status !== 'blocked' ? <Button type={never || due || p.status !== 'clear' ? 'primary' : 'default'} loading={busy} onClick={() => void check()}>{never ? `Check all ${p.lists.length === 3 ? 'three' : p.lists.length} lists` : 'Check again'}</Button> : null;
  return (
    <Drawer open size={640} title={p.name} onClose={onClose} footer={<div className="ss-drawer-footer">{p.checks.length > 0 && <Button loading={busy && !main} onClick={() => void save()}>Save all as PDF</Button>}<Button onClick={onClose}>Close</Button>{main}</div>}>
      <Notice of={[problem && { tone: 'bad', title: problem }, said && { tone: 'info', title: said }]} />
      {head && <Lead icon={head.icon} tone={head.tone === 'bad' ? 'bad' : undefined} title={head.title}>{head.text}</Lead>}
      <ul className="wf-lists l-list">
        {p.lists.map((l) => {
          const c = p.checks.find((x) => x.id === l.screening_id); const shown = failed(l) ? STATE.could_not_check : STATE[l.state]; const open = !passes(l) || l.due;
          return (
            <li key={l.list}>
              <div className="l-grow"><b>{NAME[l.list]}</b>
                <span className="l-block l-quiet l-small">{failed(l) ? reason(l) : l.state === 'possible_match' ? `Someone with a similar name is on this list. HR decides if it’s ${first}.` : l.checked_on ? `Checked ${formatDate(l.checked_on)}${l.list_date ? `, list from ${l.list_date}` : ''}` : null}</span></div>
              <Status tone={passes(l) && l.due ? 'warn' : shown.tone}>{passes(l) && l.due && !failed(l) ? 'Due' : shown.label}</Status>
              {c && l.state !== 'possible_match' && l.state !== 'missing_proof' && <Button type="link" size="small" onClick={() => go({ at: 'proof', id: c.id })}>View proof</Button>}
              {p.mayManage && !p.self && l.state === 'possible_match' && next?.list !== l.list && <Button size="small" onClick={() => go({ at: 'review', id: l.screening_id! })}>Review</Button>}
              {p.mayManage && !p.self && open && (l.list !== 'medical' || Boolean(p.trouble.medical)) && l.state !== 'possible_match' && l.state !== 'confirmed_match' && (failed(l) || p.trouble[l.list]) && <Button size="small" onClick={() => go({ at: 'hand', list: l.list })}>Finish this step</Button>}
            </li>
          );
        })}
      </ul>
      {p.self && (p.status === 'on_hold' || p.mayManage) && p.status !== 'clear' && <p className="l-quiet">Someone else has to review this. You can’t decide on your own name.</p>}
      {p.status === 'clear' && p.mayManage && !p.self && p.lists.some(lacksPage) && <div className="wf-optional">{p.lists.filter(lacksPage).map((l) => <Button key={l.list} type="link" size="small" onClick={() => go({ at: 'hand', list: l.list, extra: true })}>Optional: add {NAME[l.list]}’s own results page too</Button>)}{p.lists.some((l) => l.list === 'medical' && passes(l)) && <p className="l-quiet l-small">Medi-Cal is already done. The state only puts out a list, with no name search page, so there’s no page to add.</p>}</div>}
      <section className="pg-section"><header><h2>Names searched</h2>{p.mayManage && <Button type="link" size="small" onClick={() => go({ at: 'names' })}>Edit</Button>}</header>
        <Facts items={[['Names', p.searched.join(', ')], ['Birth date', p.names.birth_date ? formatDate(p.names.birth_date) : 'Not entered']]} /></section>
      {start && !told.length && p.status !== 'clear' && p.trouble[start] && <p className="l-quiet">{NAME[start]}: {p.trouble[start]}</p>}
      {older.length > 0 && <Fold title="Earlier checks" summary={String(older.length)}><DataTable opens={{ run: (c) => go({ at: 'proof', id: c.id }) }} rowKey="id" size="small" pagination={older.length > 10 ? { pageSize: 10, showSizeChanger: false } : false} dataSource={older} cards={['Checked', 'Result']}
        columns={[{ title: 'List', key: 'l', render: (_, c) => <b>{NAME[c.list]}</b> }, { title: 'Checked', key: 'c', render: (_, c) => formatDate(c.checked_on) }, { title: 'Result', key: 'r', render: (_, c) => <Status tone={STATE[c.result].tone}>{c.files.length ? STATE[c.result].label : 'Missing proof'}</Status> }]} /></Fold>}
    </Drawer>
  );
}

interface Shared { p: One; first: string; base: string; back: (words?: string | null) => void; go: (m: Mode, words?: string | null) => void; reload: () => Promise<void> }
/** One step of the person's panel: its problem stands over the buttons, and the words stay when it fails. */
function Panel({ title, onClose, onBack, back = 'Back', problem, main, second, children }: { title: string; onClose: () => void; onBack?: () => void; back?: string; problem?: string | null; main?: ReactNode; second?: ReactNode; children: ReactNode }) {
  return <Drawer open size={640} title={title} onClose={onBack ?? onClose} rootClassName="ss-form-drawer" footer={<>{problem && <p className="l-bad l-mb8" role="alert">{problem}</p>}<div className="ss-drawer-footer"><Button onClick={onBack ?? onClose}>{back}</Button>{second}{main}</div></>}>{children}</Drawer>;
}

function NamesForm({ p, base, back, reload, onClose }: Shared & { onClose: () => void }) {
  const [form] = Form.useForm<{ first: string; middle?: string; last: string; former?: string; birth_date?: string | null }>(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const set = p.names.confirmed;
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setProblem(null);
    try { await api(`${base}/names`, { json: { first: v.first, middle: v.middle || null, last: v.last, former: (v.former ?? '').split(',').map((x) => x.trim()).filter(Boolean), birth_date: v.birth_date || null } }); await reload(); back(set ? 'Names saved. Check again to search them.' : null); } catch (e) { setProblem(failure(e)); } finally { setBusy(false); }
  };
  return (
    <Panel title={set ? `Names of ${p.name}` : 'Confirm the name'} onClose={onClose} onBack={set ? () => back() : undefined} back="Cancel" problem={problem} main={<Button type="primary" loading={busy} onClick={() => void save()}>Save names</Button>}>
      <Form form={form} layout="vertical" initialValues={{ ...p.names, former: p.names.former.join(', ') }}>
        <div className="wf-form-grid"><Form.Item name="first" label="First name" rules={[{ required: true, whitespace: true, message: 'First name is required.' }]}><Input autoComplete="off" /></Form.Item><Form.Item name="last" label="Last name" rules={[{ required: true, whitespace: true, message: 'Last name is required.' }]}><Input autoComplete="off" /></Form.Item></div>
        <div className="wf-form-grid"><Form.Item name="middle" label="Middle name"><Input autoComplete="off" /></Form.Item><Form.Item name="birth_date" label="Birth date" extra="Helps rule out other people."><DateInput /></Form.Item></div>
        <Form.Item name="former" label="Former last names" extra="Maiden or married names, with a comma between them."><Input autoComplete="off" /></Form.Item>
      </Form>
    </Panel>
  );
}

const Next = ({ steps }: { steps: string[] }) => <div className="wf-next" aria-live="polite"><b>What happens next</b><ol>{steps.map((s) => <li key={s}>{s}</li>)}</ol></div>;

function ByHand({ p, first, base, back, go, reload, list, extra, said, onClose }: Shared & { list: 'oig' | 'sam'; extra?: boolean; said: string | null; onClose: () => void }) {
  const [files, setFiles] = useState<File[]>([]); const [answer, setAnswer] = useState<'no_match' | 'possible_match' | null>(null); const [missing, setMissing] = useState<string | null>(null); const [problem, setProblem] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const need = extra ? 1 : p.searched.length; const more = extra ? undefined : p.lists.find((l) => l.list !== list && !passes(l) && l.state !== 'possible_match' && l.state !== 'confirmed_match' && Boolean(p.trouble[l.list])); const reviewed = p.lists.find((l) => l.list === list)?.state === 'not_a_match';
  const save = async (on: boolean) => {
    if (files.length < need) { setMissing(need > 1 ? `Add ${need} pages here first, one for each name.` : 'Add your screenshot or PDF here first. Then save.'); return; }
    if (!answer) { setProblem('Choose what the page said.'); return; } setBusy(true); setProblem(null);
    try { await api(`${base}/by-hand`, { method: 'POST', body: pagesForm({ list, result: answer }, files) }); await reload(); const words = answer === 'no_match' ? `${NAME[list]} page saved` : null; if (on && more && answer === 'no_match') go({ at: 'hand', list: more.list }, words); else back(words); } catch (e) { setProblem(failure(e)); } finally { setBusy(false); }
  };
  const hold = answer === 'possible_match';
  return (
    <Panel title={extra ? `Add ${NAME[list]}’s own page` : `Finish the ${NAME[list]} check`} onClose={onClose} onBack={() => back()} problem={problem} second={more && !hold && <Button disabled={busy} onClick={() => void save(false)}>Save and finish later</Button>} main={<Button type="primary" loading={busy} onClick={() => void save(true)}>{hold ? 'Save and send to HR' : more ? `Save and go to ${NAME[more.list]}` : 'Save proof'}</Button>}>
      <Notice of={[said && { tone: 'info', title: said }]} />
      <Steps>
        <Step n={1} title={`Search ${NAME[list]}`}>
          <p>{p.searched.length > 1 ? <>Search each name: {p.searched.map((n, i) => <span key={n}>{i > 0 && ' and '}<b>{n}</b></span>)}. Save the results for each one.</> : <>Search <b>{p.searched[0]}</b>.</>}{list === 'sam' && <> Open <b>Excluded Individual</b>, enter the name, and click <b>Add Individual</b>.</>}</p>
          <SiteLink href={SITE[list]}>Open {NAME[list]}</SiteLink>
        </Step>
        <Step n={2} title="Take a screenshot, or save as PDF"><HowToSave /></Step>
        <Step n={3} title="Drop it here"><DropPage files={files} onChange={(f) => { setFiles(f); setMissing(null); }} missing={missing} busy={busy} /></Step>
        <Step n={4} title="What did it say?">
          <Choose label="What did it say?" value={answer} onChange={(v) => { setAnswer(v); setProblem(null); }} options={[{ value: 'no_match', label: reviewed && extra ? 'No new name' : list === 'sam' ? 'No matches found' : 'No results found' }, { value: 'possible_match', label: reviewed && extra ? 'It found a new name' : 'It found a name' }]} />
          {answer && <Next steps={hold ? ['Click Save and send to HR.', `${first} is on hold and can’t start work.`, `HR compares the details and decides if it’s ${first}.`] : [`${first} is clear on ${NAME[list]}.`, `The page goes to ${first}’s credentials.`]} />}
        </Step>
      </Steps>
    </Panel>
  );
}

/** Medi-Cal has no search page: while the shared list is not ready, the agency brings the state's file for this one person. */
function LoadFile({ first, base, back, reload, onClose }: Shared & { onClose: () => void }) {
  const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const send = async (file: File) => { setBusy(true); setProblem(null); try { const form = new FormData(); form.append('file', file); await api(`${base}/medi-cal-file`, { method: 'POST', body: form }); await reload(); back('Medi-Cal checked and saved'); } catch (e) { setProblem(failure(e)); } finally { setBusy(false); } };
  return (
    <Panel title="Finish the Medi-Cal check" onClose={onClose} onBack={() => back()} problem={problem}>
      <Steps>
        <Step n={1} title="Download the list"><p>On the state’s page, download the newest CSV file.</p><SiteLink href={STATE_FILE}>Open the state page</SiteLink></Step>
        <Step n={2} title="Drop it here"><div className="wf-drop"><Upload.Dragger accept=".csv" multiple={false} showUploadList={false} disabled={busy} beforeUpload={(f) => { void send(f as unknown as File); return false; }}><p>{busy ? `Checking ${first}…` : 'Drop the downloaded file here'}</p></Upload.Dragger></div></Step>
      </Steps>
    </Panel>
  );
}

function Review({ p, first, back, reload, check, onClose }: Shared & { check: Check; onClose: () => void }) {
  const m = check.compared; const other = m.length > 0 && m.every((x) => x.birthDate === 'different'); const same = m.some((x) => x.birthDate === 'same'); const oig = check.list === 'oig'; const correcting = check.result === 'confirmed_match';
  const [files, setFiles] = useState<File[]>([]); const [answer, setAnswer] = useState<'not_a_match' | 'confirmed_match' | null>(correcting ? 'not_a_match' : null); const [note, setNote] = useState(other && !correcting ? 'The birth dates are different.' : ''); const [missing, setMissing] = useState<string | null>(null); const [problem, setProblem] = useState<string | null>(null); const [asked, setAsked] = useState(false); const [busy, setBusy] = useState(false);
  const save = async () => {
    setAsked(true); if (!answer || !note.trim()) return; if (check.needs_page && !files.length) { setMissing('Add the page that shows the answer.'); return; }
    setBusy(true); setProblem(null); try { await api(`/api/workforce/exclusions/checks/${check.id}/decision`, { method: 'POST', body: pagesForm({ result: answer, note }, files) }); await reload(); back('Decision saved'); } catch (e) { setProblem(failure(e)); } finally { setBusy(false); }
  };
  const near = m.filter((x) => x.birthDate !== 'different'); const far = m.filter((x) => x.birthDate === 'different');
  return (
    <Panel title={correcting ? 'Correct this decision' : `Is this ${p.name}?`} onClose={onClose} onBack={() => back()} problem={problem} main={<Button type="primary" loading={busy} onClick={() => void save()}>Save decision</Button>}>
      {m.length > 0 && <Notice of={[other ? { tone: 'info', title: 'The birth dates are different', why: 'This looks like another person with a similar name, but you decide.' } : same ? { tone: 'bad', title: 'The birth dates are the same', why: 'This may be the same person.' } : { tone: 'warn', title: m.length > 3 ? 'Look closely' : 'There’s no birth date to compare', why: oig ? (p.names.birth_date ? null : `Go back and add ${first}’s birth date to rule people out.`) : 'Compare the names, places and work. If you can’t rule everyone out, stop and ask your director.' }]} />}
      {m.length === 0 && check.files.map((f) => <SavedFile key={f.id} path={`/api/workforce/exclusions/files/${f.id}`} name={f.name} mime={f.mime} open />)}
      {m.length > 3 ? <>
        <p><b>{m.length} similar names came up.</b> {far.length > 0 && `${far.length} ${far.length === 1 ? 'has' : 'have'} a different birth date from ${first}.`}{!p.names.birth_date && ' Go back and add a birth date to rule some out.'}</p>
        {near.length > 0 && <Many of={near} />}{far.length > 0 && <Fold title={`${far.length} with a different birth date`} open={!near.length}><Many of={far} /></Fold>}
      </> : m.map((x, i) => <SideBySide key={i} p={p} first={first} x={x} list={check.list} />)}
      {check.needs_page && <section className="pg-section"><header><h2>Confirm it first</h2></header>
        <Steps>
          {oig ? <Step n={1} title="Ask OIG"><p>Open the name, choose <b>Verify</b>, and enter the Social Security number there. Never enter it in SupportSync, and cover it if it shows on the page.</p><SiteLink href={SITE.oig}>Open OIG</SiteLink></Step> : <Step n={1} title="Ask the agency that runs this list" />}
          <Step n={2} title="Take a screenshot, or save as PDF"><HowToSave /></Step>
          <Step n={3} title="Drop it here"><DropPage files={files} onChange={(f) => { setFiles(f); setMissing(null); }} missing={missing} busy={busy} label="Paste or drop the page that shows the answer" /></Step>
        </Steps></section>}
      <section className="pg-section"><header><h2>Your decision</h2></header>
        <Form layout="vertical" component="div">
          {!correcting && <Form.Item label="Is it the same person?" required validateStatus={asked && !answer ? 'error' : undefined} help={asked && !answer ? 'Choose one.' : undefined}><Choose label="Your decision" value={answer} onChange={(v) => { setAnswer(v); setProblem(null); }} options={[{ value: 'not_a_match', label: 'Not the same person' }, { value: 'confirmed_match', label: 'It’s the same person' }]} /></Form.Item>}
          {answer && <Next steps={answer === 'not_a_match' ? [`${first} is clear on ${NAME[check.list]}.`, `The hold ends when nothing else is open for ${first}.`] : [`${first} stays on hold and can’t start work.`, 'The director or administrator gets an alert and decides what to do.']} />}
          <Form.Item label="Reason" required validateStatus={asked && !note.trim() ? 'error' : undefined} help={asked && !note.trim() ? 'Reason is required.' : undefined}><Input.TextArea aria-label="Reason" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></Form.Item>
        </Form></section>
    </Panel>
  );
}
function SideBySide({ p, first, x, list }: { p: One; first: string; x: Compared; list: Source }) {
  const r = x.record; const rows: Array<[string, string, string]> = [['Name', p.searched[0] ?? p.name, whole(r)], ['Birth date', p.names.birth_date ? formatDate(p.names.birth_date) : 'Not entered', born(r)], ['Place', '', placeOf(r)], ['Work', '', r.work || 'Not listed'], ['Listed since', '', since(r)], ...(r.aka ? [['Other names', p.names.former.join(', '), r.aka.replaceAll('|', ',')] as [string, string, string]] : [])];
  return (
    <div className="wf-compare"><table><thead><tr><td /><th scope="col">{first}</th><th scope="col">On the {NAME[list]} list</th></tr></thead><tbody>{rows.map(([k, a, b]) => <tr key={k}><th scope="row">{k}</th><td>{a}</td><td>{b}</td></tr>)}</tbody></table>
      <p className="l-quiet l-small">Why it came up: {x.why.charAt(0).toLowerCase() + x.why.slice(1)}</p></div>
  );
}
const Many = ({ of }: { of: Compared[] }) => <DataTable opens={null} rowKey={(x) => of.indexOf(x)} size="small" dataSource={of} pagination={of.length > 20 ? { pageSize: 20, showSizeChanger: false } : false} cards={['Birth date', 'Place']}
  columns={[{ title: 'On the list', key: 'n', render: (_, x) => <><b>{whole(x.record)}</b>{x.record.aka && <span className="l-block l-quiet l-small l-any">Also: {x.record.aka.replaceAll('|', ',')}</span>}</> }, { title: 'Place', key: 'p', render: (_, x) => <>{placeOf(x.record)}{x.record.work && <span className="l-block l-quiet l-small">{x.record.work}</span>}</> }, { title: 'Birth date', key: 'b', render: (_, x) => born(x.record) }]} />;

const KIND = { record: 'Record of the check', decision: 'Record of the decision', page: 'Page from the official site', answer: 'Page behind the decision' };
function Proof({ p, back, go, check: c, onClose }: Shared & { check: Check; onClose: () => void }) {
  return (
    <Panel title={`${NAME[c.list]}, ${formatDate(c.checked_on)}`} onClose={onClose} onBack={() => back()} main={c.result === 'confirmed_match' && p.director && !p.self && p.mayManage ? <Button onClick={() => go({ at: 'review', id: c.id })}>Correct this decision</Button> : null}>
      <Facts items={[['Result', <Status key="s" tone={STATE[c.result].tone}>{STATE[c.result].label}</Status>], ['Checked by', c.checked_by], c.names.length > 0 && ['Names searched', c.names.join(', ')], c.list_date && ['List from', c.list_date], c.decision && ['Decided by', `${c.decision.by ?? 'HR'}${c.decision.at ? `, ${formatDateTime(c.decision.at)}` : ''}`], c.decision?.note && ['Reason', <span key="n" className="l-preline">{c.decision.note}</span>]]} />
      <section className="pg-section"><header><h2>Saved proof</h2></header>{c.files.length === 0 ? <p className="l-quiet">Missing proof. Check again to save it.</p> : c.files.map((f, i) => <SavedFile key={f.id} path={`/api/workforce/exclusions/files/${f.id}`} name={KIND[f.kind]} note={`${f.by}, ${formatDateTime(f.at)}`} mime={f.mime} open={i === 0} />)}</section>
      {c.compared.length > 0 && <Fold title="Names compared" summary={String(c.compared.length)}><Many of={c.compared} /></Fold>}
    </Panel>
  );
}
