// The page a member or guest opens from their link: no account and no install. Enter a name, check the camera and the sound, wait to be let in, then the
// visit, then what comes next. Nothing here names the member or the kind of care. A staff member's own link lists the visits that are open now.
// Precedents: Doxy.me check-in, Zoom for Healthcare waiting room. Requirements: TELE-002 to 009, 015, 029, 033, 043, 060, 133.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, ConfigProvider, Form, Input, Skeleton } from 'antd';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { API_URL } from '../../config';
import { ApiError } from '../../lib/api';
import { leaveQuickly } from '../../portal/api';
import { buildTheme } from '../../theme';
import '../../styles/visits.css';
import { Choose } from '../../ui/Choose';
import { OwnFace } from '../../shell/Brand';
import { Icon, type IconName } from '../../ui/Icon';
import { publicInfo, publicJoin, type PublicInfo, type Seat, type TwoLang } from './api';
import { useLocalMedia, type LocalMedia } from './devices';
import { Precall, Video } from './parts';
import { RoomView } from './RoomView';
import { formatPhone, setDisplayTimeZone } from '../../lib/format';
import { firstLang, visitStrings, type Lang, type VisitStrings } from './strings';
import { LEAVE_NOW, useRoom, type Closing } from './useRoom';
import { useSpanish } from '../../lib/spanish';

const seatKey = (room: string) => `supportsync.visit.seat:${room}`;
const stored = (room: string) => { try { return sessionStorage.getItem(seatKey(room)); } catch { return null; } };
const keep = (room: string, ticket: string | null) => { try { if (ticket) sessionStorage.setItem(seatKey(room), ticket); else sessionStorage.removeItem(seatKey(room)); } catch { /* private mode */ } };
const say = (x: TwoLang | string | null | undefined, lang: Lang): string => (!x ? '' : typeof x === 'string' ? x : x[lang] || x.en);
const whenWords = (at: string, lang: Lang, timeZone?: string) => new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone }).format(new Date(at));

/** The same way out as on the member website: gone from this page at once. */
function Quickly({ t }: { t: VisitStrings }) { return <Button danger type="primary" onClick={() => { window.dispatchEvent(new Event(LEAVE_NOW)); leaveQuickly(); }}>{t.quickly}</Button>; }
interface ShellProps { info?: PublicInfo | null; t: VisitStrings; lang: Lang; setLang: (l: Lang) => void; wide?: boolean; children: ReactNode }
function Shell({ info, t, lang, setLang, wide, children }: ShellProps) {
  const other = lang === 'es' ? 'en' : 'es';
  return (
    <div className={`vv-public${wide ? ' is-wide' : ''}`} lang={lang}>
      <header><OwnFace logo={info?.logoUrl} name={info?.agency ?? t.title} named={info?.logoNamed} /><div className="vv-row"><Button type="text" icon={<Icon name="translate" />} onClick={() => setLang(other)} lang={other}>{t.language}</Button><Quickly t={t} /></div></header><main>{children}</main>
    </div>
  );
}
function Card({ icon, title, children, actions }: { icon?: IconName; title: string; children?: ReactNode; actions?: ReactNode }) { return <section className="vv-card">{icon && <Icon name={icon} size={24} />}<h1>{title}</h1>{children}{actions && <div className="vv-row">{actions}</div>}</section>; }

export function VisitJoinPage() {
  const { room = '' } = useParams(); const [params] = useSearchParams(); const guest = params.get('g'); const [wanted, setLang] = useState<Lang>(firstLang); const lang = useSpanish('video', wanted); const t = visitStrings(lang);
  const q = useQuery({ queryKey: ['visit-public', room, guest], queryFn: () => publicInfo(room, guest, stored(room)), retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2, refetchInterval: (query) => (['early', 'personal'].includes(query.state.data?.state ?? '') ? 20_000 : false) });
  const media = useLocalMedia(); const [step, setStep] = useState<'details' | 'check' | 'room'>('details'); const [details, setDetails] = useState<{ name: string; passcode?: string; consent?: 'accept' | 'ask' } | null>(null); const [seat, setSeat] = useState<Seat | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [resume] = useState(() => stored(room)); 
  // Whoever is in the visit stays in it: a link that is used or over by now says nothing about them. What the page needs is what it knew when they joined.
  const [atJoin, setAtJoin] = useState<PublicInfo | null>(null); const info = step === 'room' && atJoin ? atJoin : q.data;
  useEffect(() => { document.title = t.title; document.documentElement.lang = lang; }, [lang, t.title]);
  // Times on this page are the agency's, like the time in the appointment's message.
  const zone = q.data && 'timeZone' in q.data ? q.data.timeZone : undefined; useEffect(() => { if (zone) setDisplayTimeZone(zone); }, [zone]);
  // A seat taken earlier on this device (from the member website, or before a reload): straight to the device check.
  if (resume && info?.state === 'open' && step === 'details' && !details && stored(room)) setStep('check');

  const join = useCallback(async () => {
    setBusy(true); setProblem(null);
    try { const made = await publicJoin(room, { name: details?.name ?? '-', passcode: details?.passcode ?? null, consentAccepted: details?.consent === 'accept', askStaff: details?.consent === 'ask', language: lang, guest, resume: stored(room) }); keep(room, made.ticket); setAtJoin(info ?? null); setSeat(made); setStep('room'); }
    catch (e) {
      // A seat that can no longer be used again: start from the name.
      if (stored(room) && !details) { keep(room, null); setStep('details'); } setProblem(e instanceof ApiError ? e.message : t.problem); if (e instanceof ApiError && e.status === 403) setStep('details');
    } finally { setBusy(false); }
  }, [details, guest, info, lang, room, t.problem]);
  const shell = (children: ReactNode, wide = false) => <ConfigProvider theme={buildTheme(undefined, false, false)}><App><Shell info={info} t={t} lang={lang} setLang={setLang} wide={wide}>{children}</Shell></App></ConfigProvider>;
  if (q.isPending && step !== 'room') return shell(<Skeleton active />);
  const down = step !== 'room' && q.error && !(q.error instanceof ApiError && q.error.status < 500); if (down) return shell(<Card icon="warning" title={t.problem} actions={<Button onClick={() => void q.refetch()}>{t.tryAgain}</Button>} />);
  const dead: [string, string] | null = !info ? [t.invalid, t.invalidHelp] : info.state === 'expired' ? [t.expired, t.expiredHelp] : info.state === 'used' ? [t.used, t.usedHelp] : info.state === 'ended' && step !== 'room' ? [t.ended, ''] : null;
  if (dead || !info) return shell(<Card icon="info" title={dead![0]}><p>{dead![1]} <CallUs phone={info?.phone ?? null} t={t} /></p></Card>);
  if (info.state === 'personal') return shell(<Card icon="video" title={info.withName ? t.with(info.withName) : t.title}>{info.open?.length ? <ul className="vv-open">{info.open.map((o) => <li key={o.room}><Link to={`/visit/${o.room}`}><span>{whenWords(o.start, lang, info.timeZone)}</span><b>{t.join}</b></Link></li>)}</ul> : <p>{t.noneOpen}</p>}<p><CallUs phone={info.phone} t={t} /></p></Card>);
  if (info.state === 'early') return shell(<Card icon="clock" title={t.early}><p>{t.earlyHelp(whenWords(info.opensAt!, lang, info.timeZone))}</p><p><CallUs phone={info.phone} t={t} /></p></Card>);
  const name = say(info.visitName, lang) || t.title;
  if (step === 'details') {
    return shell(
      <Card title={name}>
        {info.withName && <p>{t.with(info.withName)}</p>}{info.guestRole && <p>{t.guestAs(info.guestRole)}</p>}{info.locked && <Alert type="warning" showIcon title={t.locked} description={<>{t.lockedHelp} <CallUs phone={info.phone} t={t} /></>} />}{problem && <Alert type="error" showIcon title={problem} />}
        <Form layout="vertical" requiredMark={false} size="large" initialValues={details ?? {}} onFinish={(values: { name: string; passcode?: string; consent?: 'accept' | 'ask' }) => { setDetails(values); setProblem(null); setStep('check'); }}>
          <Form.Item name="name" label={t.yourName} extra={t.yourNameHelp} rules={[{ required: true, whitespace: true, message: t.nameNeeded }]}><Input maxLength={80} autoComplete="name" /></Form.Item>{info.needsPasscode && <Form.Item name="passcode" label={t.passcode} extra={t.passcodeHelp} rules={[{ required: true, message: t.passcodeNeeded }]}><Input maxLength={12} autoComplete="off" /></Form.Item>}
          {info.consent && <section aria-label={t.consentTitle}><h2>{t.consentTitle}</h2><div className="vv-consent" tabIndex={0}>{say(info.consent.text, lang).split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>)}</div><Form.Item name="consent" rules={[{ required: true, message: t.consentNeeded }]}><Choose label={t.consentTitle} options={[{ value: 'accept', label: t.consentAccept }, { value: 'ask', label: t.consentAsk }]} /></Form.Item></section>}
          <Button type="primary" htmlType="submit" block disabled={info.locked}>{t.next}</Button>
        </Form>{info.dialIn && <p>{t.byPhone(info.dialIn.number, info.dialIn.pin)}</p>}<p className="vv-quiet"><CallUs phone={info.phone} t={t} /></p>
      </Card>,
    );
  }
  if (step === 'check') return shell(<section className="vv-card is-wide"><Precall dialIn={info.dialIn} backgrounds={info.backgrounds} media={media} t={t} lang={lang} iceServers={info.iceServers ?? []} action={<Button type="primary" size="large" block loading={busy} onClick={() => void join()}>{busy ? t.joining : t.join}</Button>}>{problem && <Alert type="error" showIcon title={problem} />}</Precall></section>, true);
  return shell(seat && <JoinRoom key={seat.ticket} seat={seat} media={media} t={t} info={info} lang={lang} onRejoin={() => { setSeat(null); setStep('check'); }} onGone={() => keep(room, null)} />, true);
}

function JoinRoom({ seat, media, t, info, lang, onRejoin, onGone }: { seat: Seat; media: LocalMedia; t: VisitStrings; info: PublicInfo; lang: Lang; onRejoin: () => void; onGone: () => void }) {
  const room = useRoom({ ticket: seat.ticket, seatId: seat.seatId, iceServers: seat.iceServers, media }); const over = ['removed', 'ended', 'invalid'].includes(room.status); const { stop } = media;
  useEffect(() => { if (over) { onGone(); stop(); } }, [stop, onGone, over]);
  if (room.status === 'connecting') return <section className="vv-card"><Skeleton active /></section>;
  if (room.status === 'waiting') {
    const show = info.waitingMedia;
    return (
      <section className="vv-card is-wide vv-waiting">
        <div className="vv-preview">{show ? (show.kind === 'video' ? <video src={`${API_URL}${show.url}`} controls loop muted playsInline aria-label={say(show.alt, lang)} /> : <img src={`${API_URL}${show.url}`} alt={say(show.alt, lang)} />) : media.hasCam && media.cam ? <Video stream={media.stream} muted mirror label={t.you} /> : <div className="vv-none"><Icon name="videoOff" size={24} /><span>{t.cameraOff}</span></div>}</div>
        <div className="vv-stack" aria-live="polite"><h1>{t.waitingTitle}</h1>{room.waitingMessage && <p>{room.waitingMessage}</p>}<p>{t.waitingFor(info.withName ?? null)}</p><p className="vv-quiet">{t.waitingAlone}</p>
          {room.link === 'reconnecting' && <p className="vv-late">{t.reconnecting}</p>}{room.staffMessages.map((m) => <blockquote key={m.id}><small>{t.messageFrom(m.from)}</small>{m.text}</blockquote>)}<p className="vv-quiet"><CallUs phone={info.phone} t={t} /></p></div>
      </section>
    );
  }
  if (room.status === 'in') return <div className="vv-public-room"><RoomView backgrounds={info.backgrounds} room={room} media={media} t={t} lang={lang} quickly={<Quickly t={t} />} ticket={seat.ticket} features={info.features ?? { chat: true, screenShare: true, guests: true, reactions: true, whiteboard: true, breakouts: true, recording: false, captions: false, files: false, snapshots: false }} onLeave={() => media.stop()} /></div>;
  const [title, words]: [string, string] = room.status === 'removed' ? [t.removed, t.removedHelp] : room.status === 'left' ? [t.left, ''] : room.status === 'invalid' ? [t.invalid, ''] : [t.ended, say(info.closingMessage, lang)];
  return <Card icon={room.status === 'removed' || room.status === 'invalid' ? 'info' : 'ok'} title={title} actions={room.status === 'left' ? <Button type="primary" size="large" onClick={onRejoin}>{t.rejoin}</Button> : undefined}>{words && <p>{words}</p>}{room.closing && <After closing={room.closing} t={t} lang={lang} />}<p className="vv-quiet"><CallUs phone={info.phone} t={t} /></p></Card>;
}
/** Help by phone, with the number to tap. Without a number on the agency's profile it names the care team only. */
function CallUs({ phone, t }: { phone: string | null; t: VisitStrings }) { return phone ? <>{t.callUs} <a className="vv-call" href={`tel:${phone.replace(/[^+\d]/g, '')}`}>{formatPhone(phone)}</a>.</> : <>{t.callTeam}</>; }
/** What comes after the visit: the next appointment, how it went, and what is left to do. */
function After({ closing, t, lang }: { closing: Closing; t: VisitStrings; lang: Lang }) {
  return <>{closing.next && <p><b>{t.nextVisit}</b><br />{whenWords(closing.next.start, lang, closing.next.timeZone)}</p>}{(closing.feedback || closing.todos) && <div className="vv-row">{closing.feedback && <Button size="large" href={closing.feedback}>{t.tellUs}</Button>}{closing.todos && <Button size="large" href={closing.todos}>{t.toDos}</Button>}</div>}</>;
}
