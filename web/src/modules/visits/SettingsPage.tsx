// Admin › Video visits: what an agency can change about video visits without a code change. Laid out and saved the
// same way as Admin › Scheduling rules: each change saves as it is made.
import { agencyDay } from '../../lib/format';
import { useQuery } from '@tanstack/react-query';
import { Alert, Segmented, Select, Tag, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import '../calendar/_parts/settings.css';
import { Failed, Loading, Row, SavedBadge, SavedProvider, SaveOnBlurInput, SaveOnBlurNumber, Section, SwitchRow, useTrack } from '../calendar/settings/common';
import { CalPage } from '../calendar/shared';
import type { TwoLang } from './api';
import { dateFormats } from '../../lib/dates-input';

interface Settings {
  opensMinutesBefore: number; closesHoursAfter: number; joinButtonMinutes: number; lateAfterMinutes: number; rejoinMinutes: number; endWarningMinutes: number;
  waitingMessage: TwoLang; closingMessage: TwoLang; identifiers: string[]; identifiersRequired: number; quickReplies: string[];
  features: { chat: boolean; screenShare: boolean; guests: boolean; reactions: boolean; whiteboard?: boolean; breakouts?: boolean; recording?: boolean; captions?: boolean }; speechLanguage?: 'auto' | 'en' | 'es'; speechToText?: 'none' | 'simulator' | 'self_hosted'; consentText: TwoLang; consentApprovedBy: string | null; consentApprovedOn: string | null;
}
interface Answer { settings: Settings; defaults: Settings; notes: Record<string, string>; canEdit: boolean; media: { label: string; maxParticipants: number; carriesMedia: boolean; addressDiscovery: boolean; relay: boolean; agreementOnRecord: boolean } }

export function VisitSettingsPage() {
  const { can } = useMeta();
  return (
    <CalPage title="Video visits" subtitle={<SavedBadge />} wide>
      <SavedProvider>{can('setup.customize') ? <Rules /> : <Alert type="warning" showIcon title="Only administrators can change video visit settings." />}</SavedProvider>
    </CalPage>
  );
}

function Rules() {
  const track = useTrack();
  const [lang, setLang] = useState<'en' | 'es'>('en');
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['visit-settings'], queryFn: () => api<Answer>('/api/visits/settings') });
  const save = async (patch: Partial<Settings>) => { await track(api('/api/visits/settings', { method: 'PATCH', json: patch })); void refetch(); };
  if (isPending) return <Loading />;
  if (error || !data) return <Failed error={error} retry={() => void refetch()} />;
  const s = data.settings;
  const proposed = (key: string) => (data.notes[key]?.includes('Not confirmed') && s[key as keyof Settings] === data.defaults[key as keyof Settings] ? <Tag color="gold">Proposed default · not confirmed</Tag> : null);
  const lines = (text: string) => text.split('\n').map((x) => x.trim()).filter(Boolean);
  const approved = Boolean(s.consentText.en.trim() && s.consentApprovedBy && s.consentApprovedOn);
  const languagePick = <Segmented size="small" value={lang} onChange={(v) => setLang(v as 'en' | 'es')} options={[{ value: 'en', label: 'English' }, { value: 'es', label: 'Spanish' }]} aria-label="Language" />;
  return (
    <>
      <Section title="Join link">
        <Row label={<span>Opens before start {proposed('opensMinutesBefore')}</span>} htmlFor="vs-open"><SaveOnBlurNumber id="vs-open" value={s.opensMinutesBefore} min={0} max={240} suffix="minutes" onSave={(v) => void save({ opensMinutesBefore: v ?? data.defaults.opensMinutesBefore })} /></Row>
        <Row label={<span>Expires after end {proposed('closesHoursAfter')}</span>} htmlFor="vs-close"><SaveOnBlurNumber id="vs-close" value={s.closesHoursAfter} min={0} max={168} suffix="hours" onSave={(v) => void save({ closesHoursAfter: v ?? data.defaults.closesHoursAfter })} /></Row>
        <Row label="Rejoin window" help="After this window, the person waits to be let in again." htmlFor="vs-rejoin"><SaveOnBlurNumber id="vs-rejoin" value={s.rejoinMinutes} min={1} max={120} suffix="minutes" onSave={(v) => void save({ rejoinMinutes: v ?? data.defaults.rejoinMinutes })} /></Row>
      </Section>
      <Section title="During the visit">
        <Row label="Late prompt after" help="Nothing is marked as a no-show automatically." htmlFor="vs-late"><SaveOnBlurNumber id="vs-late" value={s.lateAfterMinutes} min={1} max={120} suffix="minutes" onSave={(v) => void save({ lateAfterMinutes: v ?? data.defaults.lateAfterMinutes })} /></Row>
        <Row label="End warning" help="0 turns off the warning." htmlFor="vs-end"><SaveOnBlurNumber id="vs-end" value={s.endWarningMinutes} min={0} max={60} suffix="minutes" onSave={(v) => void save({ endWarningMinutes: v ?? data.defaults.endWarningMinutes })} /></Row>
        <SwitchRow label="Chat" help="Chat messages are not saved." checked={s.features.chat} onChange={(on) => void save({ features: { ...s.features, chat: on } })} />
        <SwitchRow label="Screen sharing" checked={s.features.screenShare} onChange={(on) => void save({ features: { ...s.features, screenShare: on } })} />
        <SwitchRow label="Guest links" checked={s.features.guests} onChange={(on) => void save({ features: { ...s.features, guests: on } })} />
        <SwitchRow label="Reactions" checked={s.features.reactions} onChange={(on) => void save({ features: { ...s.features, reactions: on } })} />
        <SwitchRow label="Breakout rooms" checked={s.features.breakouts !== false} onChange={(on) => void save({ features: { ...s.features, breakouts: on } })} />
        <SwitchRow label="Whiteboard" help="Drawings are not saved." checked={s.features.whiteboard !== false} onChange={(on) => void save({ features: { ...s.features, whiteboard: on } })} />
        <SwitchRow label="Recording" help="Audio only. Starts when everyone in the visit agrees." checked={s.features.recording === true} onChange={(on) => void save({ features: { ...s.features, recording: on } })} />
        <SwitchRow label="Captions" help="Requires speech to text." checked={s.features.captions === true} onChange={(on) => void save({ features: { ...s.features, captions: on } })} />
        <Row label="Speech to text" help="Self-hosted Whisper runs on the agency's own server. No outside service receives audio." htmlFor="vs-stt">
          <Select id="vs-stt" className="cals-select" value={s.speechToText ?? 'none'} onChange={(v) => void save({ speechToText: v })} options={[{ value: 'none', label: 'None' }, { value: 'self_hosted', label: 'Self-hosted Whisper' }, { value: 'simulator', label: 'Simulator (test agencies)' }]} />
        </Row>
        {s.speechToText === 'self_hosted' && <SpeechHealth />}
        {s.speechToText === 'self_hosted' && (
          <Row label="Spoken language" htmlFor="vs-lang">
            <Select id="vs-lang" className="cals-select" value={s.speechLanguage ?? 'auto'} onChange={(v) => void save({ speechLanguage: v })} options={[{ value: 'auto', label: 'Detect automatically' }, { value: 'en', label: 'English' }, { value: 'es', label: 'Spanish' }]} />
          </Row>
        )}
      </Section>
      <Section title="Member wording" extra={languagePick}>
        <Row label="Waiting room message" htmlFor="vs-wait" top stack><SaveOnBlurInput id="vs-wait" key={`w-${lang}`} area rows={2} maxLength={500} value={s.waitingMessage[lang]} onSave={(text) => void save({ waitingMessage: { ...s.waitingMessage, [lang]: text } })} /></Row>
        <Row label="Closing message" htmlFor="vs-closing" top stack><SaveOnBlurInput id="vs-closing" key={`c-${lang}`} area rows={2} maxLength={500} value={s.closingMessage[lang]} onSave={(text) => void save({ closingMessage: { ...s.closingMessage, [lang]: text } })} /></Row>
        <Row label="Waiting room quick replies" help="One per line." htmlFor="vs-quick" top stack><SaveOnBlurInput id="vs-quick" area rows={4} maxLength={2000} value={s.quickReplies.join('\n')} onSave={(text) => void save({ quickReplies: lines(text).slice(0, 20) })} /></Row>
      </Section>
      <Section title="Identity checks">
        <Row label="Identifiers" help="One per line." htmlFor="vs-ids" top stack><SaveOnBlurInput id="vs-ids" area rows={5} maxLength={2000} value={s.identifiers.join('\n')} onSave={(text) => { const next = lines(text).slice(0, 20); void save({ identifiers: next, identifiersRequired: Math.min(s.identifiersRequired, next.length) }); }} /></Row>
        <Row label="Required identifiers" help={data.notes.identifiersRequired} htmlFor="vs-idn"><Select id="vs-idn" className="cals-select" value={s.identifiersRequired} onChange={(v) => void save({ identifiersRequired: v })} options={[{ value: 0, label: 'Optional' }, ...s.identifiers.map((_, i) => ({ value: i + 1, label: String(i + 1) }))]} /></Row>
      </Section>
      <Section title="Telehealth consent" extra={languagePick}
        description="Members see this wording on the join page only after an approval is recorded here. Use only wording your lawyer approved.">
        {approved ? <Alert type="success" showIcon title={`Approved · ${s.consentApprovedBy} · ${dayjs(s.consentApprovedOn).format('MMM D, YYYY')}`} /> : <Alert type="info" showIcon title="Not in use · No approval recorded" />}
        <Row label="Consent wording" help="Changing the wording clears the approval." htmlFor="vs-consent" top stack><SaveOnBlurInput id="vs-consent" key={`k-${lang}`} area rows={8} maxLength={4000} value={s.consentText[lang]} onSave={(text) => void save({ consentText: { ...s.consentText, [lang]: text } })} /></Row>
        <Row label="Approved by" htmlFor="vs-by"><SaveOnBlurInput id="vs-by" maxLength={200} value={s.consentApprovedBy} onSave={(text) => void save({ consentApprovedBy: text.trim() || null })} /></Row>
        <Row label="Approved on" htmlFor="vs-on"><DatePicker id="vs-on" value={s.consentApprovedOn ? dayjs(s.consentApprovedOn) : null} format={dateFormats('MMM D, YYYY')} disabledDate={(d) => d.isAfter(agencyDay(), 'day')} onChange={(d) => void save({ consentApprovedOn: d ? d.format('YYYY-MM-DD') : null })} /></Row>
      </Section>
      <Section title="Video service">
        <Typography.Paragraph>{data.media.label} · Encrypted · Up to {data.media.maxParticipants} people</Typography.Paragraph>
        <Typography.Paragraph type="secondary">{data.media.relay ? 'Relay: on' : 'No relay is set up. Visits can’t connect on networks that block direct video.'}{data.media.carriesMedia && !data.media.agreementOnRecord ? ' No agreement for the relay is on record, so visits with real members are held.' : ''}</Typography.Paragraph>
      </Section>
    </>
  );
}

interface Health { configured: boolean; ok: boolean; error: string | null; detail: { live_model?: string; final_model?: string; device?: string; gpu?: { name: string; used_mb: number; total_mb: number } | null; waiting?: { live: number; final: number } } | null }

/** Whether the agency's own speech service answers, and what it runs on. */
function SpeechHealth() {
  const q = useQuery({ queryKey: ['visit-speech-health'], queryFn: () => api<Health>('/api/visits/speech-health'), refetchInterval: 30_000 });
  const h = q.data;
  if (!h) return null;
  const d = h.detail;
  return (
    <Row label="Service status">
      {!h.configured ? <Tag color="orange" variant="filled">Not set up on this server</Tag>
        : !h.ok ? <><Tag color="red" variant="filled">Not reachable</Tag><Typography.Text type="secondary">{h.error}</Typography.Text></>
          : <><Tag color="green" variant="filled">Connected</Tag><Typography.Text type="secondary">{[d?.gpu ? `${d.gpu.name} · ${d.gpu.used_mb} of ${d.gpu.total_mb} MB` : d?.device, `Captions: ${d?.live_model}`, `Transcripts: ${d?.final_model}`, d?.waiting && d.waiting.live + d.waiting.final > 0 ? `${d.waiting.live + d.waiting.final} waiting` : null].filter(Boolean).join(' · ')}</Typography.Text></>}
    </Row>
  );
}
