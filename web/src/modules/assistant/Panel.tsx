// The assistant beside the page. Precedent: the Microsoft Copilot side panel (the owner approved the pictures on 2026-12-22): the
// page stays in use at the left, the steps taken are listed with checks, a step that cannot be undone shows a card with its
// facts and one button, and questions come with answers to choose. On a phone it fills the screen.
import { ArrowUpOutlined, AudioOutlined, CheckOutlined, ClockCircleOutlined, CloseOutlined, EllipsisOutlined, LoadingOutlined, PaperClipOutlined, PlusOutlined, WarningOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Dropdown, Input, Skeleton, Tag, Tooltip, type InputRef } from 'antd';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import '../../styles/assistant.css';
import { api, ApiError } from '../../lib/api';
import { formatDate, fromNow } from '../../lib/format';
import { uploadFile } from '../documents/api';
import { startSpeechCapture, type SpeechCapture } from '../visits/speechCapture';
import { DateInput } from '../../platform/FieldInput';
import type { CardStep, Chat, Item, Question, StepItem } from './useChat';
import { Words } from './Words';

export interface Overview { problem: string | null; dictation: boolean; conversations: Array<{ id: string; title: string; updated_at: string }> }
export const useAssistant = () => useQuery({ queryKey: ['assistant'], queryFn: () => api<Overview>('/api/assistant'), staleTime: 60_000 });
export const Spark = () => <svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" aria-hidden="true"><path d="M12 1.5c.9 5.9 4.6 9.6 10.5 10.5C16.600 12.900 12.900 16.600 12 22.500 11.100 16.600 7.400 12.900 1.500 12 7.400 11.100 11.100 7.400 12 1.500Z" /></svg>;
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

const ENDED: Partial<Record<CardStep['status'], ReactNode>> = { done: <Tag color="green">Done</Tag>, cancelled: <Tag>Cancelled</Tag>, expired: <Tag>Expired</Tag>, failed: <Tag color="red">Not done</Tag>, running: <Tag color="blue">Working</Tag> };
/** A step that cannot be undone, or that reaches someone outside. Only this button runs it. */
function Card({ step, busy, onDecide }: { step: CardStep; busy: boolean; onDecide: (yes: boolean) => void }) {
  const waiting = step.status === 'waiting';
  return (
    <section className="as-card" aria-label={step.title}>
      <h4>{step.title}{waiting ? '?' : ''} {ENDED[step.status]}</h4>
      {step.details.length > 0 && <dl>{step.details.map((d, i) => <div key={i}><dt>{d.label}</dt><dd>{d.path ? <Link to={d.path}>{d.value}</Link> : d.value}</dd></div>)}</dl>}
      {step.status === 'failed' && step.result && <p className="as-why">{step.result}</p>}
      {waiting && <footer><Button onClick={() => onDecide(false)} disabled={busy}>Cancel</Button><Button type="primary" onClick={() => onDecide(true)} disabled={busy}>{step.button}</Button></footer>}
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

function History({ list, onOpen, onChanged }: { list: Overview['conversations']; onOpen: (id: string) => void; onChanged: (deleted?: string) => void }) {
  const { modal, message } = App.useApp();
  const rename = (c: { id: string; title: string }) => {
    let name = c.title;
    modal.confirm({ title: 'Rename conversation', icon: null, okText: 'Save', content: <Input defaultValue={c.title} maxLength={120} aria-label="Name" onChange={(e) => { name = e.target.value; }} />, onOk: async () => { try { await api(`/api/assistant/conversations/${c.id}`, { method: 'PATCH', json: { title: name } }); onChanged(); } catch (e) { void message.error(said(e)); throw e; } } });
  };
  const remove = (c: { id: string; title: string }) => modal.confirm({ title: 'Delete this conversation?', content: 'You will no longer see it. What was done in the app stays, and so does the record of it.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { try { await api(`/api/assistant/conversations/${c.id}`, { method: 'DELETE' }); onChanged(c.id); } catch (e) { void message.error(said(e)); } } });
  if (!list.length) return <p className="as-none">No conversations</p>;
  return (
    <ul className="as-history">{list.map((c) => (
      <li key={c.id}>
        <button type="button" onClick={() => onOpen(c.id)}><span>{c.title}</span><small>{fromNow(c.updated_at)}</small></button>
        <Dropdown trigger={['click']} menu={{ items: [{ key: 'name', label: 'Rename', onClick: () => rename(c) }, { key: 'delete', label: 'Delete', danger: true, onClick: () => remove(c) }] }}><Button type="text" size="small" icon={<EllipsisOutlined />} aria-label={`Actions for ${c.title}`} /></Dropdown>
      </li>
    ))}</ul>
  );
}

/** What people ask most on the kind of page that is open. */
function ideasFor(path: string): string[] {
  if (/^\/o\/member\//.test(path)) return ['Summarize this member’s last three notes', 'What is due for this member?', 'Start a care plan from the notes'];
  if (path.startsWith('/billing') || path.startsWith('/eligibility')) return ['Which charges are on hold, and why?', 'Which claims are ready to send?', 'Which members have not been verified this month?'];
  if (path.startsWith('/calendar')) return ['What is on my calendar tomorrow?', 'Find a free hour this week', 'Who did not show up this week?'];
  if (path.startsWith('/plan-forms') || path.startsWith('/forms')) return ['Fill in this form from the record', 'What is missing on this form?'];
  return ['What is due today?', 'Which of my members have no contact this month?', 'Start a note for a member'];
}

function Composer({ chat, dictation, asking }: { chat: Chat; dictation: boolean; asking: boolean }) {
  const { message } = App.useApp(); const [text, setText] = useState(''); const [files, setFiles] = useState<Array<{ key: number; name: string; id: string | null }>>([]); const [listening, setListening] = useState(false);
  const box = useRef<InputRef>(null); const chooser = useRef<HTMLInputElement>(null); const capture = useRef<{ stream: MediaStream; stop: SpeechCapture } | null>(null); const counter = useRef(0);
  const uploading = files.some((f) => !f.id); const ready = !chat.busy && !uploading && (text.trim() !== '' || files.length > 0);
  useEffect(() => { box.current?.focus(); }, [chat.id]);
  const hush = () => { capture.current?.stop.stop(); capture.current?.stream.getTracks().forEach((t) => t.stop()); capture.current = null; setListening(false); };
  useEffect(() => () => { capture.current?.stop.stop(); capture.current?.stream.getTracks().forEach((t) => t.stop()); }, []);
  const send = () => { if (!ready) return; hush(); const words = text.trim() || 'Read the attached file.'; const sent = files.map((f) => ({ id: f.id!, name: f.name })); setText(''); setFiles([]); void chat.say(words, sent); };
  const add = (list: FileList | null) => {
    for (const file of Array.from(list ?? []).slice(0, 5)) {
      const key = (counter.current += 1); setFiles((all) => [...all, { key, name: file.name, id: null }]);
      uploadFile('/api/documents/upload', file, { on_duplicate: 'keep_both', description: 'Added in the assistant' }, () => undefined).done
        .then((r) => { const id = (r.results?.[0] as { document?: { id: string } } | undefined)?.document?.id; if (!id) throw new Error('no document'); setFiles((all) => all.map((f) => (f.key === key ? { ...f, id } : f))); })
        .catch((e: unknown) => { setFiles((all) => all.filter((f) => f.key !== key)); void message.error(e instanceof ApiError ? e.message : `${file.name} was not uploaded.`); });
    }
  };
  const listen = async () => {
    if (listening) { hush(); return; }
    let stream: MediaStream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { void message.error('The microphone is off for this site. Allow it in your browser, and then try again.'); return; }
    const stop = await startSpeechCapture(stream, (pcm) => {
      void api<{ text: string }>('/api/assistant/dictation', { method: 'POST', body: pcm, headers: { 'Content-Type': 'audio/l16' } }).then((r) => { if (r.text) setText((t) => `${t}${t && !t.endsWith(' ') ? ' ' : ''}${r.text}`); }).catch((e: unknown) => { void message.error(said(e)); hush(); });
    });
    if (!stop) { stream.getTracks().forEach((t) => t.stop()); void message.error('This browser cannot record speech here.'); return; }
    capture.current = { stream, stop }; setListening(true); box.current?.focus();
  };
  return (
    <div className="as-foot">
      <div className="as-box">
        {files.length > 0 && <div className="as-files">{files.map((f) => <Tag key={f.key} closable onClose={() => setFiles((all) => all.filter((x) => x.key !== f.key))} icon={f.id ? <PaperClipOutlined /> : <LoadingOutlined />}>{f.name}</Tag>)}</div>}
        <Input.TextArea ref={box as never} variant="borderless" autoSize={{ minRows: 2, maxRows: 8 }} maxLength={20_000} value={text} onChange={(e) => setText(e.target.value)} aria-label="Message to the assistant" placeholder={listening ? 'Listening' : asking ? 'Type an answer' : 'Ask a question or say what to do'}
          onPressEnter={(e) => { if (!e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
        <div className="as-tools">
          <input ref={chooser} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
          <Tooltip title="Attach a file"><Button type="text" shape="circle" icon={<PaperClipOutlined />} aria-label="Attach a file" onClick={() => chooser.current?.click()} /></Tooltip>
          <Tooltip title={dictation ? (listening ? 'Stop' : 'Speak') : 'Speech to text is not connected'}><Button type={listening ? 'primary' : 'text'} shape="circle" icon={<AudioOutlined />} aria-label={listening ? 'Stop listening' : 'Speak'} disabled={!dictation} onClick={() => void listen()} /></Tooltip>
          <span className="ss-toolbar-spacer" />
          {chat.busy ? <Tooltip title="Stop"><Button shape="circle" className="as-stop" icon={<span className="as-square" />} aria-label="Stop" onClick={chat.stop} /></Tooltip> : <Button type="primary" shape="circle" icon={<ArrowUpOutlined />} aria-label="Send" disabled={!ready} onClick={send} />}
        </div>
      </div>
      <p className="as-care">AI can be wrong. Check its work.</p>
    </div>
  );
}

export function AssistantPanel({ chat, onClose }: { chat: Chat; onClose: () => void }) {
  const client = useQueryClient(); const overview = useAssistant(); const { pathname } = useLocation(); const [past, setPast] = useState(false); const end = useRef<HTMLDivElement>(null); const scroller = useRef<HTMLDivElement>(null); const follow = useRef(true);
  const last = chat.items.at(-1); const asking = last?.kind === 'ask' && !chat.busy; const blocks = blocksOf(chat.items);
  // Stays at the newest line unless the person scrolled up to read.
  useEffect(() => { if (follow.current) end.current?.scrollIntoView({ block: 'end' }); }, [chat.items, chat.live, chat.working, chat.busy, chat.steps]);
  const refreshList = () => void client.invalidateQueries({ queryKey: ['assistant'] });
  return (
    <aside className="as-panel" aria-label="Assistant" onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose(); }}>
      <header className="as-head">
        <span className="as-spark"><Spark /></span><h2>Assistant</h2><span className="ss-toolbar-spacer" />
        <Tooltip title="New conversation"><Button type="text" icon={<PlusOutlined />} aria-label="New conversation" onClick={() => { chat.open(null); setPast(false); follow.current = true; }} /></Tooltip>
        <Tooltip title="Conversations"><Button type="text" className={past ? 'is-active' : undefined} icon={<ClockCircleOutlined />} aria-label="Conversations" aria-pressed={past} onClick={() => { if (!past) refreshList(); setPast(!past); }} /></Tooltip>
        <Tooltip title="Close"><Button type="text" icon={<CloseOutlined />} aria-label="Close the assistant" onClick={onClose} /></Tooltip>
      </header>
      {past ? <div className="as-scroll"><History list={overview.data?.conversations ?? []} onOpen={(c) => { chat.open(c); setPast(false); follow.current = true; }} onChanged={(gone) => { if (gone && gone === chat.id) chat.open(null); refreshList(); }} /></div> : (
        <>
          <div className="as-scroll" ref={scroller} onScroll={() => { const s = scroller.current; if (s) follow.current = s.scrollHeight - s.scrollTop - s.clientHeight < 80; }}>
            {chat.loading ? <Skeleton active paragraph={{ rows: 4 }} title={false} /> : !chat.items.length && !chat.busy ? (
              <div className="as-ideas">{ideasFor(pathname).map((x) => <Button key={x} onClick={() => void chat.say(x)}>{x}</Button>)}</div>
            ) : (
              <div className="as-talk" role="log" aria-live="polite">
                {blocks.map((b, i) => {
                  if ('steps' in b) { const next = blocks[i + 1]; const after = blocks[i + 2]; const card = [next, after].some((x) => x && 'item' in x && x.item.kind === 'confirm'); return <Steps key={b.key} items={b.steps} working={i === blocks.length - 1 && !chat.live ? chat.working : null} card={card} />; }
                  const x = b.item;
                  if (x.kind === 'user') return <div key={b.key} className="as-mine">{x.text}{x.files?.map((f) => <div key={f} className="as-file"><PaperClipOutlined /> {f}</div>)}</div>;
                  if (x.kind === 'text') return <Words key={b.key} text={x.text} />;
                  if (x.kind === 'open') return <p key={b.key} className="as-opened"><CheckOutlined /> Opened <Link to={x.path}>{x.title}</Link></p>;
                  if (x.kind === 'confirm') { const s = chat.steps[x.step_id]; return s ? <Card key={b.key} step={s} busy={chat.busy} onDecide={(yes) => void chat.decide(s.id, yes)} /> : null; }
                  if (x.kind === 'ask') return <Ask key={b.key} questions={x.questions} open={x === last && !chat.busy} onAnswer={(t) => void chat.say(t)} />;
                  return <p key={b.key} className="as-error"><WarningOutlined /> {x.text}</p>;
                })}
                {chat.live && <Words text={chat.live} />}
                {chat.busy && !chat.live && !(chat.working && blocks.length && 'steps' in blocks.at(-1)!) && <Steps items={[]} working={chat.working ?? 'Working'} />}
              </div>
            )}
            <div ref={end} />
          </div>
          <Composer chat={chat} dictation={overview.data?.dictation === true} asking={asking} />
        </>
      )}
    </aside>
  );
}
