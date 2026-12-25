// Secure messages with the care team: a list of conversations, one conversation, and a new message. The list shows what is unread,
// the conversation says when the person who answers is away, and a message that meets a weak signal waits and goes once.
// Precedent: MyChart messages ("Message Center") and their topics.
import { announce } from '../lib/announce';
import { SupportCard } from '../ui/SupportNow';
import { useTyped } from '../lib/typed';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Input, Radio, Tag } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { papi, PortalError, uploadPieces, type Me } from './api';
import { clockTime, longDate, usePortal } from './context';
import { Loading, Trouble } from './pages';
import { BackLink, Card } from './parts';
import { say } from './say';
import { Row } from './todos';

interface Message { id: string; thread_id: string; from_team: boolean; name: string; role: string | null; body: string; at: string; files: Array<{ id: string; name: string; mime: string | null }> }
interface Thread { id: string; topic: string | null; last_at: string; preview: string; unread: number; saved: boolean; hidden: boolean; replies_off: boolean; locked?: boolean; from: { team: boolean; name: string; role: string | null }; away: { name: string; until: string | null; cover: string | null } | null }
interface Data { messages: Message[]; threads: Thread[]; topics: string[]; can_write: boolean; /** They wrote something that may mean danger, and staff are on it. */ support?: { line: string | null } | null; response_time_text?: string; language_help?: string | null }

export function MessagesPage({ me }: { me: Me }) {
  const { t, lang } = usePortal();
  const queries = useQueryClient();
  const { message } = App.useApp();
  const [params, setParams] = useSearchParams();
  const open = params.get('t'); const writing = params.get('new') === '1';
  const [find, setFind] = useState('');
  const q = useQuery({ queryKey: ['portal-messages', me.acting?.member_id], queryFn: () => papi<Data>('/api/portal/messages'), refetchInterval: 30_000 });
  // A conversation that stays closed is not read, so nothing is marked.
  const current = q.data?.threads.find((x) => x.id === open); const unread = current?.locked ? 0 : current?.unread;
  useEffect(() => { if (unread) void papi('/api/portal/messages/read', { json: {} }).then(() => { void q.refetch(); void queries.invalidateQueries({ queryKey: ['portal-home'] }); }).catch(() => undefined); }, [unread, open]); // eslint-disable-line react-hooks/exhaustive-deps
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <Trouble error={q.error} retry={() => void q.refetch()} />;
  const data = q.data;
  const emergency = data.support ? <SupportCard inPage lang={lang} support={{ line: data.support.line, told: true }} /> : <p className="pt-emergency">{t.emergency} <a href="tel:911">911</a>. {t.crisis} <a href="tel:988">988</a>. {t.notWatched}</p>;
  const sent = async (id: string | null) => { const fresh = (await q.refetch()).data; const thread = fresh?.messages.find((m) => m.id === id)?.thread_id; setParams(thread ? { t: thread } : {}); };
  const topicName = (topic: string | null) => (topic ? t.msgTopics[topic as keyof typeof t.msgTopics] ?? topic : t.team);

  const thread = data.threads.find((x) => x.id === open);
  const unlock = () => void papi('/api/portal/messages/unlock', { json: {} }).then(() => q.refetch()).catch((e: unknown) => void message.error(say(e, t)));
  if (thread?.locked) return (
    <>
      <BackLink label={t.allMessages} onClick={() => setParams({})} />
      <h1 className="pt-hello">{t.messages}</h1>
      {emergency}
      <Card><p>{t.lockedWhy}</p><Button type="primary" size="large" block onClick={unlock}>{t.showMessages}</Button></Card>
    </>
  );
  if (thread) return <Conversation data={data} thread={thread} title={topicName(thread.topic)} emergency={emergency} onSent={() => void q.refetch()} onBack={() => setParams({})} />;

  if (writing || data.threads.length === 0) return (
    <>
      {data.threads.length > 0 && <BackLink label={t.allMessages} onClick={() => setParams({})} />}
      <h1 className="pt-hello">{data.threads.length ? t.newMessage : t.messages}</h1>
      {emergency}
      <Card>
        {data.threads.length === 0 && <p className="pt-quiet">{t.noMessages}</p>}
        {data.can_write ? <Composer topics={data.topics} onSent={(id) => void sent(id)} /> : <p className="pt-quiet">{t.messagesEnded}</p>}
        {data.response_time_text && <p className="pt-quiet">{data.response_time_text}</p>}
        {data.can_write && <CallInstead />}
      </Card>
    </>
  );

  const words = find.trim().toLowerCase();
  const shown = data.threads.filter((x) => !words || topicName(x.topic).toLowerCase().includes(words) || data.messages.some((m) => m.thread_id === x.id && (m.body.toLowerCase().includes(words) || m.name.toLowerCase().includes(words))));
  return (
    <>
      <h1 className="pt-hello">{t.messages}</h1>
      {emergency}
      {data.can_write ? <Button type="primary" size="large" block onClick={() => setParams({ new: '1' })}>{t.newMessage}</Button> : <p className="pt-quiet">{t.messagesEnded}</p>}
      <Input size="large" allowClear value={find} onChange={(e) => setFind(e.target.value)} placeholder={t.findMessages} aria-label={t.findMessages} />
      {shown.length === 0 ? <p className="pt-quiet">{t.nothingFound}</p> : (
        <ul className="pt-rows">{shown.map((x) => (
          <Row key={x.id} icon="chat" onClick={() => setParams({ t: x.id })} title={x.from.team ? [x.from.name, x.from.role].filter(Boolean).join(', ') : t.youWrote} line={<>{x.locked ? t.lockedThread : x.preview}<br />{[topicName(x.topic), longDate(x.last_at, lang)].join(' · ')}</>}
            tag={x.unread > 0 ? <Tag color="red">{t.newMessages(x.unread)}</Tag> : undefined} />
        ))}</ul>
      )}
      {data.response_time_text && <p className="pt-quiet">{data.response_time_text}</p>}
      {data.language_help && <p className="pt-quiet pt-lines">{data.language_help}</p>}
    </>
  );
}

function CallInstead({ threadId }: { threadId?: string }) {
  const { t } = usePortal(); const { message } = App.useApp(); const [asked, setAsked] = useState(false); const [busy, setBusy] = useState(false);
  if (asked) return <p className="pt-quiet" role="status">{t.callAsked}</p>;
  return <Button size="large" block loading={busy} onClick={() => { setBusy(true); papi('/api/portal/messages/call-me', { json: { thread_id: threadId ?? null } }).then(() => setAsked(true)).catch((e: unknown) => { void message.error(say(e, t)); }).finally(() => setBusy(false)); }}>{t.callMe}</Button>;
}

function Conversation({ data, thread, title, emergency, onSent, onBack }: { data: Data; thread: Thread; title: string; emergency: React.ReactNode; onSent: () => void; onBack: () => void }) {
  const { t, lang } = usePortal();
  const navigate = useNavigate();
  const end = useRef<HTMLDivElement | null>(null);
  const mine = data.messages.filter((m) => m.thread_id === thread.id);
  // Sending closes the field for a moment, so the focus would fall out of the page: it goes to the end of the conversation, right after the new message.
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); if (document.activeElement === document.body) end.current?.focus({ preventScroll: true }); }, [mine.length]);
  return (
    <>
      <BackLink label={t.allMessages} onClick={onBack} />
      <h1 className="pt-hello">{title}</h1>
      {emergency}
      {thread.away && <p className="pt-emergency">{t.away(thread.away.name, thread.away.until ? longDate(thread.away.until, lang) : null, thread.away.cover)}</p>}
      <Card>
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
      </Card>
      <div className="pt-actions pt-no-print">
        <Button size="large" onClick={() => window.print()}>{t.print}</Button>
      </div>
    </>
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
        <Button size="large" disabled={busy || files.length >= MOST_FILES} onClick={() => chooser.current?.click()}>{t.addPhoto}</Button>
        <Button type="primary" size="large" loading={state === 'sending'} disabled={busy || (!text.trim() && !files.length)} onClick={() => void send()}>{busy ? t.msgSending : t.send}</Button>
      </div>
    </div>
  );
}
