// The member website's screens: home (things to do first), messages, appointments, documents, care plan, and settings.
import { CalendarOutlined, CheckCircleFilled, DownloadOutlined, ExperimentOutlined, FileTextOutlined, MessageOutlined, PaperClipOutlined, PhoneOutlined, VideoCameraOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Input, Progress, Radio, Select, Skeleton, Switch, Tag } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useChoices } from './booking';
import { Card } from './parts';
import { GrievanceCard, RecordsCard } from './rights';
import { say } from './say';
import { papi, portalDownload, type Appointment, type CarePlan, type CareTeam, type Doc, type FormItem, type Helper, type Home, type Me, type Message, type Prefs, type Todo, type ToSign } from './api';
import { clockTime, longDate, usePortal } from './context';
import { LANGUAGE_NAMES } from './strings';
import { formatPhone } from '../lib/format';


export function Loading() { return <Card><Skeleton active paragraph={{ rows: 3 }} title={false} /></Card>; }
export function Trouble({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = usePortal();
  return <Card><p className="pt-quiet">{say(error, t)}</p><Button onClick={retry}>{t.tryAgain}</Button></Card>;
}

// ---------- Home ----------

function TodoCard({ todo, onDone }: { todo: Todo; onDone: () => void }) {
  const { t, lang } = usePortal();
  const { message } = App.useApp();
  const [text, setText] = useState('');
  const [choice, setChoice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement | null>(null);
  const [picked, setPicked] = useState<File | null>(null);
  const run = async (work: () => Promise<unknown>, done?: string) => { setBusy(true); try { await work(); if (done) void message.success(done); onDone(); } catch (e) { void message.error(say(e, t)); } finally { setBusy(false); } };
  const respond = (body: Record<string, unknown>) => run(() => papi(`/api/portal/todos/${todo.id}/respond`, { json: body }));
  return (
    <Card tone="do" title={todo.title}>
      {(todo.only_you || todo.not_translated) && <span>{todo.only_you && <Tag variant="filled">{t.onlyYou}</Tag>}{todo.not_translated && <Tag variant="filled">{t.inEnglish}</Tag>}</span>}
      {todo.due_on && <p className="pt-quiet">{t.due(longDate(todo.due_on, lang))}</p>}
      {todo.status === 'returned' && todo.return_reason && <p className="pt-returned"><strong>{t.sentBack}</strong> {todo.return_reason}</p>}
      {todo.detail && <p className="pt-detail">{todo.detail}</p>}
      {todo.question && <p className="pt-question">{todo.question}</p>}
      {todo.kind === 'answer' && (
        <>
          <Input.TextArea value={text} onChange={(e) => setText(e.target.value)} autoSize={{ minRows: 2, maxRows: 8 }} maxLength={4000} aria-label={t.answer} placeholder={t.answer} />
          <Button type="primary" size="large" loading={busy} disabled={!text.trim()} onClick={() => void respond({ text: text.trim() })}>{t.sendAnswer}</Button>
        </>
      )}
      {todo.kind === 'confirm' && (
        <>
          <Radio.Group value={choice} onChange={(e) => setChoice(e.target.value as string)} className="pt-choices" options={[{ value: 'correct', label: t.correct }, { value: 'needs_change', label: t.needsChange }]} />
          {choice === 'needs_change' && <Input.TextArea value={text} onChange={(e) => setText(e.target.value)} autoSize={{ minRows: 2 }} maxLength={4000} aria-label={t.whatChange} placeholder={t.whatChange} />}
          <Button type="primary" size="large" loading={busy} disabled={!choice || (choice === 'needs_change' && !text.trim())} onClick={() => void respond({ choice, text: text.trim() || null })}>{t.send}</Button>
        </>
      )}
      {todo.kind === 'review' && (
        <>
          <Checkbox checked={choice === 'read'} onChange={(e) => setChoice(e.target.checked ? 'read' : null)}>{t.iRead}</Checkbox>
          <Button type="primary" size="large" loading={busy} disabled={choice !== 'read'} onClick={() => void respond({ choice: 'read' })}>{t.markRead}</Button>
        </>
      )}
      {todo.kind === 'upload' && (
        <>
          <input ref={file} type="file" accept="image/*,.pdf" hidden onChange={(e) => setPicked(e.target.files?.[0] ?? null)} />
          <Button size="large" onClick={() => file.current?.click()}>{picked ? picked.name : t.chooseFile}</Button>
          <Button type="primary" size="large" loading={busy} disabled={!picked} onClick={() => { const form = new FormData(); form.append('file', picked!, picked!.name); void run(() => papi(`/api/portal/todos/${todo.id}/upload`, { form })); }}>{t.sendFile}</Button>
        </>
      )}
      <Button type="link" className="pt-link" disabled={busy} onClick={() => void run(() => papi(`/api/portal/todos/${todo.id}/call-me`, { json: {} }), t.callAsked)}>{todo.not_translated ? t.callMyLanguage : t.callMe}</Button>
    </Card>
  );
}

function SignCard({ item }: { item: ToSign }) {
  const { t, lang } = usePortal();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  return (
    <Card tone="do" title={item.title}>
      {item.due_on && <p className="pt-quiet">{t.due(longDate(item.due_on, lang))}</p>}
      {item.needs_staff ? <p className="pt-quiet">{t.needsStaff}</p> : <Button type="primary" size="large" loading={busy} onClick={() => { setBusy(true); papi<{ path: string }>(`/api/portal/sign/${item.id}/open`, { json: {} }).then((r) => navigate(r.path, { state: { lang, back: '/my' } })).catch((e: unknown) => void message.error(say(e, t))).finally(() => setBusy(false)); }}>{t.signThis}</Button>}
    </Card>
  );
}

function FormCard({ item, onDone }: { item: FormItem; onDone: () => void }) {
  const { t, lang } = usePortal();
  const { message } = App.useApp();
  const navigate = useNavigate();
  return (
    <Card tone="do" title={item.title}>
      <p className="pt-quiet">{t.fillForm}{item.due_on ? ` · ${t.due(longDate(item.due_on, lang))}` : ''}</p>
      {item.can_open && <Button type="primary" size="large" onClick={() => void papi<{ path: string }>(`/api/portal/forms/${item.id}/open`, { json: {} }).then((r) => navigate(r.path)).catch((e: unknown) => void message.error(say(e, t)))}>{t.openForm}</Button>}
      <Button size="large" onClick={() => void papi(`/api/portal/forms/${item.id}/call-me`, { json: {} }).then(() => { void message.success(t.callAsked); onDone(); }).catch((e: unknown) => void message.error(say(e, t)))}>{t.callMe}</Button>
      {!item.can_open && <p className="pt-quiet">{t.formByPhone}</p>}
    </Card>
  );
}

/** The consent a video or phone visit needs, signed from here before the visit. */
function VisitConsent({ a, back }: { a: Appointment; back: string }) {
  const { t, lang } = usePortal(); const { message } = App.useApp(); const navigate = useNavigate(); const [busy, setBusy] = useState(false);
  const open = () => { setBusy(true); papi<{ path: string }>(`/api/portal/appointments/${encodeURIComponent(a.id)}/consent`, { json: {} }).then((r) => navigate(r.path, { state: { lang, back } })).catch((e: unknown) => void message.error(say(e, t))).finally(() => setBusy(false)); };
  return <Button type="primary" size="large" loading={busy} onClick={open}>{t.signThis}</Button>;
}

/** How the visit happens, in words. */
const howText = (how: string | null, t: ReturnType<typeof usePortal>['t']) => (how === 'telehealth' || how === 'video' ? t.howVideo : how === 'phone' ? t.howPhone : how === 'member_home' ? t.howHome : how === 'community' ? t.howCommunity : how === 'site' ? t.howSite : null);

function VisitLines({ a }: { a: Appointment }) {
  const { t, lang } = usePortal();
  return (
    <>
      <p className="pt-when">{longDate(a.start, lang, a.time_zone)}, {clockTime(a.start, lang, a.time_zone)}</p>
      <p className="pt-quiet">{[a.kind_name, a.with_name ? t.with([a.with_name, a.with_role].filter(Boolean).join(', ')) : null, a.where ?? howText(a.how, t)].filter(Boolean).join(' · ')}</p>
    </>
  );
}

export function HomePage({ me }: { me: Me }) {
  const { t, lang } = usePortal();
  const queries = useQueryClient();
  const home = useQuery({ queryKey: ['portal-home', me.acting?.member_id], queryFn: () => papi<Home>('/api/portal/home') });
  const refresh = () => void queries.invalidateQueries({ queryKey: ['portal-home'] });
  if (home.isLoading) return <Loading />;
  if (home.error || !home.data) return <Trouble error={home.error} retry={() => void home.refetch()} />;
  const d = home.data;
  const visit = d.nextAppointment?.sign_first ? d.nextAppointment : null;
  const count = d.todos.length + d.toSign.length + d.forms.length + (visit ? 1 : 0);
  return (
    <>
      <h1 className="pt-hello">{t.hello((me.acting?.self ? me.acting.name : me.name).split(' ')[0] ?? '')}</h1>
      <h2 className="pt-section">{t.todo}</h2>
      {count === 0 && <Card><p className="pt-ok"><CheckCircleFilled /> {t.todoNone}</p></Card>}
      {visit && <Card tone="do" title={visit.sign_first === 'telehealth_audio' ? t.signBeforePhone : t.signBeforeVideo}><p className="pt-quiet">{longDate(visit.start, lang, visit.time_zone)}, {clockTime(visit.start, lang, visit.time_zone)}</p><VisitConsent a={visit} back="/my" /></Card>}
      {d.toSign.map((item) => <SignCard key={item.id} item={item} />)}
      {d.todos.map((todo) => <TodoCard key={todo.id} todo={todo} onDone={refresh} />)}
      {d.forms.map((item) => <FormCard key={item.id} item={item} onDone={refresh} />)}
      {d.waiting.map((todo) => <Card key={todo.id} title={todo.title}><Tag color="gold" variant="filled">{t.waitingCall}</Tag></Card>)}
      {d.appointmentsAvailable && (
        <Card title={t.nextVisit} icon={<CalendarOutlined />}>
          {d.nextAppointment ? <VisitLines a={d.nextAppointment} /> : <p className="pt-quiet">{t.noVisit}</p>}
          <Link to="/my/appointments" className="pt-link">{t.allVisits}</Link>
        </Card>
      )}
      {d.newResults > 0 && <Card title={t.results} icon={<ExperimentOutlined />}><p className="pt-detail">{t.newResults(d.newResults)}</p><Link to="/my/health" className="pt-link">{t.seeResults}</Link></Card>}
      {me.acting?.scopes.includes('messages') && (
        <Card title={t.messages} icon={<MessageOutlined />}>
          <Link to="/my/messages" className="pt-link">{d.unread ? t.newMessages(d.unread) : t.writeMessage}</Link>
        </Card>
      )}
    </>
  );
}

// ---------- Messages ----------

export function MessagesPage({ me }: { me: Me }) {
  const { t, lang } = usePortal();
  const { message } = App.useApp();
  const queries = useQueryClient();
  const q = useQuery({ queryKey: ['portal-messages', me.acting?.member_id], queryFn: () => papi<{ messages: Message[]; can_write: boolean; response_time_text?: string }>('/api/portal/messages'), refetchInterval: 30_000 });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement | null>(null);
  const unread = q.data?.messages.some((m) => m.unread);
  useEffect(() => { if (unread) void papi('/api/portal/messages/read', { json: {} }).then(() => queries.invalidateQueries({ queryKey: ['portal-home'] })).catch(() => undefined); }, [unread, queries]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [q.data?.messages.length]);
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <Trouble error={q.error} retry={() => void q.refetch()} />;
  const send = async () => { setBusy(true); try { await papi('/api/portal/messages', { json: { body: text.trim() } }); setText(''); await q.refetch(); } catch (e) { void message.error(say(e, t)); } finally { setBusy(false); } };
  return (
    <>
      <h1 className="pt-hello">{t.messages}</h1>
      <p className="pt-emergency">{t.emergency} <a href="tel:911">911</a>. {t.crisis} <a href="tel:988">988</a>. {t.notWatched}</p>
      <Card>
        {q.data.messages.length === 0 ? <p className="pt-quiet">{t.noMessages}</p> : (
          <ol className="pt-thread" aria-live="polite">
            {q.data.messages.map((m) => (
              <li key={m.id} className={m.from_team ? 'is-team' : 'is-me'}>
                <div className="pt-bubble">{m.body}{m.files.map((f) => <Button key={f.id} type="link" icon={<PaperClipOutlined />} onClick={() => void portalDownload(`/api/portal/messages/files/${f.id}`).catch((e: unknown) => void message.error(say(e, t)))}>{f.name}</Button>)}</div>
                <span className="pt-meta">{m.from_team ? [m.name, m.role].filter(Boolean).join(', ') || t.team : t.you} · {longDate(m.at, lang)}, {clockTime(m.at, lang)}</span>
              </li>
            ))}
          </ol>
        )}
        <div ref={end} />
        {q.data.can_write ? <>
        <Input.TextArea value={text} onChange={(e) => setText(e.target.value)} autoSize={{ minRows: 2, maxRows: 8 }} maxLength={4000} placeholder={t.writeMessage} aria-label={t.writeMessage} />
        <Button type="primary" size="large" loading={busy} disabled={!text.trim()} onClick={() => void send()}>{t.send}</Button>
        </> : <p className="pt-quiet">{t.messagesEnded}</p>}
        {q.data.response_time_text && <p className="pt-quiet">{q.data.response_time_text}</p>}
      </Card>
    </>
  );
}

// ---------- Appointments ----------

function VisitCard({ a, onDone }: { a: Appointment; onDone: () => void }) {
  const { t, lang } = usePortal();
  const { message } = App.useApp();
  const [asking, setAsking] = useState<'cancel' | 'change' | 'call' | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  // The seat is taken here, signed in, and handed to the visit page on this device, so the member is not asked who they are again.
  const joinVisit = async (askStaff = false) => {
    setBusy(true);
    try {
      const seat = await papi<{ ticket: string; room: string }>(`/api/portal/appointments/${encodeURIComponent(a.id)}/visit`, { json: { ask_staff: askStaff } });
      try { sessionStorage.setItem('supportsync.visit.lang', lang); sessionStorage.setItem(`supportsync.visit.seat:${seat.room}`, seat.ticket); } catch { /* private mode: the visit page asks for a name instead */ }
      window.location.assign(`/visit/${seat.room}`);
    } catch (e) { void message.error(say(e, t)); setBusy(false); }
  };
  const run = async (work: () => Promise<unknown>, done: string) => { setBusy(true); try { await work(); void message.success(done); setAsking(null); setNote(''); onDone(); } catch (e) { void message.error(say(e, t)); } finally { setBusy(false); } };
  return (
    <Card>
      <VisitLines a={a} />
      {a.offered && <Tag color="blue" variant="filled">{t.offered}</Tag>}
      {a.waiting_for_approval && <Tag color="gold" variant="filled">{t.waitingApproval}</Tag>}
      {a.response === 'confirmed' && <p className="pt-ok"><CheckCircleFilled /> {t.confirmed}</p>}
      {a.video_link && !a.past && !a.join_soon && <a className="pt-link" href={a.video_link} target="_blank" rel="noreferrer"><VideoCameraOutlined /> {t.videoLink}</a>}
      {a.sign_first && <><p>{t.signFirst}</p><VisitConsent a={a} back="/my/appointments" /></>}
      {a.video_here && a.sign_first && <Button size="large" icon={<VideoCameraOutlined />} loading={busy} onClick={() => void joinVisit(true)}>{t.talkFirst}</Button>}
      {a.video_here && a.join_soon && !a.sign_first && <p className="pt-quiet">{t.joinSoon}</p>}
      {a.video_here && !a.past && !a.sign_first && !a.join_soon && <Button type="primary" size="large" icon={<VideoCameraOutlined />} loading={busy} onClick={() => void joinVisit()}>{t.videoLink}</Button>}
      {a.arrived && <p className="pt-ok"><CheckCircleFilled /> {t.arrived}</p>}
      {a.can_check_in && !a.arrived && <Button type="primary" size="large" block loading={busy} onClick={() => void run(() => papi(`/api/portal/appointments/${encodeURIComponent(a.id)}/arrive`, { json: {} }), t.arrived)}>{t.imHere}</Button>}
      {!a.past && (
        <div className="pt-actions">
          {a.can_confirm && a.response !== 'confirmed' && <Button type={a.sign_first || a.video_here ? 'default' : 'primary'} size="large" loading={busy} onClick={() => void run(() => papi(`/api/portal/appointments/${encodeURIComponent(a.id)}/confirm`, { json: {} }), t.confirmed)}>{t.confirm}</Button>}
          {a.can_ask && <Button size="large" onClick={() => setAsking('change')}>{t.askChange}</Button>}
          {a.can_ask && <Button size="large" onClick={() => setAsking('cancel')}>{t.askCancel}</Button>}
          {a.can_ask && <Button size="large" icon={<PhoneOutlined />} onClick={() => setAsking('call')}>{t.askCall}</Button>}
        </div>
      )}
      {asking && (
        <div className="pt-ask">
          <Input.TextArea value={note} onChange={(e) => setNote(e.target.value)} autoSize={{ minRows: 2 }} maxLength={1000} placeholder={t.noteOptional} aria-label={t.noteOptional} />
          <div className="pt-actions"><Button type="primary" size="large" loading={busy} onClick={() => void run(() => papi(`/api/portal/appointments/${encodeURIComponent(a.id)}/ask`, { json: { ask: asking, note: note.trim() || null } }), t.asked)}>{asking === 'cancel' ? t.askCancel : asking === 'change' ? t.askChange : t.askCall}</Button><Button size="large" onClick={() => setAsking(null)}>{t.cancel}</Button></div>
        </div>
      )}
    </Card>
  );
}

export function AppointmentsPage() {
  const { t } = usePortal();
  const q = useQuery({ queryKey: ['portal-appointments'], queryFn: () => papi<{ available: boolean; upcoming: Appointment[]; past: Appointment[] }>('/api/portal/appointments') });
  const choices = useChoices();
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <Trouble error={q.error} retry={() => void q.refetch()} />;
  const books = Boolean(choices.data && (choices.data.on || choices.data.groups.length > 0));
  return (
    <>
      <h1 className="pt-hello">{t.appointments}</h1>
      {/* One way to get a visit: choose an open time. Asking the care team is for when no time fits, or when booking is off. */}
      {books && <div className="pt-actions"><Link to="/my/appointments/book"><Button size="large" block>{t.bookVisit}</Button></Link></div>}
      {q.data.available && <AskForVisit after={books} />}
      <h2 className="pt-section">{t.upcoming}</h2>
      {q.data.upcoming.length === 0 ? <Card><p className="pt-quiet">{t.noVisit}</p></Card> : q.data.upcoming.map((a) => <VisitCard key={a.id} a={a} onDone={() => void q.refetch()} />)}
      {q.data.past.length > 0 && <><h2 className="pt-section">{t.past}</h2>{q.data.past.slice(0, 10).map((a) => <Card key={a.id}><VisitLines a={a} />{a.again && <div className="pt-actions"><Link to={`/my/appointments/book?again=${encodeURIComponent(a.id)}`}><Button size="large">{t.bookAgain}</Button></Link></div>}</Card>)}</>}
    </>
  );
}

/** Asking for an appointment: the care team sets the time. Nothing is put on the calendar from here. */
function AskForVisit({ after }: { after: boolean }) {
  const { t } = usePortal();
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [when, setWhen] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const send = async () => {
    setBusy(true);
    try { await papi('/api/portal/appointment-requests', { json: { reason: reason.trim() || null, when: when.trim() || null } }); setDone(true); setOpen(false); setReason(''); setWhen(''); }
    catch (e) { void message.error(say(e, t)); }
    finally { setBusy(false); }
  };
  if (done) return <Card><p className="pt-ok"><CheckCircleFilled /> {t.askVisitDone}</p></Card>;
  if (!open) return after ? <Button type="link" className="pt-link pt-ask-us" onClick={() => setOpen(true)}>{t.askVisitInstead}</Button> : <div className="pt-actions"><Button size="large" block onClick={() => setOpen(true)}>{t.askVisit}</Button></div>;
  return (
    <Card>
      <h2 className="pt-section">{t.askVisit}</h2>
      <p className="pt-quiet">{t.askVisitIntro}</p>
      <label className="pt-label" htmlFor="pt-ask-what">{t.askVisitWhat}</label>
      <Input.TextArea id="pt-ask-what" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      <label className="pt-label" htmlFor="pt-ask-when">{t.askVisitWhen}</label>
      <Input id="pt-ask-when" size="large" maxLength={300} value={when} onChange={(e) => setWhen(e.target.value)} />
      <div className="pt-actions"><Button type="primary" size="large" loading={busy} disabled={!reason.trim()} onClick={() => void send()}>{t.askVisitSend}</Button><Button size="large" onClick={() => setOpen(false)}>{t.cancel}</Button></div>
    </Card>
  );
}

// ---------- Documents ----------

export function DocumentsPage({ self }: { self: boolean }) {
  const { t, lang } = usePortal();
  const { message } = App.useApp();
  const q = useQuery({ queryKey: ['portal-documents'], queryFn: () => papi<{ available: boolean; documents: Doc[] }>('/api/portal/documents') });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <Trouble error={q.error} retry={() => void q.refetch()} />;
  return (
    <>
      <h1 className="pt-hello">{t.documents}</h1>
      {self && <Link to="/my/consents" className="pt-link">{t.consentsLink}</Link>}
      {!q.data.available ? <Card><p className="pt-quiet">{t.docsOff}</p></Card> : q.data.documents.length === 0 ? <Card><p className="pt-quiet">{t.docsNone}</p></Card> : (
        <Card>
          <ul className="pt-list">
            {q.data.documents.map((d) => (
              <li key={d.id}>
                <span className="pt-list-main"><FileTextOutlined /> <strong>{d.name}</strong>{d.is_new && <Tag color="blue" variant="filled">{t.docNew}</Tag>}{d.signed && <Tag color="green" variant="filled">{t.docSigned}</Tag>}{d.only_you && <Tag variant="filled">{t.onlyYou}</Tag>}<span className="pt-meta">{longDate(d.date, lang)}</span></span>
                <Button icon={<DownloadOutlined />} onClick={() => void portalDownload(`/api/portal/documents/${d.id}/download`).then(() => q.refetch()).catch((e: unknown) => void message.error(say(e, t)))}>{t.download}</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

// ---------- Care plan and care team ----------

export function CarePlanPage() {
  const { t, lang } = usePortal();
  const plan = useQuery({ queryKey: ['portal-care-plan'], queryFn: () => papi<CarePlan>('/api/portal/care-plan') });
  const team = useQuery({ queryKey: ['portal-care-team'], queryFn: () => papi<CareTeam>('/api/portal/care-team') });
  if (plan.isLoading || team.isLoading) return <Loading />;
  const p = plan.data;
  return (
    <>
      <h1 className="pt-hello">{t.carePlan}</h1>
      {plan.error ? <Trouble error={plan.error} retry={() => void plan.refetch()} /> : !p?.available ? <Card><p className="pt-quiet">{t.planOff}</p></Card> : !p.shared ? <Card><p className="pt-quiet">{t.planNone}</p></Card> : (
        <>
          {(p.summary || p.in_your_words || p.strengths) && (
            <Card>
              {p.summary && <p className="pt-detail">{p.summary}</p>}
              {p.in_your_words && <><h3 className="pt-sub">{t.inYourWords}</h3><p className="pt-detail">{p.in_your_words}</p></>}
              {p.strengths && <><h3 className="pt-sub">{t.strengths}</h3><p className="pt-detail">{p.strengths}</p></>}
              {p.review_due && <p className="pt-quiet">{t.reviewBy(longDate(p.review_due, lang))}</p>}
            </Card>
          )}
          <h2 className="pt-section">{t.goals}</h2>
          {(p.goals ?? []).map((g) => (
            <Card key={g.id} title={g.in_your_words || g.goal}>
              {g.in_your_words && g.in_your_words !== g.goal && <p className="pt-quiet">{g.goal}</p>}
              {typeof g.progress === 'number' && <Progress percent={g.progress} size="small" aria-label={g.goal} />}
              {g.actions.length > 0 && <ul className="pt-steps">{g.actions.map((a, i) => <li key={i}><strong>{a.what}</strong><span className="pt-meta">{[a.who === 'you' ? t.youWord : a.who, a.how_often, a.due ? t.due(longDate(a.due, lang)) : null].filter(Boolean).join(' · ')}</span></li>)}</ul>}
            </Card>
          ))}
        </>
      )}
      {team.data && (team.data.office || team.data.people.length > 0) && (
        <Card title={t.yourTeam}>
          <ul className="pt-list">
            {team.data.people.map((person) => <li key={person.name}><span className="pt-list-main"><strong>{person.name}</strong><span className="pt-meta">{[person.lead ? t.lead : null, person.role].filter(Boolean).join(' · ')}</span></span>{person.phone && <a className="pt-link" href={`tel:${person.phone}`}><PhoneOutlined /> {formatPhone(person.phone)}</a>}</li>)}
            {team.data.office && <li><span className="pt-list-main"><strong>{team.data.office.name}</strong><span className="pt-meta">{t.office}</span></span>{team.data.office.phone && <a className="pt-link" href={`tel:${team.data.office.phone}`}><PhoneOutlined /> {formatPhone(team.data.office.phone)}</a>}</li>}
          </ul>
        </Card>
      )}
    </>
  );
}

// ---------- Settings ----------

const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);

export function SettingsPage({ me }: { me: Me }) {
  const { t, lang, setLang } = usePortal();
  const { message, modal } = App.useApp();
  const self = Boolean(me.acting?.self);
  const prefs = useQuery({ queryKey: ['portal-prefs'], queryFn: () => papi<Prefs>('/api/portal/prefs'), enabled: self });
  const helpers = useQuery({ queryKey: ['portal-helpers'], queryFn: () => papi<{ helpers: Helper[]; can_stop: boolean }>('/api/portal/helpers'), enabled: self });
  const save = (patch: Partial<Prefs> & { app_language?: string }) => papi<Prefs>('/api/portal/prefs', { method: 'PUT', json: patch }).then(() => { void message.success(t.saved); return prefs.refetch(); }).catch((e: unknown) => void message.error(say(e, t)));
  const p = prefs.data;
  return (
    <>
      <h1 className="pt-hello">{t.settings}</h1>
      {self && <Card title={t.profile}><Link to="/my/profile" className="pt-link">{t.profileEdit}</Link></Card>}
      <Card title={t.readLanguage}>
        <Radio.Group value={lang} onChange={(e) => { setLang(e.target.value as 'en' | 'es'); if (self) void papi('/api/portal/prefs', { method: 'PUT', json: { app_language: e.target.value } }).catch(() => undefined); }} options={[{ value: 'en', label: t.english }, { value: 'es', label: t.spanish }]} className="pt-choices" />
      </Card>
      {self && (prefs.isLoading ? <Loading /> : p && (
        <Card title={t.contactChoices}>
          <ul className="pt-switches">
            {([['calls_voicemail', t.voicemail], ['texts', t.texts], ['email', t.emails], ['mail', t.mail]] as const).map(([key, label]) => (
              <li key={key}><span id={`pt-${key}`}>{label}</span><Switch aria-labelledby={`pt-${key}`} checked={p[key]} onChange={(checked) => void save({ [key]: checked })} /></li>
            ))}
          </ul>
          <label className="pt-label" htmlFor="pt-spoken">{t.callLanguage}</label>
          <Select id="pt-spoken" size="large" className="pt-select" value={p.spoken_language} showSearch={{ optionFilterProp: 'label' }} onChange={(spoken_language: string) => void save({ spoken_language })} options={p.languages.map((l) => ({ value: l.value, label: LANGUAGE_NAMES[l.value] ?? l.label }))} />
          <span className="pt-label" id="pt-quiet-label">{t.quiet}</span>
          <div className="pt-quiet-hours" role="group" aria-labelledby="pt-quiet-label">
            {(['quiet_start', 'quiet_end'] as const).map((key, i) => <Select key={key} size="large" allowClear placeholder={t.quietNone} aria-label={`${t.quiet} ${i + 1}`} value={p[key] ?? undefined} onChange={(v?: string) => void save(v ? { [key]: v } : { quiet_start: null, quiet_end: null })} options={HALF_HOURS.map((h) => ({ value: h, label: clockTime(`2020-01-01T${h}:00`, lang) }))} />)}
          </div>
          <p className="pt-quiet">{[p.phone_on_file ? `${t.phoneOnFile}: ${p.phone_on_file}` : null, p.email_on_file ? `${t.emailOnFile}: ${p.email_on_file}` : null].filter(Boolean).join(' · ')}</p>
        </Card>
      ))}
      {self && helpers.data && (
        <Card title={t.helpers}>
          {helpers.data.helpers.length === 0 ? <p className="pt-quiet">{t.helpersNone}</p> : (
            <ul className="pt-list">
              {helpers.data.helpers.map((h) => (
                <li key={h.id}>
                  <span className="pt-list-main"><strong>{h.name}</strong><span className="pt-meta">{t.canSee}: {h.can_see_words.join(', ')}{h.ends_on ? ` · ${t.until(longDate(h.ends_on, lang))}` : ''}</span></span>
                  {helpers.data!.can_stop && <Button danger onClick={() => modal.confirm({ title: t.stopSure(h.name), okText: t.stopHelper, cancelText: t.cancel, okButtonProps: { danger: true }, onOk: () => papi(`/api/portal/helpers/${h.id}/stop`, { json: {} }).then(() => helpers.refetch()).catch((e: unknown) => void message.error(say(e, t))) })}>{t.stopHelper}</Button>}
                </li>
              ))}
            </ul>
          )}
          <Button type="link" className="pt-link" onClick={() => void papi('/api/portal/helpers/ask', { json: {} }).then(() => message.success(t.askHelperDone)).catch((e: unknown) => void message.error(say(e, t)))}>{t.askHelper}</Button>
        </Card>
      )}
      {self && <Card title={t.consents}><Link to="/my/consents" className="pt-link">{t.consentsLink}</Link></Card>}
      {me.acting?.scopes.includes('documents') && <RecordsCard />}
      {self && <GrievanceCard />}
      <Card>
        <Button danger onClick={() => modal.confirm({ title: t.closeSure, okText: t.closeAccount, cancelText: t.cancel, okButtonProps: { danger: true }, onOk: () => papi('/api/portal/account/close', { json: {} }).then(() => papi('/api/auth/sign-out', { json: {} })).then(() => { void message.success(t.closed); window.location.assign('/my/sign-in'); }).catch((e: unknown) => void message.error(say(e, t))) })}>{t.closeAccount}</Button>
      </Card>
    </>
  );
}

// ---------- Bills and payments (only where the agency bills members) ----------

interface Bills { available: boolean; owes?: number; credit?: number; balance?: number; charges?: Array<{ id: string; date: string; what: string; you_owe: number }>; statements?: Array<{ id: string; number: string; date: string; amount_due: number }>; receipts?: Array<{ number: string; date: string; amount: number; how: string }>; can_pay?: boolean; test?: boolean }
interface BillStatement { number: string; date: string; agency: { name: string; phone: string | null }; message: string; payment_options: string; amount_due: number; credit: number; charges: Array<{ date: string; what: string; you_paid: number; you_owe: number }>; payments: Array<{ date: string; description: string; amount: number }> }
const dollars = (v: number) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export function BillsPage() {
  const { t, lang } = usePortal();
  const { message } = App.useApp();
  const q = useQuery({ queryKey: ['portal-billing'], queryFn: () => papi<Bills>('/api/portal/billing') });
  const [open, setOpen] = useState<string | null>(null);
  const [amount, setAmount] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const one = useQuery({ queryKey: ['portal-statement', open], queryFn: () => papi<BillStatement>(`/api/portal/billing/statements/${open}`), enabled: Boolean(open) });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <Trouble error={q.error} retry={() => void q.refetch()} />;
  const b = q.data;
  if (!b.available) return <><h1 className="pt-hello">{t.bills}</h1><Card><p className="pt-quiet">{t.billsOff}</p></Card></>;
  const pay = async () => {
    const value = Number(amount || b.balance);
    setBusy(true);
    try { const { url } = await papi<{ url: string }>('/api/portal/billing/pay', { json: { amount: value } }); window.location.assign(url); }
    catch (e) { void message.error(say(e, t)); setBusy(false); }
  };
  if (open) {
    return (
      <>
        <Button type="link" className="pt-back" onClick={() => setOpen(null)}>{t.back}</Button>
        {one.isLoading ? <Loading /> : one.error || !one.data ? <Trouble error={one.error} retry={() => void one.refetch()} /> : (
          <Card title={`${one.data.number} · ${longDate(one.data.date, lang)}`}>
            <p className="pt-bill-total"><span>{t.amountDue}</span><strong>{dollars(one.data.amount_due)}</strong></p>
            {one.data.message && <p>{one.data.message}</p>}
            <ul className="pt-bill-list">{one.data.charges.map((c, i) => <li key={`${c.date}${i}`}><span>{longDate(c.date, lang)} · {c.what}</span><strong>{dollars(c.you_owe)}</strong></li>)}</ul>
            {one.data.payments.length > 0 && <><h3 className="pt-section">{t.receipts}</h3><ul className="pt-bill-list">{one.data.payments.map((p, i) => <li key={`${p.date}${i}`}><span>{longDate(p.date, lang)}</span><strong>{dollars(p.amount)}</strong></li>)}</ul></>}
            {one.data.payment_options && <><h3 className="pt-section">{t.howToPay}</h3><p className="pt-pre">{one.data.payment_options}</p></>}
          </Card>
        )}
      </>
    );
  }
  return (
    <>
      <h1 className="pt-hello">{t.bills}</h1>
      <Card tone={b.balance ? 'do' : 'plain'}>
        {b.balance ? <p className="pt-bill-total"><span>{t.youOwe}</span><strong>{dollars(b.balance)}</strong></p> : <p>{t.nothingOwed}</p>}
        {Boolean(b.credit) && <p className="pt-quiet">{t.credit(dollars(b.credit ?? 0))}</p>}
        {b.can_pay && (
          <div className="pt-pay">
            <label htmlFor="pt-pay-amount">{t.payAmount}</label>
            <Input id="pt-pay-amount" inputMode="decimal" prefix="$" value={amount} placeholder={(b.balance ?? 0).toFixed(2)} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} />
            <Button type="primary" size="large" block loading={busy} onClick={() => void pay()}>{t.payGo}</Button>
            {b.test && <p className="pt-quiet">{t.payTest}</p>}
          </div>
        )}
      </Card>
      {(b.charges ?? []).length > 0 && <Card title={t.charges}><ul className="pt-bill-list">{b.charges!.map((c) => <li key={c.id}><span>{longDate(c.date, lang)} · {c.what}</span><strong>{dollars(c.you_owe)}</strong></li>)}</ul></Card>}
      <Card title={t.statements}>
        {(b.statements ?? []).length ? <ul className="pt-bill-list">{b.statements!.map((s) => <li key={s.id}><Button type="link" className="pt-bill-link" onClick={() => setOpen(s.id)}>{longDate(s.date, lang)}</Button><strong>{dollars(s.amount_due)}</strong></li>)}</ul> : <p className="pt-quiet">{t.noStatements}</p>}
      </Card>
      <Card title={t.receipts}>
        {(b.receipts ?? []).length ? <ul className="pt-bill-list">{b.receipts!.map((r) => <li key={r.number}><span>{longDate(r.date, lang)} · {r.number}</span><strong>{dollars(r.amount)}</strong></li>)}</ul> : <p className="pt-quiet">{t.noReceipts}</p>}
      </Card>
    </>
  );
}
