// Secure messages with the care team: a list of conversations, one conversation, and a new message. The list shows what is unread,
// the conversation says when the person who answers is away, and a message that meets a weak signal waits and goes once.
// Precedent: MyChart messages ("Message Center") and their topics.
import { announce } from '../lib/announce';
import { SupportCard } from '../ui/SupportNow';
import { useTyped } from '../lib/typed';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Input, Radio } from 'antd';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { papi, PortalError, uploadPieces, type Me } from './api';
import { clockTime, longDate, usePortal } from './context';
import { Loading, Trouble } from './pages';
import { BackLink } from './parts';
import { say } from './say';
import { Face } from '../ui/Face';
import { Icon } from '../ui/Icon';
import { CareTeamTile } from './team';

/** Whether there is room for the conversations beside the open one. */
const ROOM = '(min-width: 900px)';
function useWide() { return useSyncExternalStore((tell) => { const m = window.matchMedia(ROOM); m.addEventListener('change', tell); return () => m.removeEventListener('change', tell); }, () => window.matchMedia(ROOM).matches); }

interface Message { id: string; thread_id: string; from_team: boolean; name: string; role: string | null; body: string; at: string; files: Array<{ id: string; name: string; mime: string | null }> }
interface Thread { id: string; topic: string | null; last_at: string; preview: string; unread: number; saved: boolean; hidden: boolean; replies_off: boolean; locked?: boolean; from: { team: boolean; name: string; role: string | null }; away: { name: string; until: string | null; cover: string | null } | null }
interface Data { messages: Message[]; threads: Thread[]; topics: string[]; can_write: boolean; /** They wrote something that may mean danger, and staff are on it. */ support?: { line: string | null } | null; response_time_text?: string; language_help?: string | null }

export function MessagesPage({ me }: { me: Me }) {
  const { t, lang } = usePortal();
  const queries = useQueryClient();
  const { message } = App.useApp();
  const [params, setParams] = useSearchParams();
  const wide = useWide();
  const asked = params.get('t'); const writing = params.get('new') === '1';
  const [find, setFind] = useState('');
  const q = useQuery({ queryKey: ['portal-messages', me.acting?.member_id], queryFn: () => papi<Data>('/api/portal/messages'), refetchInterval: 30_000 });
  // A conversation that stays closed is not read, so nothing is marked.
  // On a computer the newest conversation stands open beside the list, so that the page never shows an empty half.
  const openId = asked ?? (wide && !writing ? q.data?.threads[0]?.id ?? null : null);
  const current = q.data?.threads.find((x) => x.id === openId); const unread = current?.locked ? 0 : current?.unread;
  useEffect(() => { if (unread) void papi('/api/portal/messages/read', { json: {} }).then(() => { void q.refetch(); void queries.invalidateQueries({ queryKey: ['portal-home'] }); }).catch(() => undefined); }, [unread, openId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <Trouble error={q.error} retry={() => void q.refetch()} />;
  const data = q.data;
  const emergency = data.support ? <SupportCard inPage lang={lang} support={{ line: data.support.line, told: true }} /> : <p className="pt-emergency">{t.emergency} <a href="tel:911">911</a>. {t.crisis} <a href="tel:988">988</a>. {t.notWatched}</p>;
  const sent = async (id: string | null) => { const fresh = (await q.refetch()).data; const thread = fresh?.messages.find((m) => m.id === id)?.thread_id; setParams(thread ? { t: thread } : {}); };
  const topicName = (topic: string | null) => (topic ? t.msgTopics[topic as keyof typeof t.msgTopics] ?? topic : t.team);

  const thread = data.threads.find((x) => x.id === openId);
  const unlock = () => void papi('/api/portal/messages/unlock', { json: {} }).then(() => q.refetch()).catch((e: unknown) => void message.error(say(e, t)));
  const none = data.threads.length === 0;
  const words = find.trim().toLowerCase();
  const shown = data.threads.filter((x) => !words || topicName(x.topic).toLowerCase().includes(words) || data.messages.some((m) => m.thread_id === x.id && (m.body.toLowerCase().includes(words) || m.name.toLowerCase().includes(words))));
  const who = (x: Thread) => (x.from.team ? [x.from.name, x.from.role].filter(Boolean).join(', ') : t.youWrote);
  // The conversations: who wrote last, how it begins, what it is about and when. The open one is marked; an unread one carries its number.
  const list = (
    <aside className="pt-msgs-list">
      <h1 className="pt-hello">{t.messages}</h1>
      {!wide && emergency}
      {data.can_write ? <Button type="primary" size="large" block icon={<Icon name="edit" />} onClick={() => setParams({ new: '1' })}>{t.newMessage}</Button> : <p className="pt-quiet">{t.messagesEnded}</p>}
      <Input size="large" allowClear prefix={<Icon name="search" />} value={find} onChange={(e) => setFind(e.target.value)} placeholder={t.findMessages} aria-label={t.findMessages} />
      {shown.length === 0 ? <p className="pt-quiet">{t.nothingFound}</p> : (
        <ul className="pt-talks">{shown.map((x) => (
          <li key={x.id}>
            <button type="button" className={`pt-talk${x.id === openId ? ' is-on' : ''}`} aria-current={x.id === openId || undefined} onClick={() => setParams({ t: x.id })}>
              <Face name={x.from.team ? x.from.name || t.team : me.acting?.name ?? me.name} size="head" />
              <span className="pt-row-words"><strong>{who(x)}</strong><span className="pt-talk-says">{x.locked ? t.lockedThread : x.preview}</span><small>{[topicName(x.topic), longDate(x.last_at, lang)].join(' · ')}</small></span>
              {x.unread > 0 && <b className="pt-count" aria-label={t.newMessages(x.unread)}>{x.unread}</b>}
            </button>
          </li>
        ))}</ul>
      )}
      {data.response_time_text && <p className="pt-quiet">{data.response_time_text}</p>}
      {data.language_help && <p className="pt-quiet pt-lines">{data.language_help}</p>}
    </aside>
  );
  const back = !wide && !none ? <BackLink label={t.allMessages} onClick={() => setParams({})} /> : null;
  const Title = wide && !none ? 'h2' : 'h1';
  const pane = thread?.locked ? (
    <section className="pt-msgs-pane">
      {back}<Title className="pt-hello">{who(thread)}</Title>
      {emergency}
      <p>{t.lockedWhy}</p><Button type="primary" size="large" block onClick={unlock}>{t.showMessages}</Button>
    </section>
  ) : thread ? <Conversation data={data} thread={thread} title={topicName(thread.topic)} who={who(thread)} Title={Title} back={back} emergency={emergency} onSent={() => void q.refetch()} />
    : writing || none ? (
    <section className="pt-msgs-pane is-new">
      {back}
      <header className="pt-msgs-head l-flex l-mid l-g12">
        <TeamFaces />
        <span className="pt-row-words"><Title className="pt-hello">{none ? t.messages : t.newMessage}</Title><span>{none ? t.noMessages : t.team}</span></span>
      </header>
      {data.can_write ? <Composer topics={data.topics} onSent={(id) => void sent(id)} /> : <p className="pt-quiet">{t.messagesEnded}</p>}
      {data.response_time_text && <p className="pt-quiet">{data.response_time_text}</p>}
      {data.can_write && <CallInstead />}
      {emergency}
    </section>
  ) : null;
  // On a computer the conversations stand beside the open one (Front, Intercom); on a phone one of the two fills the page.
  // Nobody has written yet: the page is the first message, with the people who will read it beside it (One Medical, Headspace Care).
  if (none) return (
    <div className="pt-msgs is-first">
      <header className="pt-page-head l-flex l-mid l-g16"><h1 className="pt-hello">{t.messages}</h1></header>
      <section className="pt-tile pt-write">
        <header className="l-flex l-mid l-g16"><span className="pt-row-icon"><Icon name="chat" size={24} /></span><p>{t.noMessages}</p></header>
        {data.can_write ? <Composer topics={data.topics} onSent={(id) => void sent(id)} /> : <p className="pt-quiet">{t.messagesEnded}</p>}
        {data.response_time_text && <p className="pt-quiet">{data.response_time_text}</p>}
        {data.can_write && <CallInstead />}
      </section>
      <aside className="pt-write-side"><CareTeamTile />{emergency}</aside>
    </div>
  );
  if (!wide) return <div className="pt-msgs is-one">{pane ?? list}</div>;
  return <div className="pt-msgs">{list}{pane}</div>;
}

/** The faces of the people who answer: a member writes to somebody, not into a form. */
function TeamFaces() {
  const { t } = usePortal();
  const team = useQuery({ queryKey: ['portal-care-team'], queryFn: () => papi<{ people: Array<{ name: string }> }>('/api/portal/care-team') }).data;
  const people = team?.people.slice(0, 3) ?? [];
  return <span className="pt-faces">{people.length ? people.map((x) => <Face key={x.name} name={x.name} size="head" />) : <Face name={t.team} size="head" />}</span>;
}

function CallInstead({ threadId }: { threadId?: string }) {
  const { t } = usePortal(); const { message } = App.useApp(); const [asked, setAsked] = useState(false); const [busy, setBusy] = useState(false);
  if (asked) return <p className="pt-quiet" role="status">{t.callAsked}</p>;
  return <Button type="link" className="pt-call-me" icon={<Icon name="phone" />} loading={busy} onClick={() => { setBusy(true); papi('/api/portal/messages/call-me', { json: { thread_id: threadId ?? null } }).then(() => setAsked(true)).catch((e: unknown) => { void message.error(say(e, t)); }).finally(() => setBusy(false)); }}>{t.callMe}</Button>;
}

function Conversation({ data, thread, title, who, Title, back, emergency, onSent }: { data: Data; thread: Thread; title: string; who: string; Title: 'h1' | 'h2'; back: React.ReactNode; emergency: React.ReactNode; onSent: () => void }) {
  const { t, lang } = usePortal();
  const navigate = useNavigate();
  const end = useRef<HTMLDivElement | null>(null);
  const mine = data.messages.filter((m) => m.thread_id === thread.id);
  // Sending closes the field for a moment, so the focus would fall out of the page: it goes to the end of the conversation, right after the new message.
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); if (document.activeElement === document.body) end.current?.focus({ preventScroll: true }); }, [mine.length]);
  return (
    <section className="pt-msgs-pane">
      {back}
      <header className="pt-msgs-head l-flex l-mid l-g12">
        <Face name={thread.from.team ? thread.from.name || t.team : t.team} size="head" />
        <span className="pt-row-words"><Title className="pt-hello">{title}</Title>{thread.from.team && <span>{who}</span>}</span>
        <Button type="text" className="pt-no-print" icon={<Icon name="print" />} onClick={() => window.print()}>{t.print}</Button>
      </header>
      {thread.away && <p className="pt-emergency">{t.away(thread.away.name, thread.away.until ? longDate(thread.away.until, lang) : null, thread.away.cover)}</p>}
      <ol className="pt-thread" aria-live="polite">
        {mine.map((m) => (
          <li key={m.id} className={m.from_team ? 'is-team' : 'is-me'}>
            <div className="pt-bubble">{m.body}{m.files.map((f) => <Button key={f.id} type="link" className="pt-link" onClick={() => void navigate(`/my/file/message/${f.id}`, { state: { title: f.name } })}>{t.openFile(f.name)}</Button>)}</div>
            <span className="pt-meta">{m.from_team ? [m.name, m.role].filter(Boolean).join(', ') || t.team : t.you} · {longDate(m.at, lang)}, {clockTime(m.at, lang)}</span>
          </li>
        ))}
      </ol>
      <div ref={end} tabIndex={-1} className="pt-thread-end" />
      {!data.can_write ? <p className="pt-quiet">{t.messagesEnded}</p> : thread.replies_off ? <><p className="pt-emergency">{t.repliesOff}</p>{data.response_time_text && <p className="pt-quiet">{data.response_time_text}</p>}</> : <Composer threadId={thread.id} onSent={onSent} />}
      {data.can_write && <CallInstead threadId={thread.id} />}
      {emergency}
    </section>
  );
}

const MOST_FILES = 5;
function Composer({ threadId, topics, onSent }: { threadId?: string; topics?: string[]; onSent: (messageId: string | null) => void }) {
  const { t } = usePortal();
  const { message } = App.useApp();
  const [text, setText] = useState(''); useTyped('message', text, setText); const [asked] = useSearchParams(); const wanted = asked.get('topic');
  const [topic, setTopic] = useState<string | undefined>(wanted && topics?.includes(wanted) ? wanted : undefined); const [files, setFiles] = useState<File[]>([]);
  const [state, setState] = useState<'idle' | 'sending' | 'waiting'>('idle'); const [problem, setProblem] = useState<string | null>(null);
  const chooser = useRef<HTMLInputElement | null>(null);
  // One key for one message: however often the phone has to try, the server keeps it once.
  const key = useRef(crypto.randomUUID()); const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  const send = async () => {
    setProblem(null);
    if (topics?.length && !topic) { setProblem(t.msgAbout); return; }
    for (;;) {
      setState('sending'); announce(t.msgSending);
      try {
        const uploads: string[] = [];
        for (const file of files) uploads.push(await uploadPieces('/api/portal/messages/uploads', file, () => undefined));
        const result = await papi<{ id: string }>('/api/portal/messages', { json: { body: text.trim(), thread_id: threadId ?? null, topic: topic ?? null, uploads, key: key.current } });
        key.current = crypto.randomUUID(); setText(''); setFiles([]); setState('idle'); void message.success(t.messageSent); onSent(result.id); return;
      } catch (e) {
        if (!(e instanceof PortalError) || e.status !== 0) { setProblem(say(e, t)); setState('idle'); return; }
        setState('waiting');
        await new Promise((again) => setTimeout(again, 4000));
        if (gone.current) return;
      }
    }
  };
  const busy = state !== 'idle';
  return (
    <div className="pt-compose pt-no-print">
      {topics && topics.length > 0 && <><p className="pt-compose-ask">{t.msgAbout}</p>
        <Radio.Group className="pt-choices" value={topic} disabled={busy} onChange={(e) => setTopic(e.target.value as string)} options={topics.map((v) => ({ value: v, label: t.msgTopics[v as keyof typeof t.msgTopics] ?? v }))} /></>}
      <Input.TextArea value={text} disabled={busy} onChange={(e) => setText(e.target.value)} autoSize={{ minRows: 3, maxRows: 8 }} maxLength={4000} placeholder={t.writeMessage} aria-label={t.writeMessage} />
      {files.length > 0 && <ul className="pt-list">{files.map((f, i) => <li key={`${f.name}-${i}`}><span className="pt-list-main">{f.name}</span><Button type="link" className="pt-link" disabled={busy} onClick={() => setFiles(files.filter((_, n) => n !== i))}>{t.removeFile}</Button></li>)}</ul>}
      <input ref={chooser} type="file" hidden multiple accept="image/*,application/pdf" onChange={(e) => { setFiles([...files, ...Array.from(e.target.files ?? [])].slice(0, MOST_FILES)); e.target.value = ''; }} />
      {problem && <p className="pt-problem" role="alert">{problem}</p>}
      {state === 'waiting' && <p className="pt-quiet" role="status">{t.waitingSignal}</p>}
      <div className="pt-actions">
        <Button size="large" type="text" className="pt-attach" icon={<Icon name="attach" />} disabled={busy || files.length >= MOST_FILES} onClick={() => chooser.current?.click()}>{t.addPhoto}</Button>
        {/* With nothing written the button leads to the box: a gray button told nobody why. */}
        <Button type="primary" size="large" icon={<Icon name="send" />} loading={state === 'sending'} disabled={busy} onClick={(e) => (text.trim() || files.length ? void send() : (e.currentTarget.closest('.pt-compose')?.querySelector('textarea') as HTMLTextAreaElement | null)?.focus())}>{busy ? t.msgSending : t.send}</Button>
      </div>
    </div>
  );
}
