// The assistant beside the page. Precedent: the Microsoft Copilot side panel (the owner approved the pictures on 2026-12-22): the
// page stays in use at the left, the steps taken are listed with checks, a step that cannot be undone shows a card with its
// facts and one button, and questions come with answers to choose. On a phone it fills the screen.
import { Icon } from '../../ui/Icon';
import { ArrowUpOutlined, AudioOutlined, CheckOutlined, ClockCircleOutlined, CloseOutlined, EllipsisOutlined, LoadingOutlined, PaperClipOutlined, PlusOutlined, WarningOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Dropdown, Input, Select, Skeleton, Tag, Tooltip, type InputRef } from 'antd';
import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import '../../styles/assistant.css';
import { api, ApiError } from '../../lib/api';
import { act } from '../cards/data';
import { formatDate, fromNow } from '../../lib/format';
import { uploadFile } from '../documents/api';
import { startSpeechCapture, type SpeechCapture } from '../visits/speechCapture';
import { DateInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { complete, type Answer, type Ask as CardAsk, type Shown } from './browser';
import { ABOUT_KEY, aboutRules, type CardHere, type CardStep, type Chat, type Item, type Question, type StepItem } from './useChat';
import { Words } from './Words';
import { AnswerReport } from './AnswerReport';

const ReportAnswer = lazy(() => import('../reports/ReportAnswer').then((m) => ({ default: m.ReportAnswer })));

export interface Overview { problem: string | null; dictation: boolean; /** Support access: questions about rules only. */ library_only?: boolean; conversations: Array<{ id: string; title: string; updated_at: string }> }
export const useAssistant = () => useQuery({ queryKey: ['assistant'], queryFn: () => api<Overview>('/api/assistant'), staleTime: 60_000 });
export const Spark = () => <Icon name="ai" size={20} className="ss-icon-ai" />;
const said = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

const listed = (parts: string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);
/** "Read 6 notes and 2 assessments": each record once, however often it was read. */
function readLine(steps: StepItem[]): string | null {
  const kinds = new Map<string, { one: string; ids: Set<string> }>(); for (const s of steps) if (s.ok && s.read) { const k = kinds.get(s.read.many) ?? { one: s.read.one, ids: new Set<string>() }; for (const id of s.read.ids) k.ids.add(id); kinds.set(s.read.many, k); }
  const parts = [...kinds].sort((a, b) => b[1].ids.size - a[1].ids.size).slice(0, 3).map(([many, k]) => `${k.ids.size} ${k.ids.size === 1 ? k.one : many}`); return parts.length ? `Read ${listed(parts)}` : null;
}
/** Eight changed goals are one line: "Changed 8 goals". */
function grouped(steps: StepItem[]): StepItem[] {
  const count = new Map<string, Set<string>>(); const key = (s: StepItem) => (s.did ? `${s.did.verb} ${s.did.many}` : ''); for (const s of steps) if (s.did) count.set(key(s), (count.get(key(s)) ?? new Set<string>()).add(s.did.id ?? s.title)); const said_ = new Set<string>();
  return steps.flatMap((s) => { if (!s.did) return [s]; const n = count.get(key(s))!.size; if (said_.has(key(s))) return []; said_.add(key(s)); if (n === 1) return [s]; return [{ kind: 'step' as const, title: `${s.did!.verb} ${n} ${s.did!.many}`, ok: true }]; });
}
const LOOKS = /^(Read|Found|Looked|Counted|Searched|Asked|Checked the|Previewed|Compared)\b/;
/** What came of the work: one line for what was read, then what was changed. Every single step is there on request. A card brings its own lines. */
function Steps({ items, working, card }: { items: StepItem[]; working?: string | null; card?: boolean }) {
  const [all, setAll] = useState(false);
  const last = items.filter((s, i) => !s.one || !items.slice(i + 1).some((x) => x.one === s.one)); const own = last.filter((s) => s.one); const read = card && own.length ? null : readLine(items);
  const did = card && own.length ? own : last.filter((s) => (s.one || !s.read) && !(s.ok && !s.one && LOOKS.test(s.title)) && s.ok); const short: StepItem[] = [...(read ? [{ kind: 'step' as const, title: read, ok: true }] : []), ...grouped(did).slice(-4)];
  const shown = all || (!short.length && items.length < 5) ? items : short; const hidden = items.length - shown.length;
  return (
    <ul className="as-done">
      {shown.map((s, i) => <li key={i} className={s.ok ? undefined : 'is-failed'}>{s.ok ? <CheckOutlined /> : <WarningOutlined />}<span>{s.title}{s.link && <>. <Link to={s.link.path}>{s.link.title}</Link></>}</span></li>)}
      {working && <li className="is-working"><LoadingOutlined /><span>{working}</span></li>}
      {!all && !working && hidden > 0 && items.length > 3 && <li><Button type="link" size="small" onClick={() => setAll(true)}>Show all {items.length} steps</Button></li>}
    </ul>
  );
}

const ENDED: Partial<Record<CardStep['status'], ReactNode>> = { done: <Tag color="green">Done</Tag>, cancelled: <Tag>Canceled</Tag>, expired: <Tag>Expired</Tag>, failed: <Tag color="red">Not done</Tag>, running: <Tag color="blue">Working</Tag>, unknown: <Tag color="orange">Check this</Tag> };

/** A link, a code or a short answer that came back to this browser. It is shown here and kept nowhere. */
function Given({ items }: { items: Shown[] }) {
  const { message } = App.useApp(); const copy = async (value: string) => { try { await navigator.clipboard.writeText(value); void message.success('Copied'); } catch { void message.error('Could not copy. Select the text and copy it.'); } };
  return (
    <div className="as-given">
      {items.map((x, i) => (x.kind === 'text' ? <div key={i} className="as-fact"><span>{x.label}</span><span>{x.value}</span></div> : (
        <div key={i}>
          <span className="as-label">{x.label}</span>
          <div className="as-secret"><Input readOnly value={x.value} aria-label={x.label} onFocus={(e) => e.target.select()} /><Button onClick={() => void copy(x.value)}>Copy</Button>{x.kind === 'link' && <Button href={x.value} target="_blank" rel="noopener noreferrer">Open</Button>}</div>
        </div>
      )))}
      {items.some((x) => x.kind !== 'text') && <p className="as-label">Copy this now. You won’t see it again.</p>}
    </div>
  );
}
/** One thing the person gives on a card. What is typed here goes to the app alone, never to the assistant. */
function CardField({ ask, value, onChange }: { ask: CardAsk; value: Answer; onChange: (v: Answer) => void }) {
  const id = useId(); const chooser = useRef<HTMLInputElement>(null); const label = <label className="as-label" htmlFor={id}>{ask.label}{ask.optional && <small> (optional)</small>}</label>;
  if (ask.kind === 'check') return <Checkbox checked={value === true} onChange={(e) => onChange(e.target.checked)}>{ask.label}</Checkbox>;
  if (ask.kind === 'choice') { const options = (ask.options ?? []).map(([, l], i) => ({ value: i, label: l })); const picked = (ask.options ?? []).findIndex(([v]) => v === value); return <div><span className="as-label">{ask.label}{ask.optional && <small> (optional)</small>}</span><Choose label={ask.label} options={options} value={picked < 0 ? null : picked} onChange={(i) => onChange(ask.options![i]![0])} /></div>; }
  if (ask.kind === 'file') {
    const files = (value as File[] | undefined) ?? []; const take = (list: FileList | null) => { const got = Array.from(list ?? []); if (got.length) onChange(ask.many ? [...files, ...got] : [got[0]!]); };
    return (
      <div className="as-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); take(e.dataTransfer.files); }}>
        {label}<input ref={chooser} id={id} type="file" hidden accept={ask.accept} multiple={ask.many} onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
        {files.map((f, i) => <Tag key={`${f.name}-${i}`} closable onClose={(e) => { e.preventDefault(); onChange(files.filter((x) => x !== f)); }} icon={<PaperClipOutlined />}>{f.name}</Tag>)}
        <Button size="small" onClick={() => chooser.current?.click()}>{files.length ? (ask.many ? 'Add another file' : 'Choose another file') : 'Choose file'}</Button>
      </div>
    );
  }
  return (
    <div>{label}
      {ask.kind === 'secret' ? <Input.Password id={id} autoComplete="new-password" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} maxLength={ask.max ?? 200} /> : ask.kind === 'date' ? <DateInput id={id} value={(value as string) || undefined} onChange={(v) => onChange(v ? String(v) : '')} />
        : ask.kind === 'long' ? <Input.TextArea id={id} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} autoSize={{ minRows: 2, maxRows: 8 }} maxLength={ask.max ?? 4000} /> : <Input id={id} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} maxLength={ask.max ?? 300} />}
    </div>
  );
}
/** A step that cannot be undone, or that reaches someone outside. Only this button runs it. */
function Card({ step, busy, here = {}, added, onDecide, onTake }: { step: CardStep; busy: boolean; here?: CardHere; added: File[]; onDecide: (yes: boolean) => void; onTake: (given: Record<string, Answer>, ended?: boolean) => void }) {
  const waiting = step.status === 'waiting'; const card = step.card; const asks = card?.asks ?? []; const file = step.status === 'ready';
  // What the assistant suggested stands in its field, and a file added in the chat in the field for a file. A choice is never made for the person.
  const [given, setGiven] = useState<Record<string, Answer>>(() => Object.fromEntries(asks.flatMap((a): Array<[string, Answer]> => (a.value ? [[a.key, a.value]] : a.kind === 'file' && !a.optional && added.length ? [[a.key, a.many ? added : added.slice(-1)]] : []))));
  // The step ran in a browser that was closed before it could say how it ended.
  const lost = card && step.status === 'running' && !here.running && !busy; const open = Boolean(card) && (waiting || lost || file) && !here.running; const ready = complete(asks, given);
  // A step that only now needs a signature goes on by itself after the person's click.
  const asked = useRef(step.card); useEffect(() => { if (!asked.current && step.card && waiting && !busy) { asked.current = step.card; onTake({}); } });
  return (
    <section className="as-card" aria-label={step.title}>
      <h4>{step.title}{waiting && !asks.length ? '?' : ''} {here.running ? ENDED.running : lost ? <Tag color="orange">Check this</Tag> : ENDED[step.status]}</h4>
      {step.details.length > 0 && <dl>{step.details.filter((d) => /* What stood there before the step is no longer so. */ d.label !== 'Status' || step.status !== 'done').map((d, i) => <div key={i}><dt>{d.label}</dt><dd>{d.path ? <Link to={d.path}>{d.value}</Link> : d.value}</dd></div>)}</dl>}
      {step.status === 'failed' && step.result && <p className="as-why">{step.result}</p>}
      {card?.note && (waiting || lost || (step.status === 'done' && Boolean(here.shown?.length))) && <p className="as-note">{card.note}</p>}
      {open && asks.length > 0 && <div className="as-fields">{asks.map((a) => <CardField key={a.key} ask={a} value={given[a.key]} onChange={(v) => setGiven((all) => ({ ...all, [a.key]: v }))} />)}</div>}
      {lost && <p className="as-why">This may or may not have gone through. Check the record before you try again.</p>}
      {here.problem && !here.running && <p className="as-why" role="alert">{here.problem}</p>}
      {here.shown && here.shown.length > 0 && <Given items={here.shown} />}
      {!here.got && step.status === 'done' && card?.show?.some((x) => x.kind !== 'text') && <p className="as-once">The link or code was shown once. Ask for a new one if you need it again.</p>}
      {file && <footer><Button type="primary" loading={here.running} disabled={!ready} onClick={() => onTake(given)}>{here.got ? 'Download again' : step.button}</Button></footer>}
      {card && lost && <footer><Button onClick={() => onDecide(false)}>Don’t try again</Button><Button onClick={() => onTake({}, true)}>It was done</Button><Button type="primary" disabled={!ready} onClick={() => onTake(given)}>Try again</Button></footer>}
      {waiting && !here.running && <footer><Button onClick={() => onDecide(false)} disabled={busy}>Cancel</Button><Button type="primary" onClick={() => (card ? onTake(given) : onDecide(true))} disabled={busy || !ready}>{step.button}</Button></footer>}
    </section>
  );
}

/** One question with choices is answered by choosing. Everything else is answered first and sent together. */
function Ask({ questions, open, onAnswer }: { questions: Question[]; open: boolean; onAnswer: (text: string) => void }) {
  const key = useId(); const [given, setGiven] = useState<Record<number, string>>({}); const quick = questions.length === 1 && questions[0]!.options.length > 0; const set = (i: number, v: string) => setGiven({ ...given, [i]: v });
  const kindOf = (q: Question) => q.answer ?? (q.options.length ? 'choice' : 'text'); const answers = questions.map((q, i) => (kindOf(q) === 'date' && given[i] ? formatDate(given[i]) : given[i]?.trim() ?? ''));
  const send = () => onAnswer(questions.length === 1 ? answers[0]! : questions.map((q, i) => `${q.question} ${answers[i] || 'No answer yet'}`).join('\n'));
  return (
    <div className="as-ask">
      {questions.map((q, i) => (
        <div key={i}>
          {q.options.length || !open ? <p className="as-question">{q.question}</p> : <label className="as-question" htmlFor={`${key}-${i}`}>{q.question}</label>}
          {q.options.length > 0 && <div className="as-chips">{q.options.map((o) => <Button key={o} shape="round" disabled={!open} type={given[i] === o ? 'primary' : 'default'} ghost={given[i] === o} aria-pressed={quick ? undefined : given[i] === o} onClick={() => (quick ? onAnswer(o) : set(i, o))}>{o}</Button>)}</div>}
          {!q.options.length && open && (kindOf(q) === 'date' ? <DateInput value={given[i] || undefined} id={`${key}-${i}`} onChange={(v) => set(i, v ? String(v) : '')} /> : <Input.TextArea id={`${key}-${i}`} value={given[i] ?? ''} onChange={(e) => set(i, e.target.value)} autoSize={{ minRows: 1, maxRows: 5 }} maxLength={2000} />)}
        </div>
      ))}
      {!quick && open && <Button type="primary" size="small" disabled={!answers.some(Boolean)} onClick={send}>{questions.length === 1 ? 'Send answer' : 'Send answers'}</Button>}
    </div>
  );
}

/** Puts what belongs together together: runs of steps become one list. */
type Block = { key: number; steps: StepItem[] } | { key: number; item: Exclude<Item, { kind: 'step' }> };
function blocksOf(items: Item[]): Block[] {
  const out: Block[] = [];
  items.forEach((item, key) => { const last = out.at(-1); if (item.kind !== 'step') out.push({ key, item }); else if (last && 'steps' in last) last.steps.push(item); else out.push({ key, steps: [item] }); });
  return out;
}

function History({ list, library, onOpen, onChanged }: { library: boolean; list: Overview['conversations']; onOpen: (id: string) => void; onChanged: (deleted?: string) => void }) {
  const { modal, message } = App.useApp();
  const rename = (c: { id: string; title: string }) => {
    let name = c.title;
    modal.confirm({ title: 'Rename conversation', icon: null, okText: 'Save', content: <Input defaultValue={c.title} maxLength={120} aria-label="Name" onChange={(e) => { name = e.target.value; }} />, onOk: async () => { try { await api(`/api/assistant/conversations/${c.id}`, { method: 'PATCH', json: { title: name } }); onChanged(); } catch (e) { void message.error(said(e)); throw e; } } });
  };
  const remove = (c: { id: string; title: string }) => modal.confirm({ title: 'Delete this conversation?', content: 'Changes made in this conversation stay in the app. The activity log is kept.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { try { await api(`/api/assistant/conversations/${c.id}`, { method: 'DELETE' }); onChanged(c.id); } catch (e) { void message.error(said(e)); } } });
  if (!list.length) return <p className="as-none">No conversations</p>;
  return (
    <ul className="as-history">{list.map((c) => (
      <li key={c.id}>
        <button type="button" onClick={() => onOpen(c.id)}><span>{c.title}</span><small>{fromNow(c.updated_at)}</small></button>
        {!library && <Dropdown trigger={['click']} menu={{ items: [{ key: 'name', label: 'Rename', onClick: () => rename(c) }, { key: 'delete', label: 'Delete', danger: true, onClick: () => remove(c) }] }}><Button type="text" size="small" icon={<EllipsisOutlined />} aria-label={`Actions for ${c.title}`} /></Dropdown>}
      </li>
    ))}</ul>
  );
}

const PANEL_WIDTH = 'supportsync.assistant.width';
/** Between a narrow column and half the screen, and remembered on this device. */
const widen = (panel: HTMLElement | null, width: number) => {
  const w = Math.round(Math.max(340, Math.min(width, window.innerWidth / 2)));
  panel?.style.setProperty('--as-width', `${w}px`); localStorage.setItem(PANEL_WIDTH, String(w));
};

const RULE_IDEAS = ['What must an ECM care plan contain?', 'When does a grievance have to be acknowledged?'];
/** What people ask most on the kind of page that is open. */
function ideasFor(path: string): string[] {
  if (/^\/o\/member\//.test(path)) return ['Summarize this member’s last three notes', 'What is due for this member?', 'Start a care plan from the notes'];
  if (path.startsWith('/billing') || path.startsWith('/eligibility')) return ['Which charges are on hold, and why?', 'Which claims are ready to send?', 'Whose coverage hasn’t been checked this month?'];
  if (path.startsWith('/calendar')) return ['What is on my calendar tomorrow?', 'Find a free hour this week', 'Who did not show up this week?'];
  if (/^\/(plan-forms|forms)\/[0-9a-f-]{36}/.test(path)) return ['Fill in this form from the record', 'What is missing on this form?'];
  return ['What is due today?', 'Which of my members have no contact this month?', 'Start a note for a member'];
}

const PROGRAM_CHOICES = [{ value: 'ecm', label: 'Enhanced Care Management' }, { value: 'cs', label: 'Community Supports' }, { value: 'behavioral_health', label: 'Behavioral health' }, { value: 'foster', label: 'Foster care' }, { value: 'billing', label: 'Billing' }, { value: 'privacy', label: 'Privacy' }];
/** Which health plan and program a question about rules is about (TELE-183). */
function AboutRules() {
  const [about, setAbout] = useState(aboutRules);
  const q = useQuery({ queryKey: ['assistant', 'guidance-plans'], queryFn: () => act<{ sources: Array<{ plan: string | null }> }>('list_guidance_sources', {}), staleTime: 600_000 });
  const plans = [...new Set((q.data?.sources ?? []).map((s) => s.plan).filter((p): p is string => Boolean(p)))].sort();
  const save = (next: ReturnType<typeof aboutRules>) => { setAbout(next); try { localStorage.setItem(ABOUT_KEY, JSON.stringify(next)); } catch { /* kept for this visit only */ } };
  return (
    <div className="as-about">
      <Select size="small" variant="borderless" allowClear popupMatchSelectWidth={false} aria-label="Health plan for rule questions" placeholder="Any health plan" value={about.plan ?? undefined} onChange={(v?: string) => save({ ...about, plan: v ?? null })} options={plans.map((p) => ({ value: p, label: p }))} />
      <Select size="small" variant="borderless" allowClear popupMatchSelectWidth={false} aria-label="Program for rule questions" placeholder="Any program" value={about.program ?? undefined} onChange={(v?: string) => save({ ...about, program: v ?? null })} options={PROGRAM_CHOICES} />
    </div>
  );
}

function Composer({ chat, dictation, library, asking, dropped }: { chat: Chat; dictation: boolean; library: boolean; asking: boolean; dropped: { files: FileList } | null }) {
  const { message } = App.useApp(); const [text, setText] = useState(''); const [files, setFiles] = useState<Array<{ key: number; name: string; id: string | null }>>([]); const [listening, setListening] = useState(false);
  const box = useRef<InputRef>(null); const chooser = useRef<HTMLInputElement>(null); const capture = useRef<{ stream: MediaStream; stop: SpeechCapture } | null>(null); const counter = useRef(0);
  const uploading = files.some((f) => !f.id); const ready = !chat.busy && !uploading && (text.trim() !== '' || files.length > 0);
  useEffect(() => { box.current?.focus(); }, [chat.id]);
  const hush = () => { capture.current?.stop.stop(); capture.current?.stream.getTracks().forEach((t) => t.stop()); capture.current = null; setListening(false); };
  useEffect(() => () => { capture.current?.stop.stop(); capture.current?.stream.getTracks().forEach((t) => t.stop()); }, []);
  const send = () => { if (!ready) return; hush(); const words = text.trim() || 'Read the attached file.'; const sent = files.map((f) => ({ id: f.id!, name: f.name })); setText(''); setFiles([]); void chat.say(words, sent); };
  const add = (list: FileList | null) => {
    for (const file of Array.from(list ?? []).slice(0, 5)) {
      const key = (counter.current += 1); chat.attach(file); setFiles((all) => [...all, { key, name: file.name, id: null }]);
      uploadFile('/api/documents/upload', file, { on_duplicate: 'keep_both', description: 'Added in the assistant' }, () => undefined).done
        .then((r) => { const id = (r.results?.[0] as { document?: { id: string } } | undefined)?.document?.id; if (!id) throw new Error('no document'); setFiles((all) => all.map((f) => (f.key === key ? { ...f, id } : f))); })
        .catch((e: unknown) => { setFiles((all) => all.filter((f) => f.key !== key)); void message.error(e instanceof ApiError ? e.message : `${file.name} didn’t upload. Try again.`); });
    }
  };
  const took = useRef<object | null>(null); useEffect(() => { if (dropped && took.current !== dropped) { took.current = dropped; add(dropped.files); } });
  const listen = async () => {
    if (listening) { hush(); return; }
    let stream: MediaStream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { void message.error('The microphone is off for this site. Allow it in your browser, and then try again.'); return; }
    const stop = await startSpeechCapture(stream, (pcm) => {
      void api<{ text: string }>('/api/assistant/dictation', { method: 'POST', body: pcm, headers: { 'Content-Type': 'audio/l16' } }).then((r) => { if (r.text) setText((t) => `${t}${t && !t.endsWith(' ') ? ' ' : ''}${r.text}`); }).catch((e: unknown) => { void message.error(said(e)); hush(); });
    });
    if (!stop) { stream.getTracks().forEach((t) => t.stop()); void message.error('Voice typing doesn’t work in this browser. Type your message.'); return; }
    capture.current = { stream, stop }; setListening(true); box.current?.focus();
  };
  return (
    <div className="as-foot">
      <div className="as-box">
        {files.length > 0 && <div className="as-files">{files.map((f) => <Tag key={f.key} closable onClose={() => setFiles((all) => all.filter((x) => x.key !== f.key))} icon={f.id ? <PaperClipOutlined /> : <LoadingOutlined />}>{f.name}</Tag>)}</div>}
        <Input.TextArea ref={box as never} variant="borderless" autoSize={{ minRows: 2, maxRows: 8 }} maxLength={20_000} value={text} onChange={(e) => setText(e.target.value)} aria-label="Message to the assistant" placeholder={listening ? 'Listening' : asking ? 'Type an answer' : library ? 'Ask about a rule' : 'Ask a question or give an instruction'}
          onPressEnter={(e) => { if (!e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
        <div className="as-tools">
          <input ref={chooser} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
          {!library && <><Tooltip title="Attach a file"><Button type="text" shape="circle" icon={<PaperClipOutlined />} aria-label="Attach a file" onClick={() => chooser.current?.click()} /></Tooltip>
          <Tooltip title={dictation ? (listening ? 'Stop' : 'Speak') : 'Speech to text is not connected'}><Button type={listening ? 'primary' : 'text'} shape="circle" icon={<AudioOutlined />} aria-label={listening ? 'Stop listening' : 'Speak'} disabled={!dictation} onClick={() => void listen()} /></Tooltip></>}
          <span className="ss-toolbar-spacer" />
          {chat.busy ? <Tooltip title="Stop"><Button shape="circle" className="as-stop" icon={<span className="as-square" />} aria-label="Stop" onClick={chat.stop} /></Tooltip> : <Button type="primary" shape="circle" icon={<ArrowUpOutlined />} aria-label="Send" disabled={!ready} onClick={send} />}
        </div>
      </div>
      <p className="as-care">AI can be wrong. Check its work.</p>
      <AboutRules />
    </div>
  );
}

export function AssistantPanel({ chat, onClose }: { chat: Chat; onClose: () => void }) {
  const client = useQueryClient(); const overview = useAssistant(); const { pathname } = useLocation(); const [past, setPast] = useState(false); const end = useRef<HTMLDivElement>(null); const scroller = useRef<HTMLDivElement>(null); const follow = useRef(true);
  const last = chat.items.at(-1); const asking = last?.kind === 'ask' && !chat.busy; const blocks = blocksOf(chat.items);
  // Stays at the newest line unless the person scrolled up to read.
  useEffect(() => { if (follow.current) end.current?.scrollIntoView({ block: 'end' }); }, [chat.items, chat.live, chat.working, chat.busy, chat.steps]);
  const refreshList = () => void client.invalidateQueries({ queryKey: ['assistant'] });
  const [dropped, setDropped] = useState<{ files: FileList } | null>(null);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => { const saved = Number(localStorage.getItem(PANEL_WIDTH)); if (saved) widen(panel.current, saved); }, []);
  const library = overview.data?.library_only === true;
  return (
    <aside ref={panel} className="as-panel" aria-label="Assistant" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }} onDrop={(e) => { if (e.dataTransfer.files.length && !overview.data?.library_only) { e.preventDefault(); setDropped({ files: e.dataTransfer.files }); } }} onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose(); }}>
      <div className="as-resize" role="separator" aria-orientation="vertical" aria-label="Width of the assistant" tabIndex={0}
        onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId) && panel.current) widen(panel.current, panel.current.getBoundingClientRect().right - e.clientX); }}
        onKeyDown={(e) => { const step = e.key === 'ArrowLeft' ? 40 : e.key === 'ArrowRight' ? -40 : 0; if (step && panel.current) { e.preventDefault(); widen(panel.current, panel.current.getBoundingClientRect().width + step); } }} />
      <header className="as-head">
        <span className="as-spark"><Spark /></span><h2>Assistant</h2><span className="ss-toolbar-spacer" />
        <Tooltip title="New conversation"><Button type="text" icon={<PlusOutlined />} aria-label="New conversation" onClick={() => { chat.open(null); setPast(false); follow.current = true; }} /></Tooltip>
        <Tooltip title="Conversations"><Button type="text" className={past ? 'is-active' : undefined} icon={<ClockCircleOutlined />} aria-label="Conversations" aria-pressed={past} onClick={() => { if (!past) refreshList(); setPast(!past); }} /></Tooltip>
        <Tooltip title="Close"><Button type="text" icon={<CloseOutlined />} aria-label="Close the assistant" onClick={onClose} /></Tooltip>
      </header>
      {past ? <div className="as-scroll"><History list={overview.data?.conversations ?? []} library={library} onOpen={(c) => { chat.open(c); setPast(false); follow.current = true; }} onChanged={(gone) => { if (gone && gone === chat.id) chat.open(null); refreshList(); }} /></div> : (
        <>
          <div className="as-scroll" ref={scroller} onScroll={() => { const s = scroller.current; if (s) follow.current = s.scrollHeight - s.scrollTop - s.clientHeight < 80; }}>
            {chat.loading ? <Skeleton active paragraph={{ rows: 4 }} title={false} /> : !chat.items.length && !chat.busy ? (
              <div className="as-ideas">{(overview.data?.library_only ? RULE_IDEAS : ideasFor(pathname)).map((x) => <Button key={x} onClick={() => void chat.say(x)}>{x}</Button>)}</div>
            ) : (
              <div className="as-talk" role="log" aria-live="polite">
                {blocks.map((b, i) => {
                  if ('steps' in b) { const next = blocks[i + 1]; const after = blocks[i + 2]; const card = [next, after].some((x) => x && 'item' in x && x.item.kind === 'confirm'); return <Steps key={b.key} items={b.steps} working={i === blocks.length - 1 && !chat.live ? chat.working : null} card={card} />; }
                  const x = b.item;
                  if (x.kind === 'user') return <div key={b.key} className="as-mine">{x.text}{x.files?.map((f) => <div key={f} className="as-file"><PaperClipOutlined /> {f}</div>)}</div>;
                  if (x.kind === 'text') return <div key={b.key}><Words text={x.text} />{chat.id && !overview.data?.library_only && !(chat.busy && i === blocks.length - 1) && <AnswerReport conversation={chat.id} text={x.text} />}</div>;
                  if (x.kind === 'open') return <p key={b.key} className="as-opened"><CheckOutlined /> Opened <Link to={x.path}>{x.title}</Link></p>;
                  if (x.kind === 'report') return <Suspense key={b.key} fallback={<Skeleton active />}><ReportAnswer source={x} /></Suspense>;
                  if (x.kind === 'confirm') { const s = chat.steps[x.step_id]; return s ? <Card key={b.key} step={s} busy={chat.busy} here={chat.cards[s.id]} added={chat.added} onDecide={(yes) => void chat.decide(s.id, yes)} onTake={(given, ended) => void chat.take(s, given, ended)} /> : null; }
                  if (x.kind === 'ask') return <Ask key={b.key} questions={x.questions} open={x === last && !chat.busy} onAnswer={(t) => void chat.say(t)} />;
                  return <p key={b.key} className="as-error"><WarningOutlined /> {x.text}</p>;
                })}
                {chat.links.length > 0 && <section className="as-card" aria-label="Private links"><h4>Private link</h4><Given items={chat.links} /></section>}
                {chat.live && <Words text={chat.live} />}
                {chat.busy && !chat.live && !(chat.working && blocks.length && 'steps' in blocks.at(-1)!) && <Steps items={[]} working={chat.working ?? 'Working'} />}
              </div>
            )}
            <div ref={end} />
          </div>
          <Composer chat={chat} dictation={overview.data?.dictation === true} library={overview.data?.library_only === true} asking={asking} dropped={dropped} />
        </>
      )}
    </aside>
  );
}
