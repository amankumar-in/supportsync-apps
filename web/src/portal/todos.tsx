// The member website's first screen and each thing on it. A list of what to do comes first, one row each; a row opens a
// page with that one thing on it and one button to finish it. Precedents: MyChart "To Do" and the GOV.UK task list and
// "one thing per page" patterns. A button is never grayed out: pressing it says what is missing.
import { useTyped } from '../lib/typed';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Input, Progress, Tag } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { formatMoney } from '../lib/format';
import { ReadAloud } from '../platform/ReadAloud';
import { Icon, type IconName } from '../ui/Icon';
import { HomeScene } from './Scene';
import { Face } from '../ui/Face';
import { formatPhone } from '../lib/format';
import { notePasskey, passkeyNote, passkeysHere } from './passkeys-here';
import { papi, sendInPieces, type Appointment, type CareTeam, type FormItem, type Home, type Me, type PortalError, type Todo, type ToSign, type UploadCategory } from './api';
import { clockTime, dueWords, longDate, usePortal } from './context';
import { Loading, Trouble, VisitLines } from './pages';
import { BackLink } from './parts';
import { smallerPhoto } from './photo';
import { say } from './say';
import { plainName } from './doc-name';

const useHome = (me: Me) => useQuery({ queryKey: ['portal-home', me.acting?.member_id], queryFn: () => papi<Home>('/api/portal/home') });
const useRefresh = () => { const queries = useQueryClient(); return () => { void queries.invalidateQueries({ queryKey: ['portal-home'] }); void queries.invalidateQueries({ queryKey: ['portal-todo'] }); }; };

const KIND_ICON: Record<Todo['kind'], IconName> = { answer: 'note', confirm: 'ok', rsvp: 'calendar', upload: 'upload', review: 'file' };

/** One thing in a list: a picture of what it is, its name, one line about it, and the whole row opens it. */
/** `tone` colors the sign of a row by what it asks for: a paper to sign, a form, a step of the plan. */
export function Row({ to, onClick, icon, title, line, tag, busy, tone }: { to?: string; onClick?: () => void; icon: IconName; title: string; line?: ReactNode; tag?: ReactNode; busy?: boolean; tone?: 'sign' | 'form' | 'step' | 'visit' }) {
  const inside = (
    <>
      <span className={`pt-row-icon${tone ? ` is-${tone}` : ''}`}><Icon name={icon} size={24} /></span>
      <span className="pt-row-words"><strong>{title}</strong>{line && <span>{line}</span>}{tag && <span>{tag}</span>}</span>
      <Icon name="right" size={20} />
    </>
  );
  return <li>{to ? <Link to={to} className="pt-row-link">{inside}</Link> : <button type="button" className="pt-row-link" onClick={onClick} aria-busy={busy}>{inside}</button>}</li>;
}

/** "Not now" hides the offer on this device; the choice stays under Settings. */
const LATER_TEXTS = 'ss-portal-texts-later';

/** Offered once on a device with no passkey, so that signing in with a face or fingerprint becomes the usual way (PORT-023). */
function PasskeyOffer() {
  const { t } = usePortal();
  const [hidden, setHidden] = useState(() => !passkeysHere() || passkeyNote() !== null);
  const q = useQuery({ queryKey: ['portal-passkeys'], queryFn: () => papi<unknown[]>('/api/auth/passkey/list-user-passkeys'), enabled: !hidden });
  if (hidden || !q.data || q.data.length) return null;
  return (
    <section className="pt-tile is-offer">
      <span className="pt-row-icon"><Icon name="face" size={20} /></span>
      <div><h2>{t.passkeyOffer}</h2><p>{t.passkeyOfferWhy}</p></div>
      <div className="pt-offer l-flex l-mid l-g8"><Link to="/my/settings/sign-in"><Button>{t.passkeyAdd}</Button></Link><Button type="link" onClick={() => { notePasskey('declined'); setHidden(true); }}>{t.notNow}</Button></div>
    </section>
  );
}
/** Who looks after this person, with faces: the people the care plan page names, and the office's number to call. */
function CareTeamTile({ lead, write }: { lead?: boolean; write?: ReactNode }) {
  const { t } = usePortal();
  const team = useQuery({ queryKey: ['portal-care-team'], queryFn: () => papi<CareTeam>('/api/portal/care-team') }).data;
  if (!team?.people.length && !team?.office?.phone && !write) return null;
  const call = team?.office?.phone && <a href={`tel:${team.office.phone}`} className="pt-link"><Icon name="phone" size={20} /> {t.callUs(formatPhone(team.office.phone))}</a>;
  // On a day with nothing to do, the people who care for this person carry the page: large, each with their part, and the two ways to reach them (Headspace Care, One Medical).
  if (lead) return (
    <section className="pt-tile pt-team">
      <h2>{t.team}</h2>
      {Boolean(team?.people.length) && <ul className="pt-people">{team!.people.map((x) => <li key={x.name + (x.role ?? '')} className="pt-person"><Face name={x.name} size="head" /><strong>{x.name}</strong>{x.role && <span>{x.role}</span>}</li>)}</ul>}
      <div className="pt-team-reach l-flex l-mid l-g16">{write}{call}</div>
    </section>
  );
  return (
    <section className="pt-tile">
      <h2>{t.team}</h2>
      <ul className="l-list">{team?.people.map((x) => <li key={x.name + (x.role ?? '')} className="pt-person-row l-flex l-mid l-g12"><Face name={x.name} size="head" /><span className="pt-row-words"><strong>{x.name}</strong>{x.role && <span>{x.role}</span>}</span></li>)}</ul>
      {call}
    </section>
  );
}

export function HomePage({ me }: { me: Me }) {
  const { t, lang } = usePortal();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const refresh = useRefresh();
  const home = useHome(me);
  const [busy, setBusy] = useState(false);
  const [laterTexts, setLaterTexts] = useState(() => localStorage.getItem(LATER_TEXTS) === '1');
  if (home.isLoading) return <Loading />;
  if (home.error || !home.data) return <Trouble error={home.error} retry={() => void home.refetch()} />;
  const d = home.data;
  const visit = d.nextAppointment;
  const signVisit = visit?.sign_first ? visit : null;
  // Visits that wait for an answer are things to do too: the page never says all is done while one waits.
  const count = d.todos.length + d.waiting.length + d.toSign.length + d.forms.length + (signVisit ? 1 : 0) + (d.visitsToAnswer > 0 ? 1 : 0);
  const dueLine = (day: string | null) => (day ? dueWords(day, lang, t) : undefined);
  // A step from the care plan is named by what it asks; where it comes from is the small line. "From your care plan" twice tells nobody what to do.
  const says = (todo: Todo) => todo.kind === 'confirm' && Boolean(todo.question);
  const openVisitConsent = () => { setBusy(true); papi<{ path: string }>(`/api/portal/appointments/${encodeURIComponent(signVisit!.id)}/consent`, { json: {} }).then((r) => navigate(r.path, { state: { lang, back: '/my' } })).catch((e: unknown) => void message.error(say(e, t))).finally(() => setBusy(false)); };
  const confirm = (a: Appointment) => { setBusy(true); papi(`/api/portal/appointments/${encodeURIComponent(a.id)}/confirm`, { json: {} }).then(() => { void message.success(t.confirmed); refresh(); }).catch((e: unknown) => void message.error(say(e, t))).finally(() => setBusy(false)); };
  const chooseTexts = () => { setBusy(true); papi<{ path: string }>('/api/portal/prefs/texts', { json: {} }).then((r) => navigate(r.path, { state: { lang, back: '/my' } })).catch((e: unknown) => void message.error(say(e, t))).finally(() => setBusy(false)); };
  const part = (a: Appointment, what: 'month' | 'day') => new Intl.DateTimeFormat(lang, { [what]: what === 'month' ? 'short' : 'numeric', timeZone: a.time_zone }).format(new Date(a.start));
  const mayWrite = me.acting?.scopes.includes('messages');
  // With nothing to do and nothing new, the care team carries the page under the greeting.
  const light = count === 0 && !d.news?.length && d.sent.length === 0;
  // The page of somebody who is new to websites: a warm head that says whose it is and how much waits, what to do as large rows, and beside it
  // (under it on a phone) the next visit as a card with its day, the care team with faces, and the way to write to them.
  // After Headspace Care (the visit card on color, the care team), Zocdoc ("Up next"), Preply (the head band with what to do before the lesson) and Hers (the message card).
  return (
    <div className={light ? 'pt-home is-light' : 'pt-home'}>
      <header className="pt-hero">
        <HomeScene />
        <div className="pt-hero-words">
          <h1>{t.hello((me.acting?.self ? me.acting.name : me.name).split(' ')[0] ?? '')}</h1>
          {count > 0 ? <a href="#todo" className="pt-hero-do">{t.todoCount(count)} <Icon name="down" size={20} /></a> : <p><Icon name="ok" size={20} /> {t.todoNone}</p>}
        </div>
      {d.appointmentsAvailable && (
        <section className="pt-tile is-visit">
          <h2>{t.nextVisit}</h2>
          {visit ? <div className="l-flex l-g16"><span className="pt-day" aria-hidden><small>{part(visit, 'month')}</small><b>{part(visit, 'day')}</b></span><div><VisitLines a={visit} /></div></div> : <p className="pt-quiet">{t.noVisit}</p>}
          {visit?.response === 'confirmed' && <p className="pt-ok"><Icon name="ok" /> {t.confirmed}</p>}
          {visit && visit.can_confirm && visit.response !== 'confirmed' && !visit.sign_first && <Button size="large" type="primary" block loading={busy} onClick={() => confirm(visit)}>{t.confirm}</Button>}
          {visit ? <Link to="/my/appointments" className="pt-link">{t.allVisits}</Link> : <Link to="/my/appointments" className="pt-link">{t.askVisit} <Icon name="right" size={20} /></Link>}
        </section>
      )}
      </header>
      <div className="pt-home-main">
        {me.welcome_text && <p className="pt-notice">{me.welcome_text}</p>}
        {count > 0 && (
          <section className="pt-tile" id="todo">
            <h2>{t.todo}<b className="pt-count">{count}</b></h2>
        <ul className="pt-rows">
          {signVisit && <Row onClick={openVisitConsent} busy={busy} icon="video" title={t.videoSign} line={`${longDate(signVisit.start, lang, signVisit.time_zone)}, ${clockTime(signVisit.start, lang, signVisit.time_zone)}`} />}
          {d.toSign.map((s) => <Row key={s.id} to={`/my/sign-item/${s.id}`} icon="signature" tone="sign" title={s.title} line={[s.paper ? t.paperComing : t.toSign, dueLine(s.due_on)].filter(Boolean).join(' · ')} />)}
          {d.todos.map((todo) => <Row key={todo.id} to={`/my/todo/${todo.id}`} icon={KIND_ICON[todo.kind]} tone="step" title={(says(todo) && todo.question) || todo.title} line={[says(todo) ? todo.title : null, dueLine(todo.due_on)].filter(Boolean).join(' · ') || undefined} tag={todo.status === 'returned' ? <Tag color="orange" variant="filled">{t.itsBack}</Tag> : undefined} />)}
          {d.forms.map((f) => <Row key={f.id} to={`/my/form/${f.id}`} icon="assessment" tone="form" title={f.title} line={[t.formRow, dueLine(f.due_on)].filter(Boolean).join(' · ')} />)}
          {d.visitsToAnswer > 0 && <Row to="/my/appointments" icon="calendar" tone="visit" title={t.visitsWaiting(d.visitsToAnswer)} />}
          {d.waiting.map((todo) => <Row key={todo.id} to={`/my/todo/${todo.id}`} icon="phone" title={todo.title} line={t.weCall} />)}
        </ul>
          </section>
        )}
      {Boolean(d.news?.length) && (
        <section className="pt-tile">
          <h2>{t.newTitle}</h2>
          <ul className="pt-rows">{d.news!.map((x) => (
            <Row key={`${x.kind}:${x.id}`} to={x.kind === 'message' ? `/my/messages?t=${x.id}` : x.kind === 'document' ? `/my/documents/${x.id}` : '/my/health'}
              icon={x.kind === 'message' ? 'chat' : x.kind === 'document' ? 'file' : 'vitals'}
              title={x.kind === 'message' ? t.newMessages(x.n) : x.kind === 'document' ? plainName(x.name, t) : t.newResults(x.n)}
              line={[x.kind === 'message' ? t.newFrom(x.name) : x.kind === 'document' ? t.newDocument : '', longDate(x.at, lang)].filter(Boolean).join(' · ')} />
          ))}</ul>
        </section>
      )}
      {d.sent.length > 0 && (
        <section className="pt-tile">
          <h2>{t.sentTitle}</h2>
          <ul className="pt-rows">{d.sent.map((todo) => <Row key={todo.id} to={`/my/todo/${todo.id}`} icon={todo.status === 'reported' ? 'clock' : 'ok'} title={todo.title} line={todo.status === 'reported' ? t.checking : t.checked} />)}</ul>
        </section>
      )}
        {light && <CareTeamTile lead write={mayWrite && <Link to={d.unread > 0 ? '/my/messages' : '/my/messages?new=1'}><Button type="primary" size="large" icon={<Icon name="chat" />}>{d.unread > 0 ? t.newMessages(d.unread) : t.writeMessage}</Button></Link>} />}
      </div>
      <aside className="pt-home-side">
        {mayWrite && !light && (
          <Link to={d.unread > 0 ? '/my/messages' : '/my/messages?new=1'} className="pt-tile is-write">
            <span className="pt-row-icon"><Icon name="chat" size={24} /></span>
            <span><strong>{d.unread > 0 ? t.newMessages(d.unread) : t.writeMessage}</strong><small>{t.team}</small></span>
            <Icon name="right" size={20} />
          </Link>
        )}
        {!light && <CareTeamTile />}
        {d.balance > 0 && <ul className="pt-rows"><Row to="/my/bills" icon="billing" title={t.bills} line={t.balance(formatMoney(d.balance))} /></ul>}
      {d.offerTexts && !laterTexts && (
        <section className="pt-tile is-offer">
          <span className="pt-row-icon"><Icon name="chat" size={20} /></span>
          <div><h2>{t.textsTitle}</h2><p>{t.textsWhy}</p></div>
          <div className="pt-offer l-flex l-mid l-g8"><Button loading={busy} onClick={chooseTexts}>{t.textsChoose}</Button><Button type="link" onClick={() => { localStorage.setItem(LATER_TEXTS, '1'); setLaterTexts(true); }}>{t.notNow}</Button></div>
        </section>
      )}
        {me.acting?.self !== false && <PasskeyOffer />}
      </aside>
    </div>
  );
}

// ---------- One thing on its own page ----------

function Back() {
  const { t } = usePortal();
  return <BackLink to="/my" label={t.backHome} />;
}

/** Said after something was sent, and read out by a screen reader (PORT-081). */
function Done({ words }: { words: string }) {
  const { t } = usePortal();
  const navigate = useNavigate();
  return (
    <div className="pt-sent" role="status">
      <span className="pt-sent-mark"><Icon name="ok" size={24} /></span>
      <h1 className="pt-hello">{words}</h1>
      <Button type="primary" size="large" block onClick={() => navigate('/my')}>{t.backHome}</Button>
    </div>
  );
}

/** A few answers as large buttons; the one picked is filled in. */
function Pick<V extends string>({ label, value, options, onChange }: { label: string; value: V | null; options: Array<{ value: V; label: string }>; onChange: (value: V) => void }) {
  return (
    <div className="pt-pick" role="radiogroup" aria-label={label}>
      {options.map((o) => <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}><span className="pt-pick-dot" />{o.label}</button>)}
    </div>
  );
}

const words = (todo: Todo) => [todo.title, todo.detail, todo.question].filter(Boolean).join('. ');

/** A photo or a paper: taken now or chosen, said what it is, then sent with a bar that shows how far it is. */
export function Upload({ todoId, onSent }: { /** None for a file sent from Documents, where nobody asked for it. */ todoId: string | null; onSent: () => void }) {
  const { t } = usePortal();
  const camera = useRef<HTMLInputElement | null>(null);
  const chooser = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [category, setCategory] = useState<UploadCategory | null>(null);
  const [state, setState] = useState<'idle' | 'preparing' | number>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const phone = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
  useEffect(() => {
    if (!file || !file.type.startsWith('image/')) { setPreview(null); return; }
    const url = URL.createObjectURL(file); setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const take = async (picked: File | undefined) => { if (!picked) return; setProblem(null); setState('preparing'); setFile(await smallerPhoto(picked)); setState('idle'); };
  const send = async () => {
    if (!file) return setProblem(t.pickFirst);
    // A document that was asked for by name is not asked about again: the care team knows what it is.
    const kind = category ?? (todoId ? 'other' : null); if (!kind) return setProblem(t.whatIsIt);
    setProblem(null); setState(0);
    try { await sendInPieces(todoId, file, kind, setState); onSent(); }
    catch (e) {
      // A send that reached us before the connection dropped is already on file: it is not sent twice.
      if ((e as PortalError).status === 409) return onSent();
      setProblem((e as PortalError).status === 0 ? t.sendDropped : say(e, t)); setState('idle');
    }
  };
  return (
    <>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ''; }} />
      <input ref={chooser} type="file" accept="image/*,.pdf" hidden onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ''; }} />
      {!file && (
        <>
          <p className="pt-quiet">{phone ? t.photoWhy : t.fileHelp}</p>
          {phone && <Button size="large" block icon={<Icon name="camera" />} onClick={() => camera.current?.click()}>{t.takePhoto}</Button>}
          <Button size="large" block icon={<Icon name="upload" />} onClick={() => chooser.current?.click()}>{t.pickFile}</Button>
        </>
      )}
      {state === 'preparing' && <p className="pt-quiet" role="status">{t.preparing}</p>}
      {file && (
        <div className="pt-picked">
          {preview ? <img src={preview} alt="" /> : <Icon name="file" size={24} />}
          <span>{file.name}</span>
          <Button onClick={() => { setFile(null); setState('idle'); }} disabled={typeof state === 'number'}>{t.change}</Button>
        </div>
      )}
      {!todoId && <><p className="pt-label">{t.whatIsIt}</p><Pick label={t.whatIsIt} value={category} onChange={(v) => { setCategory(v); setProblem(null); }} options={(['id', 'insurance', 'income', 'directive', 'other'] as const).map((v) => ({ value: v, label: t.categories[v] }))} /></>}
      {typeof state === 'number' && <div role="status"><Progress percent={state} showInfo={false} /><p className="pt-quiet">{t.sending(state)}</p></div>}
      {category === 'directive' && <p className="pt-quiet">{t.directiveHelp}</p>}
      {problem && <Alert type="error" showIcon title={problem} />}
      <Button type="primary" size="large" block loading={typeof state === 'number'} onClick={() => void send()}>{t.sendFile}</Button>
    </>
  );
}

/** What was sent, for a to-do that is with the care team or finished. */
function SentView({ todo }: { todo: Todo }) {
  const { t, lang } = usePortal();
  const sent = todo.sent;
  const chosen = sent?.choice ? ({ correct: t.correct, needs_change: t.needsChange, read: t.iRead, yes: t.rsvpYes, no: t.rsvpNo, change: t.rsvpChange } as Record<string, string>)[sent.choice] : null;
  return (
    <>
      <p><Tag color={todo.status === 'reported' ? 'gold' : 'green'} variant="filled">{todo.status === 'reported' ? t.checking : t.checked}</Tag></p>
      {todo.question && <p className="pt-question">{todo.question}</p>}
      {sent && (
        <dl className="pt-answers">
          <dt>{sent.at ? t.sentOn(longDate(sent.at, lang)) : t.youSent}</dt>
          <dd className="pt-words">{[chosen, sent.text, sent.file_name, sent.category ? t.categories[sent.category] : null].filter(Boolean).join(' · ')}</dd>
        </dl>
      )}
    </>
  );
}

function Ask({ todo, seen, onSent }: { todo: Todo; seen: boolean; onSent: () => void }) {
  const { t } = usePortal();
  const [text, setText] = useState(''); useTyped('answer', text, setText);
  const [choice, setChoice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const respond = async (body: { text?: string | null; choice?: string | null }) => {
    setBusy(true); setProblem(null);
    try { await papi(`/api/portal/todos/${todo.id}/respond`, { json: body }); onSent(); }
    catch (e) { setProblem(say(e, t)); setBusy(false); }
  };
  const send = () => {
    if (todo.kind === 'review') return void respond({ choice: 'read' });
    if (todo.kind === 'answer') return text.trim() ? void respond({ text: text.trim() }) : setProblem(t.writeFirst);
    if (!choice) return setProblem(t.pickOne);
    const wantsWords = choice === 'needs_change' || choice === 'change';
    if (wantsWords && !text.trim()) return setProblem(t.writeFirst);
    void respond({ choice, text: wantsWords ? text.trim() : null });
  };
  const wantsWords = todo.kind === 'answer' || choice === 'needs_change' || choice === 'change';
  const wordsLabel = todo.kind === 'answer' ? t.answer : choice === 'change' ? t.whatWouldChange : t.whatChange;
  return (
    <>
      {todo.kind === 'confirm' && <Pick label={todo.title} value={choice} onChange={(v) => { setChoice(v); setProblem(null); }} options={[...(seen ? [{ value: 'correct', label: t.correct }] : []), { value: 'needs_change', label: t.needsChange }]} />}
      {todo.kind === 'rsvp' && <Pick label={todo.title} value={choice} onChange={(v) => { setChoice(v); setProblem(null); }} options={[{ value: 'yes', label: t.rsvpYes }, { value: 'no', label: t.rsvpNo }, { value: 'change', label: t.rsvpChange }]} />}
      {wantsWords && (
        <label className="pt-field">
          <span className="pt-label">{wordsLabel}</span>
          <Input.TextArea value={text} onChange={(e) => { setText(e.target.value); setProblem(null); }} autoSize={{ minRows: 3, maxRows: 10 }} maxLength={4000} />
        </label>
      )}
      {problem && <Alert type="error" showIcon title={problem} />}
      <Button type="primary" size="large" block loading={busy} onClick={send}>{todo.kind === 'review' ? t.markRead : todo.kind === 'answer' ? t.sendAnswer : t.send}</Button>
    </>
  );
}

export function TodoPage({ me }: { me: Me }) {
  const { t, lang } = usePortal();
  const { message } = App.useApp();
  const { id = '' } = useParams();
  const refresh = useRefresh();
  const [sent, setSent] = useState(false);
  const [calling, setCalling] = useState(false);
  const q = useQuery({ queryKey: ['portal-todo', id, lang], queryFn: () => papi<Todo>(`/api/portal/todos/${encodeURIComponent(id)}`), enabled: !sent });
  const done = () => { setSent(true); refresh(); };
  // Asked for by a press, so that the "confirm it is you" dialog never opens by itself.
  const address = useQuery({ queryKey: ['portal-todo-address', id], queryFn: () => papi<{ address: string | null }>(`/api/portal/todos/${encodeURIComponent(id)}/address`), enabled: false, retry: false, gcTime: 0 });
  if (sent) return <Done words={t.sentDone} />;
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <><Back />{(q.error as PortalError | null)?.status === 404 ? <p>{t.gone}</p> : <Trouble error={q.error} retry={() => void q.refetch()} />}</>;
  const todo = q.data;
  const self = me.acting?.self !== false;
  // "This is correct" is offered only when the thing asked about is on the page.
  const seen = todo.shows === 'address' ? Boolean(address.data?.address) : todo.shows === 'phone' || todo.shows === 'email' ? Boolean(todo.known) : true;
  const unread = todo.shows === 'privacy_notice' && !me.privacy_notice;
  const open = todo.status === 'open' || todo.status === 'returned' || todo.status === 'call_requested';
  const callMe = async () => {
    setCalling(true);
    try { await papi(`/api/portal/todos/${todo.id}/call-me`, { json: {} }); void message.success(t.callAsked); refresh(); await q.refetch(); }
    catch (e) { void message.error(say(e, t)); }
    finally { setCalling(false); }
  };
  return (
    <>
      <Back />
      <h1 className="pt-hello">{todo.title}</h1>
      {(todo.only_you || todo.not_translated) && <p>{todo.only_you && <Tag variant="filled">{t.onlyYou}</Tag>}{todo.not_translated && <Tag variant="filled">{t.inEnglish}</Tag>}</p>}
      {!open && <SentView todo={todo} />}
      {open && (
        <div className="pt-one">
          {todo.due_on && <p className="pt-quiet">{dueWords(todo.due_on, lang, t)}</p>}
          {todo.status === 'returned' && todo.return_reason && <p className="pt-returned"><strong>{t.sentBack}</strong> {todo.return_reason}</p>}
          {todo.status === 'call_requested' && <p className="pt-returned">{t.weCallBody}</p>}
          {todo.detail && <p className="pt-detail">{todo.detail}</p>}
          {todo.question && <p className="pt-question">{todo.question}</p>}
          {todo.known && <p className="pt-known">{todo.known.includes('@') ? todo.known : formatPhone(todo.known)}</p>}
          {todo.shows === 'address' && self && (address.data
            ? <p className="pt-known">{address.data.address ?? t.notShownHere}</p>
            : <Button size="large" block loading={address.isFetching} onClick={() => void address.refetch()}>{t.showAddress}</Button>)}
          {(todo.shows === 'phone' || todo.shows === 'email') && !todo.known && <p className="pt-quiet">{t.notShownHere}</p>}
          {todo.shows === 'privacy_notice' && <p className="pt-notice">{me.privacy_notice ?? t.privacyCall}</p>}
          {(todo.detail || todo.question) && <ReadAloud text={words(todo)} language={todo.not_translated ? 'en' : lang} start={t.readAloud} stop={t.stopReading} />}
          {todo.kind === 'upload' ? <Upload todoId={todo.id} onSent={done} /> : unread ? null : <Ask todo={todo} seen={seen} onSent={done} />}
          {todo.status !== 'call_requested' && <Button size="large" block icon={<Icon name="phone" />} loading={calling} onClick={() => void callMe()}>{todo.not_translated ? t.callMyLanguage : t.callMe}</Button>}
        </div>
      )}
    </>
  );
}

/** Something to sign: read and sign here, or ask to be called (PORT-082). */
export function SignItemPage({ me }: { me: Me }) {
  const { t, lang } = usePortal();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { id = '' } = useParams();
  const home = useHome(me);
  const [busy, setBusy] = useState<'sign' | 'call' | null>(null);
  const [called, setCalled] = useState(false);
  if (called) return <Done words={t.callAsked} />;
  if (home.isLoading) return <Loading />;
  if (home.error || !home.data) return <Trouble error={home.error} retry={() => void home.refetch()} />;
  const item: ToSign | undefined = home.data.toSign.find((s) => s.id === id);
  if (!item) return <><Back /><p>{t.gone}</p></>;
  const open = () => { setBusy('sign'); papi<{ path: string }>(`/api/portal/sign/${item.id}/open`, { json: {} }).then((r) => navigate(r.path, { state: { lang, back: '/my' } })).catch((e: unknown) => { void message.error(say(e, t)); setBusy(null); }); };
  const online = () => { setBusy('sign'); papi(`/api/portal/sign/${item.id}/online`, { json: {} }).then(async () => { await home.refetch(); void message.success(t.signOnlineDone); }).catch((e: unknown) => void message.error(say(e, t))).finally(() => setBusy(null)); };
  const call = () => { setBusy('call'); papi(`/api/portal/sign/${item.id}/call-me`, { json: {} }).then(() => setCalled(true)).catch((e: unknown) => { void message.error(say(e, t)); setBusy(null); }); };
  return (
    <>
      <Back />
      <h1 className="pt-hello">{item.title}</h1>
      <div className="pt-one">
        {item.due_on && <p className="pt-quiet">{dueWords(item.due_on, lang, t)}</p>}
        {item.paper ? <><p>{t.paperComing}</p><Button size="large" block loading={busy === 'sign'} onClick={online}>{t.signOnline}</Button></> : item.needs_staff ? <p>{t.needsStaff}</p> : <Button type="primary" size="large" block loading={busy === 'sign'} onClick={open}>{t.signThis}</Button>}
        <Button size="large" block icon={<Icon name="phone" />} loading={busy === 'call'} onClick={call}>{t.callMe}</Button>
      </div>
    </>
  );
}

/** A form the care team fills in with the member by phone. */
export function FormItemPage({ me }: { me: Me }) {
  const { t, lang } = usePortal();
  const { message } = App.useApp();
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const home = useHome(me);
  const [busy, setBusy] = useState(false);
  const [called, setCalled] = useState(false);
  if (called) return <Done words={t.callAsked} />;
  if (home.isLoading) return <Loading />;
  if (home.error || !home.data) return <Trouble error={home.error} retry={() => void home.refetch()} />;
  const item: FormItem | undefined = home.data.forms.find((f) => f.id === id);
  if (!item) return <><Back /><p>{t.gone}</p></>;
  const call = () => { setBusy(true); papi(`/api/portal/forms/${item.id}/call-me`, { json: {} }).then(() => setCalled(true)).catch((e: unknown) => { void message.error(say(e, t)); setBusy(false); }); };
  return (
    <>
      <Back />
      <h1 className="pt-hello">{item.title}</h1>
      <div className="pt-one">
        {item.due_on && <p className="pt-quiet">{dueWords(item.due_on, lang, t)}</p>}
        <Button type="primary" size="large" block onClick={() => void navigate(`/my/forms/${item.id}`)}>{t.openForm}</Button>
        <Button size="large" block icon={<Icon name="phone" />} loading={busy} onClick={call}>{t.callMe}</Button>
      </div>
    </>
  );
}

