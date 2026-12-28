// One playbook under way: its steps in order, each with who does it, until when and what shows that it was done. Precedents: Process Street's checklist runs, PagerDuty's incident page.
import { Button, Drawer, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { count, formatDate, formatDateTime } from '../../lib/format';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Columns, Facts, MoreActions, Notice, Page, Section, Side } from '../../ui/Page';
import { useConsole, type ConsoleOption } from '../api';
import { PageHead, Problem, QueryState, Status } from '../bits';
import { DayInput } from '../DayInput';
import { ReasonModal } from '../ReasonModal';
import { useSave } from '../useSave';
import { Cite, RUN_STATE, type PlaySource, type RunLine } from './PlaybooksPage';

interface Step { id: string; position: number; title: string; how: string | null; goes_to: string | null; auto: string | null; check: string | null; need: string | null; source: PlaySource | null; owner_id: string | null; owner: string | null; due_on: string; state: 'open' | 'done' | 'skipped'; proof: string | null; skip_reason: string | null; by_itself: boolean; done_at: string | null; done_by_name: string | null; late: boolean }
interface Note { id: string; step_id: string | null; text: string; by_name: string; at: string }
interface Run { run: Omit<RunLine, 'total' | 'settled' | 'late' | 'next' | 'next_due'> & { agency_id: string | null; lead_id: string | null; playbook_id: string; playbook_version: number; ended_by_name: string | null; stop_reason: string | null }; today: string; steps: Step[]; notes: Note[]; operators: ConsoleOption[]; may: boolean }
const lower = (s: string) => s.replace(/^./, (c) => c.toLowerCase());
const Go = ({ to, children }: { to: string; children: string }) => (to.startsWith('/') ? <Link to={to}>{children}</Link> : <a href={to} target="_blank" rel="noopener noreferrer">{children}</a>);

export function PlaybookRunPage() {
  const { id } = useParams(); const root = `/api/console/playbooks/runs/${id}`; const query = useConsole<Run>(['playbooks', 'run', id], root, { refetchInterval: 30_000, retry: false }); const [params, setParams] = useSearchParams(); const { save, busy, problem, clear } = useSave(); const [mode, setMode] = useState<'stop' | 'lead' | null>(null);
  const pick = (step: string | null) => { clear(); setParams(step ? { step } : {}, { replace: true }); };
  return (
    <Page cards sheet>
      <QueryState query={query}>{(d) => { const { run: r, steps, notes } = d; const open = steps.filter((s) => s.state === 'open'); const live = r.state === 'open'; const works = live && d.may; const one = steps.find((s) => s.id === params.get('step')); const next = [...open].sort((a, b) => a.due_on.localeCompare(b.due_on) || a.position - b.position)[0]; const late = steps.filter((s) => s.late).length; const whom = r.agency ?? r.user_name ?? 'SupportSync'; return <>
        <PageHead title={r.title} back={{ to: '/console/playbooks', label: 'Playbooks' }} status={<Status tone={RUN_STATE[r.state][1]}>{RUN_STATE[r.state][0]}</Status>} subtitle={[whom, r.subject].filter(Boolean).join(', ')} actions={<><MoreActions items={works ? [{ key: 'lead', label: 'Change the lead', onClick: () => { clear(); setMode('lead'); } }, { key: 'stop', label: 'Stop', onClick: () => { clear(); setMode('stop'); } }] : []}><Button icon={<Icon name="print" />} onClick={() => window.print()}>Print</Button></MoreActions>
          {works && <Button type="primary" disabled={open.length > 0} loading={busy && !mode && !one} onClick={() => void save(`${root}/finish`, 'POST', {}, 'Playbook finished')}>Finish</Button>}</>} />
        {!mode && !one && <Problem error={problem} />}
        <Notice of={[late > 0 && { tone: 'bad', title: `${count(late, 'step is', 'steps are')} late` }, r.state === 'stopped' && { tone: 'info', title: `Stopped by ${r.ended_by_name}, ${formatDate(r.ended_at)}`, why: r.stop_reason }]} />
        <Columns side={<Side title="About"><Facts items={[['For', r.agency_id ? <Link key="a" to={`/console/agencies/${r.agency_id}`}>{whom}</Link> : whom], ['Lead', r.lead ?? 'Nobody'], ['Started', `${formatDate(r.started_on)}, ${r.started_by_name}`], ['Steps', `${steps.length - open.length} of ${steps.length}`], r.state === 'done' && ['Finished', `${r.ended_by_name}, ${formatDateTime(r.ended_at)}`], ['Playbook', <Link key="p" to={`/console/playbooks?tab=guides&id=${r.playbook_id}`}>Version {r.playbook_version}</Link>]]} /></Side>}>
          <ol className="pc-play">{steps.map((s) => { const said = notes.filter((n) => n.step_id === s.id); return <li key={s.id} className={s.id === next?.id && live ? 'is-next' : undefined}>
            <span className="pc-play-mark">{s.state === 'done' ? <Icon name="check" label="Done" /> : s.state === 'skipped' ? <Icon name="close" label="Skipped" /> : <span>{s.position}</span>}</span>
            <div className="pc-play-body"><strong>{s.title}</strong>
              {s.state === 'open' && s.how && <p>{s.how}</p>}{s.source && <Cite s={s.source} />}
              <div className="pc-play-line">{s.state === 'open' ? <>{s.late ? <Status tone="bad">Late since {formatDate(s.due_on)}</Status> : s.due_on === d.today && live ? <Status tone="warn">Today</Status> : <span>Due {formatDate(s.due_on)}</span>}<span>{s.owner ?? 'Nobody'}</span>{s.check && <span>Finishes by itself</span>}</> : s.state === 'skipped' ? <span>Skipped by {s.done_by_name}, {formatDate(s.done_at)}: {s.skip_reason}</span> : <span>{s.by_itself ? 'Finished by itself' : `Done by ${s.done_by_name}`}, {formatDate(s.done_at)}</span>}</div>
              {s.proof && <p className="pc-text">{s.proof}</p>}{said.map((n) => <NoteLine key={n.id} n={n} />)}</div>
            <div className="pc-play-do">{works && s.state === 'open' && s.goes_to && <Go to={s.goes_to}>Open page</Go>}{works && s.state === 'open' && !s.auto ? <Button size="small" aria-label={`Mark as done: ${s.title}`} onClick={() => pick(s.id)}>Mark as done</Button> : <Button size="small" aria-label={`Details: ${s.title}`} onClick={() => pick(s.id)}>Details</Button>}</div>
          </li>; })}</ol>
          <Section title="Notes">{notes.filter((n) => !n.step_id).map((n) => <NoteLine key={n.id} n={n} />)}{works ? <NoteForm root={root} step={null} /> : !notes.some((n) => !n.step_id) && <p>No notes.</p>}</Section>
        </Columns>
        {one && <StepPanel key={`${one.id}:${one.state}`} s={one} d={d} root={root} works={works} notes={notes.filter((n) => n.step_id === one.id)} onClose={() => pick(null)} />}
        {mode === 'stop' && <ReasonModal title="Stop this playbook" act="Stop" danger busy={busy} error={problem} onClose={() => setMode(null)} onSend={(reason) => void save(`${root}/stop`, 'POST', { reason }, 'Playbook stopped').then((ok) => { if (ok) setMode(null); })} />}
        {mode === 'lead' && <Lead d={d} busy={busy} problem={problem} onClose={() => setMode(null)} onSave={(lead_id) => void save(`${root}/lead`, 'POST', { lead_id }, 'Lead changed').then((ok) => { if (ok) setMode(null); })} />}
      </>; }}</QueryState>
    </Page>
  );
}

const NoteLine = ({ n }: { n: Note }) => <div className="pc-play-note"><p className="pc-text">{n.text}</p><div className="pc-quiet">{n.by_name}, {formatDateTime(n.at)}</div></div>;
function NoteForm({ root, step }: { root: string; step: string | null }) {
  const { save, busy, problem } = useSave(); const [text, setText] = useState('');
  const send = async () => { if (await save(`${root}/notes`, 'POST', { text, step_id: step }, 'Note added')) setText(''); };
  return <div className="ss-gap-top"><Problem error={problem} /><Input.TextArea aria-label="Note" placeholder="Note, without a member’s name" autoSize={{ minRows: 2, maxRows: 8 }} maxLength={2000} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} /><div className="pc-link-do"><Button loading={busy} disabled={!text.trim()} onClick={() => void send()}>Add note</Button></div></div>;
}
function Lead({ d, busy, problem, onClose, onSave }: { d: Run; busy: boolean; problem: string | null; onClose: () => void; onSave: (id: string | null) => void }) {
  const [id, setId] = useState<string | null>(d.operators.find((o) => o.value === d.run.lead_id)?.value ?? null);
  return <Modal open title="Change the lead" onCancel={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => onSave(id)}>Change lead</Button></>}><Problem error={problem} /><Select allowClear aria-label="Lead" className="ss-full" placeholder="Nobody" value={id ?? undefined} options={d.operators} showSearch={searchBox(d.operators.length)} onChange={(v?: string) => setId(v ?? null)} /><p className="pc-quiet">Open steps of the earlier lead go along.</p></Modal>;
}

function StepPanel({ s, d, root, works, notes, onClose }: { s: Step; d: Run; root: string; works: boolean; notes: Note[]; onClose: () => void }) {
  const { save, busy, problem, clear } = useSave(); const [skip, setSkip] = useState(false); const [proof, setProof] = useState(''); const at = `${root}/steps/${s.id}`; const open = s.state === 'open' && works; const owner = d.operators.find((o) => o.value === s.owner_id)?.value ?? null;
  const send = async (body: unknown, done: string, close = true) => { if (await save(at, 'POST', body, done) && close) onClose(); };
  return (
    <Drawer open size={640} title={s.title} onClose={onClose} footer={works ? <div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button>{open && <Button disabled={busy} onClick={() => { clear(); setSkip(true); }}>Skip</Button>}{open && !s.auto && <Button type="primary" loading={busy && !skip} disabled={Boolean(s.need) && !proof.trim()} onClick={() => void send({ do: 'done', proof: proof.trim() || null }, 'Step done')}>Done</Button>}{s.state !== 'open' && !s.by_itself && <Button loading={busy} onClick={() => void send({ do: 'reopen' }, 'Step open again', false)}>Open again</Button>}</div> : null}>
      {!skip && <Problem error={problem} />}
      {s.how && <p>{s.how}</p>}{s.source && <p><Cite s={s.source} /></p>}{s.goes_to && <p><Go to={s.goes_to}>Open page</Go></p>}
      {open && s.check && <Notice of={[{ tone: 'info', title: 'Finishes by itself', why: `When ${lower(s.check)}.` }]} />}
      {s.state !== 'open' && <Facts items={[[s.state === 'skipped' ? 'Skipped' : 'Done', `${s.by_itself ? 'By itself' : s.done_by_name}, ${formatDateTime(s.done_at)}`], s.skip_reason && ['Reason', s.skip_reason], s.proof && [s.need ?? 'What was done', s.proof]]} />}
      {open ? <Form layout="vertical" requiredMark={false}>
        {!s.auto && <Form.Item label={s.need ?? 'What was done'} htmlFor="play-proof" extra="No member’s name"><Input.TextArea id="play-proof" autoSize={{ minRows: 2, maxRows: 10 }} maxLength={1000} value={proof} onChange={(e) => setProof(e.target.value)} /></Form.Item>}
        <div className="pc-two"><Form.Item label="Who does it"><Select allowClear aria-label="Who does it" className="ss-full" placeholder="Nobody" value={owner ?? undefined} disabled={busy} options={d.operators} showSearch={searchBox(d.operators.length)} onChange={(v?: string) => void send({ do: 'plan', owner_id: v ?? null, due_on: s.due_on }, 'Saved', false)} /></Form.Item>
          <Form.Item label="Due"><DayInput aria-label="Due" value={s.due_on} disabled={busy} onChange={(v) => { if (v) void send({ do: 'plan', owner_id: owner, due_on: v }, 'Saved', false); }} /></Form.Item></div>
      </Form> : s.state === 'open' && <Facts items={[['Who does it', s.owner ?? 'Nobody'], ['Due', formatDate(s.due_on)], s.need && ['Write down', s.need]]} />}
      <Section title="Notes">{notes.map((n) => <NoteLine key={n.id} n={n} />)}{works ? <NoteForm root={root} step={s.id} /> : !notes.length && <p>No notes.</p>}</Section>
      {skip && <ReasonModal title="Skip this step" act="Skip" busy={busy} error={problem} onClose={() => setSkip(false)} onSend={(reason) => void send({ do: 'skip', reason }, 'Step skipped')} />}
    </Drawer>
  );
}
