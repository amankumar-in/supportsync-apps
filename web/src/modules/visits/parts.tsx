// Small pieces shared by the visit screens: a video picture, the device check, and the device chooser.
import { API_URL } from '../../config';
import { Alert, Button, Checkbox, Select, Space, Spin } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../ui/Icon';
import { checkConnection, permissionHelp, playTestTone, type LocalMedia } from './devices';
import type { IceServer } from './mesh';
import type { Lang, VisitStrings } from './strings';

/** A live picture (and its sound, unless muted). The stream is attached to the element directly: it is not a file. */
export function Video({ stream, muted, mirror, contain, speakerId, className, label }: { stream: MediaStream | null; muted?: boolean; mirror?: boolean; contain?: boolean; speakerId?: string | null; className?: string; label?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    if (stream) void el.play().catch(() => undefined);
  }, [stream]);
  useEffect(() => {
    const el = ref.current as (HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (el?.setSinkId && speakerId) void el.setSinkId(speakerId).catch(() => undefined);
  }, [speakerId]);
  return <video ref={ref} className={['vv-video', mirror ? 'vv-mirror' : '', contain ? 'vv-contain' : '', className ?? ''].filter(Boolean).join(' ')} autoPlay playsInline muted={muted} aria-label={label} />;
}

type Result = 'ok' | 'warn' | 'bad' | 'wait' | /** Nothing runs; the person has not tried it yet. */ 'open';
const Mark = ({ state }: { state: Result }) => (state === 'wait' ? <Spin size="small" /> : <Icon name={state === 'open' ? 'info' : state === 'ok' ? 'ok' : state === 'bad' ? 'failed' : 'warning'} className={`is-${state}`} />);
const Line = ({ state, label, text, children }: { state: Result; label: string; text: string; children?: ReactNode }) => (
  <div className="vv-check-line">
    <Mark state={state} />
    <div><b>{label}</b>{text && <p className={state === 'bad' ? 'vv-late' : 'vv-quiet'}>{text}</p>}{children && <div>{children}</div>}</div>
  </div>
);

/** The device choosers, used before the visit and during it. */
export interface Backdrop { url: string; name: string }
export function DeviceChooser({ media, t, backgrounds = [] }: { media: LocalMedia; t: VisitStrings; backgrounds?: Backdrop[] }) {
  return (
    <div className="l-grid l-g12 l-one l-min0">
      {media.cams.length > 0 && <label className="l-grid l-g4 l-one l-min0"><span>{t.camera}</span><Select value={media.cams.some((d) => d.id === media.camId) ? media.camId! : undefined} placeholder={media.cams[0]?.label} onChange={(v) => void media.chooseCam(v)} options={media.cams.map((d) => ({ value: d.id, label: d.label }))} popupMatchSelectWidth={false} /></label>}
      {media.mics.length > 0 && <label className="l-grid l-g4 l-one l-min0"><span>{t.microphone}</span><Select value={media.mics.some((d) => d.id === media.micId) ? media.micId! : undefined} placeholder={media.mics[0]?.label} onChange={(v) => void media.chooseMic(v)} options={media.mics.map((d) => ({ value: d.id, label: d.label }))} popupMatchSelectWidth={false} /></label>}
      {media.canChooseSpeaker && media.speakers.length > 0 && <label className="l-grid l-g4 l-one l-min0"><span>{t.speaker}</span><Select value={media.speakerId ?? media.speakers[0]?.id} onChange={(v) => media.chooseSpeaker(v)} options={media.speakers.map((d) => ({ value: d.id, label: d.label }))} popupMatchSelectWidth={false} /></label>}
      {media.hasMic && <Checkbox checked={media.noise} onChange={(e) => void media.setNoise(e.target.checked)}>{t.noiseOff}</Checkbox>}
      {media.hasCam && media.blurAvailable && <label className="l-grid l-g4 l-one l-min0"><span>{t.background}</span><Select value={media.background} disabled={media.blurStarting} loading={media.blurStarting} onChange={(v) => void media.setBackground(v)} options={[{ value: 'none', label: t.noBackground }, { value: 'blur', label: t.blur }, ...backgrounds.map((b) => ({ value: `${API_URL}${b.url}`, label: b.name }))]} popupMatchSelectWidth={false} /></label>}
      {media.hasCam && media.blurAvailable && <Checkbox checked={media.lowLight} disabled={media.blurStarting} onChange={(e) => void media.setLowLight(e.target.checked)}>{t.lowLight}</Checkbox>}
      {media.blurProblem && <Alert type="warning" showIcon title={t.blurStopped} description={media.blurProblem} />}
    </div>
  );
}

/** Before joining: the person sees their own picture, checks camera, microphone, speaker and connection, each with a
 *  plain pass or fail, and chooses which device to use. What they switch off here stays off when they join. */
export function Precall({ media, t, lang, iceServers, children, action, quiet, backgrounds, dialIn }: { /** Offered when the camera or microphone cannot be used (TELE-014). */ dialIn?: { number: string; pin: string } | null; backgrounds?: Backdrop[]; /** The page already has a heading for this. */ quiet?: boolean; media: LocalMedia; t: VisitStrings; lang: Lang; iceServers: IceServer[]; children?: ReactNode; action: ReactNode }) {
  const [heard, setHeard] = useState<'unknown' | 'asking' | 'yes' | 'no'>('unknown');
  const [net, setNet] = useState<'checking' | 'direct' | 'local_only' | 'none'>('checking');
  const started = Boolean(media.stream) || Boolean(media.problem);
  useEffect(() => {
    let live = true;
    void checkConnection(iceServers).then((r) => { if (live) setNet(r.kind); });
    return () => { live = false; };
    // Checked once when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const blocked = media.problem === 'blocked';
  const cam: [Result, string] = !started ? ['wait', t.checkIntro] : media.hasCam ? (media.cam ? ['ok', t.camOk] : ['warn', t.camOff]) : blocked ? ['bad', t.camBlocked] : ['warn', t.camNone];
  const mic: [Result, string] = !started ? ['wait', t.checkIntro] : media.hasMic ? (media.mic ? [media.level > 8 ? 'ok' : 'open', media.level > 8 ? t.micOk : t.micQuiet] : ['warn', t.micOff]) : blocked ? ['bad', t.micBlocked] : ['bad', t.micNone];
  const speaker: [Result, string] = heard === 'yes' ? ['ok', t.speakerOk] : heard === 'no' ? ['bad', t.speakerBad] : ['open', heard === 'asking' ? t.speakerAsk : ''];
  const connection: [Result, string] = net === 'checking' ? ['wait', t.netChecking] : net === 'direct' ? ['ok', t.netOk] : net === 'local_only' ? ['warn', t.netLocal] : ['bad', t.netBad];
  return (
    <div className="vv-precall">
      <div className="vv-precall-view">
        <div className="vv-self-preview">
          {media.hasCam && media.cam ? <Video stream={media.stream} muted mirror label={t.you} /> : <div className="vv-no-video"><Icon name="videoOff" size={24} /><span>{t.cameraOff}</span></div>}
          {started && <div className="vv-precall-toggles">
            <button type="button" className={`vv-control${media.mic ? '' : ' is-off'}`} disabled={!media.hasMic} aria-pressed={!media.mic} onClick={() => media.setMic(!media.mic)}><Icon name={media.mic ? 'mic' : 'micOff'} size={24} /><span>{media.mic ? t.mute : t.unmute}</span></button>
            <button type="button" className={`vv-control${media.cam ? '' : ' is-off'}`} disabled={!media.hasCam} aria-pressed={!media.cam} onClick={() => media.setCam(!media.cam)}><Icon name={media.cam ? 'video' : 'videoOff'} size={24} /><span>{media.cam ? t.stopVideo : t.startVideo}</span></button>
          </div>}
        </div>
        {media.hasMic && <progress className="vv-level" max={100} value={media.level} aria-label={t.microphone} />}
      </div>
      <div className="vv-precall-side">
        {!quiet && <h1>{t.checkTitle}</h1>}
        {children}
        {!started && <div className={quiet ? 'pg-line-do' : undefined}><Button size="large" block={quiet} loading={media.asking} onClick={() => void media.start()}>{t.allow}</Button></div>}
        {media.problem === 'unsupported' && <Alert type="error" showIcon title={t.unsupported} />}
        {media.problem === 'in_use' && <Alert type="warning" showIcon title={t.inUse} action={<Button size="small" onClick={() => void media.start()}>{t.tryAgain}</Button>} />}
        {blocked && (
          <Alert type="warning" showIcon title={t.blockedTitle} description={<ol className="vv-steps">{permissionHelp(lang).map((s) => <li key={s}>{s}</li>)}</ol>} action={<Button size="small" onClick={() => void media.start()}>{t.tryAgain}</Button>} />
        )}
        {(blocked || media.problem === 'unsupported') && dialIn && <p>{t.byPhone(dialIn.number, dialIn.pin)}</p>}
        {started && media.problem !== 'unsupported' && (
          <div className="l-grid l-g12">
            <Line state={cam[0]} label={t.camera} text={cam[1]} />
            <Line state={mic[0]} label={t.microphone} text={mic[1]} />
            <Line state={speaker[0]} label={t.speaker} text={speaker[1]}>
              {heard === 'asking'
                ? <Space><Button size="small" onClick={() => setHeard('yes')}>{t.speakerYes}</Button><Button size="small" onClick={() => setHeard('no')}>{t.speakerNo}</Button></Space>
                : <Button size="small" icon={<Icon name="speaker" />} onClick={() => { void playTestTone(media.speakerId).then(() => setHeard('asking')); }}>{t.speakerTest}</Button>}
            </Line>
            <Line state={connection[0]} label={t.connection} text={connection[1]} />
          </div>
        )}
        {started && <DeviceChooser media={media} t={t} backgrounds={backgrounds} />}
        <div className="vv-precall-action">{action}</div>
      </div>
    </div>
  );
}
