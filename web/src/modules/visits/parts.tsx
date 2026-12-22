// Small pieces shared by the visit screens: a video picture, the device check, and the device chooser.
import { AudioMutedOutlined, AudioOutlined, CheckCircleFilled, CloseCircleFilled, ExclamationCircleFilled, SoundOutlined, VideoCameraAddOutlined, VideoCameraOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Select, Space, Spin, Typography } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';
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

type Result = 'ok' | 'warn' | 'bad' | 'wait';
const Mark = ({ state }: { state: Result }) => (state === 'ok' ? <CheckCircleFilled className="vv-ok" /> : state === 'bad' ? <CloseCircleFilled className="vv-bad" /> : state === 'warn' ? <ExclamationCircleFilled className="vv-warn" /> : <Spin size="small" />);
const Line = ({ state, label, text, children }: { state: Result; label: string; text: string; children?: ReactNode }) => (
  <div className="vv-check-line">
    <Mark state={state} />
    <div className="vv-check-body"><Typography.Text strong>{label}</Typography.Text><Typography.Text type={state === 'bad' ? 'danger' : 'secondary'}>{text}</Typography.Text>{children}</div>
  </div>
);

/** The device choosers, used before the visit and during it. */
export function DeviceChooser({ media, t }: { media: LocalMedia; t: VisitStrings }) {
  return (
    <div className="vv-devices">
      {media.cams.length > 0 && <label className="vv-field"><span>{t.camera}</span><Select value={media.cams.some((d) => d.id === media.camId) ? media.camId! : undefined} placeholder={media.cams[0]?.label} onChange={(v) => void media.chooseCam(v)} options={media.cams.map((d) => ({ value: d.id, label: d.label }))} popupMatchSelectWidth={false} /></label>}
      {media.mics.length > 0 && <label className="vv-field"><span>{t.microphone}</span><Select value={media.mics.some((d) => d.id === media.micId) ? media.micId! : undefined} placeholder={media.mics[0]?.label} onChange={(v) => void media.chooseMic(v)} options={media.mics.map((d) => ({ value: d.id, label: d.label }))} popupMatchSelectWidth={false} /></label>}
      {media.canChooseSpeaker && media.speakers.length > 0 && <label className="vv-field"><span>{t.speaker}</span><Select value={media.speakerId ?? media.speakers[0]?.id} onChange={(v) => media.chooseSpeaker(v)} options={media.speakers.map((d) => ({ value: d.id, label: d.label }))} popupMatchSelectWidth={false} /></label>}
      {media.hasMic && <Checkbox checked={media.noise} onChange={(e) => void media.setNoise(e.target.checked)}>{t.noiseOff}</Checkbox>}
      {media.hasCam && media.blurAvailable && <Checkbox checked={media.blur} disabled={media.blurStarting} onChange={(e) => void media.setBlur(e.target.checked)}>{media.blurStarting ? t.blurStarting : t.blur}</Checkbox>}
      {media.blurProblem && <Alert type="warning" showIcon title={t.blurStopped} description={media.blurProblem} />}
    </div>
  );
}

/** Before joining: the person sees their own picture, checks camera, microphone, speaker and connection, each with a
 *  plain pass or fail, and chooses which device to use. What they switch off here stays off when they join. */
export function Precall({ media, t, lang, iceServers, children, action }: { media: LocalMedia; t: VisitStrings; lang: Lang; iceServers: IceServer[]; children?: ReactNode; action: ReactNode }) {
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
  const mic: [Result, string] = !started ? ['wait', t.checkIntro] : media.hasMic ? (media.mic ? [media.level > 8 ? 'ok' : 'wait', media.level > 8 ? t.micOk : t.micQuiet] : ['warn', t.micOff]) : blocked ? ['bad', t.micBlocked] : ['bad', t.micNone];
  const speaker: [Result, string] = heard === 'yes' ? ['ok', t.speakerOk] : heard === 'no' ? ['bad', t.speakerBad] : ['wait', heard === 'asking' ? t.speakerAsk : ''];
  const connection: [Result, string] = net === 'checking' ? ['wait', t.netChecking] : net === 'direct' ? ['ok', t.netOk] : net === 'local_only' ? ['warn', t.netLocal] : ['bad', t.netBad];
  return (
    <div className="vv-precall">
      <div className="vv-precall-view">
        <div className="vv-self-preview">
          {media.hasCam && media.cam ? <Video stream={media.stream} muted mirror label={t.you} /> : <div className="vv-no-video"><VideoCameraOutlined /><span>{started ? t.cameraOff : t.camera}</span></div>}
          <div className="vv-precall-toggles">
            <Button shape="circle" size="large" type={media.mic ? 'default' : 'primary'} danger={!media.mic} disabled={!media.hasMic} icon={media.mic ? <AudioOutlined /> : <AudioMutedOutlined />} aria-label={media.mic ? t.mute : t.unmute} aria-pressed={!media.mic} onClick={() => media.setMic(!media.mic)} />
            <Button shape="circle" size="large" type={media.cam ? 'default' : 'primary'} danger={!media.cam} disabled={!media.hasCam} icon={media.cam ? <VideoCameraOutlined /> : <VideoCameraAddOutlined />} aria-label={media.cam ? t.stopVideo : t.startVideo} aria-pressed={!media.cam} onClick={() => media.setCam(!media.cam)} />
          </div>
        </div>
        {media.hasMic && <progress className="vv-level" max={100} value={media.level} aria-label={t.microphone} />}
      </div>
      <div className="vv-precall-side">
        <Typography.Title level={4} className="vv-h">{t.checkTitle}</Typography.Title>
        {children}
        {!started && <Button type="primary" size="large" loading={media.asking} onClick={() => void media.start()}>{t.allow}</Button>}
        {media.problem === 'unsupported' && <Alert type="error" showIcon title={t.unsupported} />}
        {media.problem === 'in_use' && <Alert type="warning" showIcon title={t.inUse} action={<Button size="small" onClick={() => void media.start()}>{t.tryAgain}</Button>} />}
        {blocked && (
          <Alert type="warning" showIcon title={t.blockedTitle} description={<ol className="vv-steps">{permissionHelp(lang).map((s) => <li key={s}>{s}</li>)}</ol>} action={<Button size="small" onClick={() => void media.start()}>{t.tryAgain}</Button>} />
        )}
        {started && media.problem !== 'unsupported' && (
          <div className="vv-checks" role="list">
            <Line state={cam[0]} label={t.camera} text={cam[1]} />
            <Line state={mic[0]} label={t.microphone} text={mic[1]} />
            <Line state={speaker[0]} label={t.speaker} text={speaker[1]}>
              {heard === 'asking'
                ? <Space><Button size="small" onClick={() => setHeard('yes')}>{t.speakerYes}</Button><Button size="small" onClick={() => setHeard('no')}>{t.speakerNo}</Button></Space>
                : <Button size="small" icon={<SoundOutlined />} onClick={() => { void playTestTone(media.speakerId).then(() => setHeard('asking')); }}>{t.speakerTest}</Button>}
            </Line>
            <Line state={connection[0]} label={t.connection} text={connection[1]} />
          </div>
        )}
        {started && <DeviceChooser media={media} t={t} />}
        <div className="vv-precall-action">{action}</div>
      </div>
    </div>
  );
}
