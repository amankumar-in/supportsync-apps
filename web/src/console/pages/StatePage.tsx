// One state: its programs with the source of every fact, the score and what differs from California, the checklist with its gates, and the sources.
// Precedents: Salesforce's opportunity page (stage, next step, one main action) and Vanta's control page (what is missing is named).
import { Button, Space, Tabs } from 'antd';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { count, formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Columns, Facts, MoreActions, Notice, Nothing, Page, Section, Side, Status } from '../../ui/Page';
import { useConsole, useOperator } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { ReasonModal } from '../ReasonModal';
import { useSave } from '../useSave';
import { AskModal, EditModal, FactDrawer, GapModal, NotNowModal, QuestionModal, ScoreModal, StepModal, StopModal } from './StateForms';
import { GAPS, StageTag, Sure, WHOM, type Certainty, type Fact, type Factor, type Gap, type MethodLine, type Question, type Score, type Stage, type Stop } from './state-parts';
import type { Watch } from './WatchDrawer';

interface Missing { kind: string; key: string; text: string }
interface Move { to: Stage; label: string; back: boolean; missing: string[] }
interface Source { title: string; link: string | null; dated: string | null; checkedOn: string | null; certainty: Certainty; facts: number }
interface Detail { code: string; name: string; stage: Stage; stageSince: string; base: boolean; ownerId: string | null; owner: string | null; nextStep: string | null; next: string | null; again: string | null; notNow: string | null; today: string; people: Array<{ value: string; label: string }>; waiting: { id: string; by: string; gate: string } | null; score: Score | null; factors: Factor[]; facts: Fact[]; gaps: Gap[]; questions: Question[]; sources: Source[]; watches: Watch[]; events: Array<{ at: string; by_name: string; what: string }>; gate: { key: string; title: string; question: string; missing: Missing[] } | null; moves: Move[]; method: MethodLine[]; stops: Stop[] }
type Open = { fact: Fact | null; program?: string } | { factor: Factor } | { gap: Gap | null } | { question: Question | null } | { step: MethodLine } | { stop: Stop } | { back: Move } | 'edit' | 'not' | 'ask' | null;
const quiet = (words: string) => <span className="pc-quiet">{words}</span>; const Out = ({ to, children }: { to: string; children: string }) => <a href={to} target="_blank" rel="noopener noreferrer">{children}</a>;

export function StatePage() {
  const { id = '' } = useParams(); const root = `/api/console/states/${id}`; const query = useConsole<Detail>(['states', id], root); const { data: me } = useOperator(); const may = Boolean(me?.keys.includes('readiness.manage') && !me.scopeAgencyId);
  const { save, busy, problem, clear } = useSave(); const [params, setParams] = useSearchParams(); const [open, setOpen] = useState<Open>(null); const close = () => setOpen(null); const tab = params.get('tab') ?? 'programs'; const show = (t: string) => setParams(t === 'programs' ? {} : { tab: t }, { replace: true });
  const move = (m: Move) => { clear(); if (m.back) setOpen({ back: m }); else void save(`${root}/stage`, 'POST', { to: m.to }, 'Stage changed'); };
  return (
    <Page>
      <QueryState query={query}>{(d) => {
        const free = may && !d.waiting; const works = free && !d.base; const forward = d.moves.find((m) => !m.back); const lacks = d.gate ? d.gate.missing.map((m) => m.text) : forward?.missing ?? []; const stopped = d.gate?.missing.some((m) => m.text.startsWith('This stops it')); const gateName = d.gate && `gate ${d.gate.key.toUpperCase()}`; const programs = [...new Set(d.facts.map((f) => f.program))];
        // The one solid button is the next stage. At a gate it asks a second person; while something is missing it cannot be pressed, and the notice says what.
        const next = !works ? null : d.gate ? <Button type="primary" disabled={lacks.length > 0} onClick={() => setOpen('ask')}>Ask for a decision</Button> : forward && <Button data-saves type="primary" loading={busy} disabled={lacks.length > 0} onClick={() => move(forward)}>{forward.label}</Button>;
        const more = [may && { key: 'edit', label: 'Edit', onClick: () => setOpen('edit') }, ...(works ? d.moves.filter((m) => m.back).map((m) => ({ key: m.to, label: m.label, onClick: () => move(m) })) : []), works && d.stage !== 'not_now' && { key: 'not', label: 'Not now', onClick: () => setOpen('not') }].filter((x) => x !== false);
        const gaps = <>{GAPS.map((k, i) => { const rows = d.gaps.filter((g) => g.kind === k.value); return <Section key={k.value} title={k.label} count={rows.length} extra={may && i === 0 && <Button size="small" onClick={() => setOpen({ gap: null })}>Add a line</Button>}><DataTable<Gap> rowKey="id" pagination={false} scroll={{ x: 'max-content' }} cards={['Note']} dataSource={rows} opens={may ? { run: (g) => setOpen({ gap: g }) } : null} locale={{ emptyText: 'Nothing' }} columns={[{ title: 'What', render: (_, g) => <strong>{g.title}</strong> }, { title: 'Note', render: (_, g) => <>{g.note}{!d.base && !g.own && <div className="pc-quiet">As for every state</div>}</> }]} /></Section>; })}</>;
        return <>
          <PageHead title={d.name} status={<StageTag stage={d.stage} />} back={{ to: '/console/states', label: 'States' }} actions={<>{more.length > 0 && <MoreActions items={more} />}{next}</>} />
          <Notice of={[d.waiting && { tone: 'info', title: `${d.waiting.by} asked for a decision on gate ${d.waiting.gate.toUpperCase()}`, action: <Link to="/console/approvals">Open approvals</Link> }, d.notNow && { tone: 'info', title: `Not now: ${d.notNow}` }, d.again && d.again <= d.today && { tone: 'warn', title: `Look again was due on ${formatDate(d.again)}` },
            !d.waiting && !d.base && lacks.length > 0 && { tone: stopped ? 'warn' : 'info', title: gateName ? `Not ready for ${gateName}` : `Not ready: ${forward?.label.toLowerCase()}`, why: `${lacks.slice(0, 3).join('. ')}${lacks.length > 3 ? `. And ${lacks.length - 3} more` : ''}`, action: tab !== 'checklist' && <Button type="link" onClick={() => show('checklist')}>Open checklist</Button> }]} />
          {!(open && typeof open === 'object' && 'back' in open) && <Problem error={problem} />}
          <Columns side={<>
            <Side title="Overview" extra={may && <Button type="link" size="small" onClick={() => setOpen('edit')}>Edit</Button>}><Facts items={[!d.base && ['Score', d.score ? <>{d.score.points} of {d.score.of}<div className="pc-quiet">{d.score.unknown ? `${d.score.unknown} not known` : 'All known'}{d.score.first && ', first judgment'}</div></> : 'Not scored'], ['In this stage since', formatDate(d.stageSince)], ['Next step', d.next ?? 'None'], ['Owner', d.owner ?? 'Nobody'], d.again && ['Look again on', formatDate(d.again)]]} /></Side>
            {d.events.length > 0 && <Side title="History">{d.events.map((e, i) => <div key={i} className="pc-place-line">{e.what}<div className="pc-quiet">{e.by_name}, {formatDateTime(e.at)}</div></div>)}</Side>}
          </>}>
            {d.base ? gaps : <Tabs activeKey={tab} onChange={show} destroyOnHidden items={[
              { key: 'programs', label: 'Programs', children: <>
                {programs.length ? programs.map((p) => <Section key={p} title={p} extra={may && <Button size="small" aria-label={`Add a fact, ${p}`} onClick={() => setOpen({ fact: null, program: p })}>Add a fact</Button>}><DataTable<Fact> rowKey="id" pagination={false} scroll={{ x: 'max-content' }} cards={['Answer', 'How sure', 'Source']} dataSource={d.facts.filter((f) => f.program === p)} opens={may ? { run: (f) => setOpen({ fact: f }) } : null} columns={[
                  { title: 'Question', render: (_, f) => <strong>{f.label}</strong> }, { title: 'Answer', render: (_, f) => f.value ?? quiet('Not known') }, { title: 'How sure', render: (_, f) => <Sure of={f.certainty} /> },
                  { title: 'Source', render: (_, f) => <>{f.sourceLink ? <Out to={f.sourceLink}>{f.sourceTitle ?? 'Open the source'}</Out> : f.sourceTitle ?? (f.certainty === 'unconfirmed' ? '' : quiet('Source not recorded'))}{f.sourceDated && <div className="pc-quiet">Page dated {f.sourceDated}</div>}{f.checkedOn && <div className="pc-quiet">Checked {formatDate(f.checkedOn)}</div>}</> },
                ]} /></Section>) : <Nothing title="No facts" action={may && <Button onClick={() => setOpen({ fact: null })}>Add a fact</Button>} />}
                <Section title="Questions to ask" extra={may && <Button size="small" onClick={() => setOpen({ question: null })}>Add a question</Button>}><DataTable<Question> rowKey="id" pagination={false} scroll={{ x: 'max-content' }} cards={['Ask', 'Answer']} dataSource={d.questions} opens={may ? { run: (x) => setOpen({ question: x }) } : null} locale={{ emptyText: 'No questions' }} columns={[
                  { title: 'Question', render: (_, x) => <strong>{x.question}</strong> }, { title: 'Ask', render: (_, x) => WHOM.find((w) => w.value === x.whom)?.label }, { title: 'Answer', render: (_, x) => (x.answer ? <>{x.answer}<div className="pc-quiet">{x.answeredBy}, {formatDate(x.answeredAt)}</div></> : quiet('Open')) } ]} /></Section>
              </> },
              { key: 'score', label: 'Score and gaps', children: <>
                <Section title="Score"><DataTable<Factor> rowKey="key" pagination={false} scroll={{ x: 'max-content' }} cards={['Points', 'Reason']} dataSource={d.factors} opens={free ? { run: (f) => setOpen({ factor: f }) } : null} columns={[
                  { title: 'Factor', render: (_, f) => <strong>{f.label}</strong> }, { title: 'Points', render: (_, f) => (f.points === null ? f.reason ? <Status tone="warn">Not known</Status> : quiet('Not scored') : <>{f.points} of 2<div className="pc-quiet">{f.scale[f.points]}</div></>) }, { title: 'Reason', render: (_, f) => f.reason && <>{f.reason}<div className="pc-quiet">{f.first ? 'First judgment' : `${f.by}, ${formatDate(f.at)}`}</div></> } ]} /></Section>
                {gaps}</> },
              { key: 'checklist', label: 'Checklist', children: <Checklist d={d} may={free} onOpen={setOpen} /> },
              { key: 'sources', label: 'Sources', children: <>
                <Section title="Documents" count={d.sources.length}><DataTable<Source> rowKey={(s) => `${s.link}${s.title}`} pagination={false} scroll={{ x: 'max-content' }} cards={['How sure', 'Checked']} dataSource={d.sources} opens={null} locale={{ emptyText: 'No sources' }} columns={[{ title: 'Source', render: (_, s) => (s.link ? <Out to={s.link}>{s.title}</Out> : s.title) }, { title: 'Date on the page', render: (_, s) => s.dated ?? quiet('None') }, { title: 'Checked', render: (_, s) => (s.checkedOn ? formatDate(s.checkedOn) : '') }, { title: 'How sure', render: (_, s) => <Sure of={s.certainty} /> }, { title: 'Facts', align: 'right', dataIndex: 'facts' }]} /></Section>
                <Section title="Pages to watch" count={d.watches.length} extra={<Link to="/console/states?view=lookout">Open lookout</Link>}><DataTable<Watch> rowKey="id" pagination={false} scroll={{ x: 'max-content' }} cards={['Next look']} dataSource={d.watches} opens={null} locale={{ emptyText: 'No pages' }} columns={[{ title: 'Page', render: (_, w) => <><Out to={w.link}>{w.title}</Out><div className="pc-quiet">{w.publisher}</div></> }, { title: 'How often', render: (_, w) => `Every ${count(w.every, 'day')}` }, { title: 'Next look', render: (_, w) => (w.late ? <Status tone="bad">Late since {formatDate(w.due)}</Status> : formatDate(w.due)) }]} /></Section>
              </> },
            ]} />}
          </Columns>
          {open === 'edit' && <EditModal root={root} people={d.people} mustLook={d.stage === 'not_now'} start={{ owner_id: d.ownerId, next_step: d.nextStep, look_again_on: d.again }} onClose={close} />}{open === 'not' && <NotNowModal root={root} onClose={close} />}{open === 'ask' && d.gate && <AskModal root={root} gate={d.gate} onClose={close} />}
          {open && typeof open === 'object' && <>
            {'fact' in open && <FactDrawer root={root} fact={open.fact} program={open.program} programs={programs} today={d.today} onClose={close} />}{'factor' in open && <ScoreModal root={root} factor={open.factor} onClose={close} />}{'gap' in open && <GapModal root={root} gap={open.gap} base={d.base} onClose={close} />}{'question' in open && <QuestionModal root={root} question={open.question} onClose={close} />}
            {'step' in open && <StepModal root={root} step={open.step} onClose={close} />}{'stop' in open && <StopModal root={root} stop={open.stop} onClose={close} />}
            {'back' in open && <ReasonModal title={open.back.label} act={open.back.label} busy={busy} error={problem} onClose={close} onSend={async (reason) => { if (await save(`${root}/stage`, 'POST', { to: open.back.to, reason }, 'Stage changed')) close(); }} />}
          </>}
        </>;
      }}</QueryState>
    </Page>
  );
}

/** The method in its order. What always stops us is asked under the first gate that needs the answer. */
function Checklist({ d, may, onOpen }: { d: Detail; may: boolean; onOpen: (o: Open) => void }) {
  let n = 0; const next = d.method.find((m) => !m.done)?.key;
  return (
    <ol className="pc-play" aria-label="Checklist">{d.method.map((m) => { const gate = m.kind === 'gate'; if (!gate) n++; const lacks = gate && d.gate?.key === m.key ? d.gate.missing : []; const waits = gate && d.waiting?.gate === m.key; const stops = gate ? d.stops.filter((s) => s.from === m.key) : [];
      return <li key={`${m.kind}${m.key}`} className={m.key === next ? 'is-next' : undefined}>
        <span className="pc-play-mark" aria-hidden>{gate ? m.key.toUpperCase() : n}</span>
        <div className="pc-play-body">
          <Space wrap><strong>{gate ? `Gate ${m.key.toUpperCase()}: ${m.title}` : m.title}</strong>{m.done ? <Status tone="good">{gate ? 'Passed' : 'Done'}</Status> : waits ? <Status tone="info">Waiting for a decision</Status> : m.locked ? <Status tone="none">After the gate</Status> : null}</Space>
          <p>{m.text}</p>{m.confirms && <div className="pc-play-line">Confirmed by: {m.confirms.replace(/^[AT]/, (c) => c.toLowerCase())}</div>}
          {m.done && <div className="pc-play-note"><p>{m.done.note}</p><div className="pc-quiet">{m.done.askedBy ? `Asked by ${m.done.askedBy}, agreed by ${m.done.by}` : m.done.by}, {formatDate(m.done.at)}</div></div>}
          {stops.length > 0 && <ul className="pc-state-stops" aria-label="What always stops us">{stops.map((s) => <li key={s.key}><div>{s.text}{s.note && <div className="pc-quiet">{s.note} ({s.by}, {formatDate(s.at)})</div>}</div><Space wrap>{s.answer === 'clear' ? <Status tone="good">No</Status> : s.answer === 'stop' ? <Status tone="bad">Yes, it stops us</Status> : <Status tone="warn">Not answered</Status>}{may && <Button size="small" aria-label={`Answer: ${s.text}`} onClick={() => onOpen({ stop: s })}>{s.answer ? 'Change' : 'Answer'}</Button>}</Space></li>)}</ul>}
          {lacks.length > 0 && <div><strong>Still missing</strong><ul className="pc-state-lacks">{lacks.map((l) => <li key={l.kind + l.key}>{l.text}</li>)}</ul></div>}
        </div>
        <div className="pc-play-do">{may && !gate && (!m.locked || m.done) && <Button size="small" aria-label={`${m.done ? 'Change' : 'Mark as done'}: ${m.title}`} onClick={() => onOpen({ step: m })}>{m.done ? 'Change' : 'Mark as done'}</Button>}</div>
      </li>; })}</ol>
  );
}
