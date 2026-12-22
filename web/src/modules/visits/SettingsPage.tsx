// Admin › Video visits: what an agency can change about video visits without a code change. Laid out and saved the
// same way as Admin › Scheduling rules: each change saves as it is made.
import { agencyDay } from '../../lib/format';
import { useQuery } from '@tanstack/react-query';
import { Alert, DatePicker, Segmented, Select, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import '../calendar/_parts/settings.css';
import { Failed, Loading, Row, SavedBadge, SavedProvider, SaveOnBlurInput, SaveOnBlurNumber, Section, SwitchRow, useTrack } from '../calendar/settings/common';
import { CalPage } from '../calendar/shared';
import type { TwoLang } from './api';

interface Settings {
  opensMinutesBefore: number; closesHoursAfter: number; joinButtonMinutes: number; lateAfterMinutes: number; rejoinMinutes: number; endWarningMinutes: number;
  waitingMessage: TwoLang; closingMessage: TwoLang; identifiers: string[]; identifiersRequired: number; quickReplies: string[];
  features: { chat: boolean; screenShare: boolean; guests: boolean; reactions: boolean; whiteboard?: boolean; breakouts?: boolean; recording?: boolean; captions?: boolean }; speechToText?: 'none' | 'simulator'; consentText: TwoLang; consentApprovedBy: string | null; consentApprovedOn: string | null;
}
interface Answer { settings: Settings; defaults: Settings; notes: Record<string, string>; canEdit: boolean; media: { label: string; maxParticipants: number; carriesMedia: boolean; addressDiscovery: boolean; relay: boolean; agreementOnRecord: boolean } }

export function VisitSettingsPage() {
  const { can } = useMeta();
  return (
    <CalPage title="Video visits" subtitle={<SavedBadge />} wide>
      <SavedProvider>{can('setup.customize') ? <Rules /> : <Alert type="warning" showIcon title="Only administrators can change the agency's video visit settings." />}</SavedProvider>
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
  const proposed = (key: string) => (data.notes[key]?.includes('Not confirmed') && s[key as keyof Settings] === data.defaults[key as keyof Settings] ? <Tag color="gold">Proposed default, not confirmed</Tag> : null);
  const lines = (text: string) => text.split('\n').map((x) => x.trim()).filter(Boolean);
  const approved = Boolean(s.consentText.en.trim() && s.consentApprovedBy && s.consentApprovedOn);
  const languagePick = <Segmented size="small" value={lang} onChange={(v) => setLang(v as 'en' | 'es')} options={[{ value: 'en', label: 'English' }, { value: 'es', label: 'Spanish' }]} aria-label="Language of the wording" />;
  return (
    <>
      <Section title="The join link" description="The link holds a random value only. It works in a window around the appointment and shows “This link has expired. Contact your care team.” outside it.">
        <Row label={<span>Opens before the start {proposed('opensMinutesBefore')}</span>} htmlFor="vs-open"><SaveOnBlurNumber id="vs-open" value={s.opensMinutesBefore} min={0} max={240} suffix="minutes" onSave={(v) => void save({ opensMinutesBefore: v ?? data.defaults.opensMinutesBefore })} /></Row>
        <Row label={<span>Stops working after the end {proposed('closesHoursAfter')}</span>} htmlFor="vs-close"><SaveOnBlurNumber id="vs-close" value={s.closesHoursAfter} min={0} max={168} suffix="hours" onSave={(v) => void save({ closesHoursAfter: v ?? data.defaults.closesHoursAfter })} /></Row>
        <Row label="A dropped participant returns without the waiting room for" help="After this the person waits to be let in again." htmlFor="vs-rejoin"><SaveOnBlurNumber id="vs-rejoin" value={s.rejoinMinutes} min={1} max={120} suffix="minutes" onSave={(v) => void save({ rejoinMinutes: v ?? data.defaults.rejoinMinutes })} /></Row>
      </Section>
      <Section title="During the visit">
        <Row label="Prompt staff when the member has not arrived after" help="Staff choose what to do: call, send the link again or choose an outcome. Nothing is marked as a no-show by itself." htmlFor="vs-late"><SaveOnBlurNumber id="vs-late" value={s.lateAfterMinutes} min={1} max={120} suffix="minutes" onSave={(v) => void save({ lateAfterMinutes: v ?? data.defaults.lateAfterMinutes })} /></Row>
        <Row label="Warn the host before the scheduled end" help="0 turns the warning off." htmlFor="vs-end"><SaveOnBlurNumber id="vs-end" value={s.endWarningMinutes} min={0} max={60} suffix="minutes" onSave={(v) => void save({ endWarningMinutes: v ?? data.defaults.endWarningMinutes })} /></Row>
        <SwitchRow label="Chat" help="Messages are seen by everyone in the visit and are not saved." checked={s.features.chat} onChange={(on) => void save({ features: { ...s.features, chat: on } })} />
        <SwitchRow label="Screen sharing" help="Staff are reminded to share one window, so other members' records are not shown." checked={s.features.screenShare} onChange={(on) => void save({ features: { ...s.features, screenShare: on } })} />
        <SwitchRow label="Guest links" help="A single-use link for an interpreter, family member or supervisor. A guest sees no chart content." checked={s.features.guests} onChange={(on) => void save({ features: { ...s.features, guests: on } })} />
        <SwitchRow label="Reactions" checked={s.features.reactions} onChange={(on) => void save({ features: { ...s.features, reactions: on } })} />
        <SwitchRow label="Breakout rooms" help="The host can split the people in a visit into smaller rooms, for example to speak with a parent and a teenager separately." checked={s.features.breakouts !== false} onChange={(on) => void save({ features: { ...s.features, breakouts: on } })} />
        <SwitchRow label="Whiteboard" help="The host can open a shared drawing board. What is drawn is not kept with the visit." checked={s.features.whiteboard !== false} onChange={(on) => void save({ features: { ...s.features, whiteboard: on } })} />
        <SwitchRow label="Recording" help="Sound only, for the visit note. Recording starts when every person in the visit agrees." checked={s.features.recording === true} onChange={(on) => void save({ features: { ...s.features, recording: on } })} />
        <SwitchRow label="Captions" help="Needs a speech-to-text service." checked={s.features.captions === true} onChange={(on) => void save({ features: { ...s.features, captions: on } })} />
        <SwitchRow label="Speech-to-text simulator" help="Test text only. No service is connected. Works only for an agency with no real members." checked={s.speechToText === 'simulator'} onChange={(on) => void save({ speechToText: on ? 'simulator' : 'none' })} />
      </Section>
      <Section title="Words members see" extra={languagePick}>
        <Row label="Waiting room message" help="Shown under the name of the staff member who will let them in." htmlFor="vs-wait" top stack><SaveOnBlurInput id="vs-wait" key={`w-${lang}`} area rows={2} maxLength={500} value={s.waitingMessage[lang]} onSave={(text) => void save({ waitingMessage: { ...s.waitingMessage, [lang]: text } })} /></Row>
        <Row label="Closing message" help="Shown to the member when the visit ends." htmlFor="vs-closing" top stack><SaveOnBlurInput id="vs-closing" key={`c-${lang}`} area rows={2} maxLength={500} value={s.closingMessage[lang]} onSave={(text) => void save({ closingMessage: { ...s.closingMessage, [lang]: text } })} /></Row>
        <Row label="Quick replies to the waiting room" help="One per line. Staff can also write their own message." htmlFor="vs-quick" top stack><SaveOnBlurInput id="vs-quick" area rows={4} maxLength={2000} value={s.quickReplies.join('\n')} onSave={(text) => void save({ quickReplies: lines(text).slice(0, 20) })} /></Row>
      </Section>
      <Section title="Confirming who the member is" description="Staff tick what they checked at the start of a visit. It is stored on the visit and in its log.">
        <Row label="Ways of confirming, to choose from" help="One per line." htmlFor="vs-ids" top stack><SaveOnBlurInput id="vs-ids" area rows={5} maxLength={2000} value={s.identifiers.join('\n')} onSave={(text) => { const next = lines(text).slice(0, 20); void save({ identifiers: next, identifiersRequired: Math.min(s.identifiersRequired, next.length) }); }} /></Row>
        <Row label="How many must be ticked" help={data.notes.identifiersRequired} htmlFor="vs-idn"><Select id="vs-idn" className="cals-select" value={s.identifiersRequired} onChange={(v) => void save({ identifiersRequired: v })} options={[{ value: 0, label: 'Optional' }, ...s.identifiers.map((_, i) => ({ value: i + 1, label: String(i + 1) }))]} /></Row>
      </Section>
      <Section title="Telehealth consent on the join page" extra={languagePick}
        description="A member with no telehealth consent on file is shown this wording before the waiting room and must accept it or ask to speak to staff first. Use only wording your lawyer approved. Until an approval is recorded here, members are not asked on the join page; staff take consent in the visit and record it on the chart.">
        {approved ? <Alert type="success" showIcon title={`Approved by ${s.consentApprovedBy} on ${dayjs(s.consentApprovedOn).format('MMM D, YYYY')}. Members with no consent on file are shown this wording.`} /> : <Alert type="info" showIcon title="Not in use" description="No approved wording is recorded, so the join page does not ask for consent." />}
        <Row label="Consent wording" help="Changing the wording clears the approval: record the approval of the new wording below." htmlFor="vs-consent" top stack><SaveOnBlurInput id="vs-consent" key={`k-${lang}`} area rows={8} maxLength={4000} value={s.consentText[lang]} onSave={(text) => void save({ consentText: { ...s.consentText, [lang]: text } })} /></Row>
        <Row label="Approved by" help="The lawyer or officer who approved this exact wording." htmlFor="vs-by"><SaveOnBlurInput id="vs-by" maxLength={200} value={s.consentApprovedBy} onSave={(text) => void save({ consentApprovedBy: text.trim() || null })} /></Row>
        <Row label="Approved on" htmlFor="vs-on"><DatePicker id="vs-on" value={s.consentApprovedOn ? dayjs(s.consentApprovedOn) : null} format="MMM D, YYYY" disabledDate={(d) => d.isAfter(agencyDay(), 'day')} onChange={(d) => void save({ consentApprovedOn: d ? d.format('YYYY-MM-DD') : null })} /></Row>
      </Section>
      <Section title="How sound and picture travel" description="Set by SupportSync for the whole service, shown here so the agency can see it.">
        <Typography.Paragraph>{data.media.label}: encrypted, up to {data.media.maxParticipants} people in one visit. {data.media.carriesMedia ? 'A relay carries the encrypted sound and picture when two devices cannot reach each other directly.' : 'No server carries the sound or picture.'}</Typography.Paragraph>
        <Typography.Paragraph type="secondary">{data.media.relay ? 'A relay is set up for networks that block direct video.' : 'No relay is set up. On networks that block direct video the visit cannot connect, and the screen points staff to the callback number confirmed at the start.'}{data.media.carriesMedia ? (data.media.agreementOnRecord ? ' The agreement for that service is on record.' : ' No agreement for that service is on record, so visits with real members are held.') : ''}</Typography.Paragraph>
      </Section>
    </>
  );
}
