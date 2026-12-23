// The page a member or guest opens from their link. No sign-in and no install: enter a name, check the camera and
// sound, wait to be let in, then the visit. Nothing on this page names the member or the kind of care.
import { ClockCircleOutlined, GlobalOutlined, VideoCameraOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, ConfigProvider, Form, Input, Radio, Result, Skeleton, Typography } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { ApiError } from '../../lib/api';
import { buildTheme } from '../../theme';
import '../../styles/visits.css';
import { publicInfo, publicJoin, type PublicInfo, type Seat } from './api';
import { useLocalMedia, type LocalMedia } from './devices';
import { Precall, Video } from './parts';
import { RoomView } from './RoomView';
import { firstLang, visitStrings, type Lang, type VisitStrings } from './strings';
import { useRoom } from './useRoom';

const seatKey = (room: string) => `supportsync.visit.seat:${room}`;
const stored = (room: string) => { try { return sessionStorage.getItem(seatKey(room)); } catch { return null; } };
const keep = (room: string, ticket: string | null) => { try { if (ticket) sessionStorage.setItem(seatKey(room), ticket); else sessionStorage.removeItem(seatKey(room)); } catch { /* private mode */ } };

function Shell({ info, t, lang, setLang, wide, children }: { info?: PublicInfo | null; t: VisitStrings; lang: Lang; setLang: (l: Lang) => void; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={`vv-public${wide ? ' vv-public-wide' : ''}`}>
      <header className="vv-public-head">
        <div className="vv-public-brand">{info?.logoUrl ? <img src={info.logoUrl} alt="" /> : <VideoCameraOutlined />}<span>{info?.agency ?? t.title}</span></div>
        <Button type="text" icon={<GlobalOutlined />} onClick={() => setLang(lang === 'es' ? 'en' : 'es')} lang={lang === 'es' ? 'en' : 'es'}>{t.language}</Button>
      </header>
      <main className="vv-public-main">{children}</main>
    </div>
  );
}

export function VisitJoinPage() {
  const { room = '' } = useParams();
  const [params] = useSearchParams();
  const guest = params.get('g');
  const [lang, setLang] = useState<Lang>(firstLang);
  const t = visitStrings(lang);
  const q = useQuery({ queryKey: ['visit-public', room, guest], queryFn: () => publicInfo(room, guest), retry: false, refetchInterval: (query) => (query.state.data?.state === 'early' ? 30_000 : false) });
  const media = useLocalMedia();
  const [form] = Form.useForm<{ name: string; passcode?: string; consent?: 'accept' | 'ask' }>();
  const [step, setStep] = useState<'details' | 'check' | 'room'>('details');
  const [details, setDetails] = useState<{ name: string; passcode?: string; consent?: 'accept' | 'ask' } | null>(null);
  const [seat, setSeat] = useState<Seat | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [resume] = useState(() => stored(room));
  const info = q.data;

  useEffect(() => { document.title = t.title; document.documentElement.lang = lang; }, [lang, t.title]);
  // A seat taken earlier on this device (from the member website, or before a reload): straight to the device check.
  useEffect(() => { if (resume && info?.state === 'open' && step === 'details') setStep('check'); }, [info?.state, resume, step]);

  const join = useCallback(async () => {
    setBusy(true); setProblem(null);
    try {
      const made = await publicJoin(room, { name: details?.name ?? '-', passcode: details?.passcode ?? null, consentAccepted: details?.consent === 'accept', askStaff: details?.consent === 'ask', language: lang, guest, resume: stored(room) });
      keep(room, made.ticket); setSeat(made); setStep('room');
    } catch (e) {
      // A seat that can no longer be resumed: start again from the name.
      if (stored(room) && !details) { keep(room, null); setStep('details'); }
      setProblem(e instanceof ApiError ? e.message : t.problem);
      if (e instanceof ApiError && e.status === 403) setStep('details');
    } finally { setBusy(false); }
  }, [details, guest, lang, room, t.problem]);

  const theme = buildTheme(undefined, false, false);
  if (q.isPending) return <ConfigProvider theme={theme}><Shell t={t} lang={lang} setLang={setLang}><Skeleton active /></Shell></ConfigProvider>;
  const failed = q.error || !info;
  const dead = failed ? { title: t.invalid, help: t.invalidHelp } : info.state === 'expired' ? { title: t.expired, help: t.expiredHelp } : info.state === 'used' ? { title: t.used, help: t.usedHelp } : info.state === 'ended' && step !== 'room' ? { title: t.ended, help: '' } : null;
  if (dead) return <ConfigProvider theme={theme}><Shell info={info} t={t} lang={lang} setLang={setLang}><Result status="warning" title={dead.title} subTitle={<>{dead.help} {t.callUs(info?.phone ?? null)}</>} /></Shell></ConfigProvider>;
  if (info!.state === 'early') {
    const when = new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(info!.opensAt!));
    return <ConfigProvider theme={theme}><Shell info={info} t={t} lang={lang} setLang={setLang}><Result icon={<ClockCircleOutlined />} title={t.early} subTitle={<>{t.earlyHelp(when)} {t.callUs(info!.phone)}</>} /></Shell></ConfigProvider>;
  }

  return (
    <ConfigProvider theme={theme}>
      <App>
        <Shell info={info} t={t} lang={lang} setLang={setLang} wide={step !== 'details'}>
          {step === 'details' && (
            <div className="vv-card">
              <Typography.Title level={3} className="vv-h">{t.title}</Typography.Title>
              {info!.withName && <Typography.Paragraph type="secondary">{t.with(info!.withName)}</Typography.Paragraph>}
              {info!.guestRole && <Alert type="info" showIcon title={t.guestAs(info!.guestRole)} className="vv-gap" />}
              {info!.locked && <Alert type="warning" showIcon title={t.locked} description={`${t.lockedHelp} ${t.callUs(info!.phone)}`} className="vv-gap" />}
              {problem && <Alert type="error" showIcon title={problem} className="vv-gap" />}
              <Form form={form} layout="vertical" requiredMark={false} onFinish={(values) => { setDetails(values); setProblem(null); setStep('check'); }}>
                <Form.Item name="name" label={t.yourName} extra={t.yourNameHelp} rules={[{ required: true, whitespace: true, message: t.nameNeeded }]}><Input size="large" maxLength={80} autoComplete="name" autoFocus /></Form.Item>
                {info!.needsPasscode && <Form.Item name="passcode" label={t.passcode} extra={t.passcodeHelp} rules={[{ required: true, message: t.passcodeNeeded }]}><Input size="large" maxLength={12} autoComplete="off" /></Form.Item>}
                {info!.consent && (
                  <section className="vv-consent" aria-label={t.consentTitle}>
                    <Typography.Title level={5}>{t.consentTitle}</Typography.Title>
                    <div className="vv-consent-text" tabIndex={0}>{(info!.consent.text[lang] || info!.consent.text.en).split(/\n{2,}/).map((p) => <p key={p.slice(0, 40)}>{p}</p>)}</div>
                    <Form.Item name="consent" rules={[{ required: true, message: t.consentNeeded }]}>
                      <Radio.Group className="vv-consent-choice" options={[{ value: 'accept', label: t.consentAccept }, { value: 'ask', label: t.consentAsk }]} />
                    </Form.Item>
                  </section>
                )}
                <Button type="primary" size="large" htmlType="submit" block disabled={info!.locked}>{t.next}</Button>
              </Form>
              <Typography.Paragraph type="secondary" className="vv-help">{t.callUs(info!.phone)}</Typography.Paragraph>
            </div>
          )}
          {step === 'check' && (
            <div className="vv-card vv-card-wide">
              <Precall media={media} t={t} lang={lang} iceServers={info!.iceServers ?? []} action={<Button type="primary" size="large" block loading={busy} onClick={() => void join()}>{busy ? t.joining : t.join}</Button>}>
                {problem && <Alert type="error" showIcon title={problem} />}
              </Precall>
            </div>
          )}
          {step === 'room' && seat && <JoinRoom seat={seat} media={media} t={t} info={info!} lang={lang} onRejoin={() => { setSeat(null); setStep('check'); }} onGone={() => keep(room, null)} />}
        </Shell>
      </App>
    </ConfigProvider>
  );
}

function JoinRoom({ seat, media, t, info, lang, onRejoin, onGone }: { seat: Seat; media: LocalMedia; t: VisitStrings; info: PublicInfo; lang: Lang; onRejoin: () => void; onGone: () => void }) {
  const room = useRoom({ ticket: seat.ticket, seatId: seat.seatId, iceServers: seat.iceServers, media });
  const features = info.features ?? { chat: true, screenShare: true, guests: true, reactions: true };
  useEffect(() => { if (room.status === 'removed' || room.status === 'ended' || room.status === 'invalid') { onGone(); media.stop(); } }, [media, onGone, room.status]);
  if (room.status === 'connecting') return <div className="vv-card"><Skeleton active /></div>;
  if (room.status === 'waiting') {
    return (
      <div className="vv-card vv-card-wide vv-waiting">
        <div className="vv-self-preview">{media.hasCam && media.cam ? <Video stream={media.stream} muted mirror label={t.you} /> : <div className="vv-no-video"><VideoCameraOutlined /><span>{t.cameraOff}</span></div>}</div>
        <div className="vv-waiting-text" aria-live="polite">
          <Typography.Title level={3} className="vv-h">{t.waitingTitle}</Typography.Title>
          <Typography.Paragraph>{t.waitingFor(info.withName ?? null)}</Typography.Paragraph>
          {room.waitingMessage && <Typography.Paragraph>{room.waitingMessage}</Typography.Paragraph>}
          <Typography.Paragraph type="secondary">{t.waitingAlone}</Typography.Paragraph>
          {room.link === 'reconnecting' && <Alert type="warning" showIcon title={t.reconnecting} />}
          {room.staffMessages.map((m) => <Alert key={m.id} type="info" showIcon title={t.messageFrom(m.from)} description={m.text} className="vv-gap" />)}
          <Typography.Paragraph type="secondary" className="vv-help">{t.callUs(info.phone)}</Typography.Paragraph>
        </div>
      </div>
    );
  }
  if (room.status === 'in') return <div className="vv-public-room"><RoomView room={room} media={media} t={t} features={features} onLeave={() => media.stop()} /></div>;
  const closing = info.closingMessage?.[lang] || info.closingMessage?.en || '';
  return (
    <div className="vv-card">
      <Result
        status={room.status === 'removed' || room.status === 'invalid' ? 'warning' : 'success'}
        title={room.status === 'removed' ? t.removed : room.status === 'left' ? t.left : room.status === 'invalid' ? t.invalid : t.ended}
        subTitle={<>{room.status === 'removed' ? t.removedHelp : room.status === 'ended' ? closing : ''} {t.callUs(info.phone)}</>}
        extra={room.status === 'left' ? <Button type="primary" onClick={onRejoin}>{t.rejoin}</Button> : null}
      />
    </div>
  );
}
