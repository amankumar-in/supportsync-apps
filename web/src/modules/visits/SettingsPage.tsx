// Admin, Video visits: what an agency decides about visits, what members read, how staff check who and where somebody is, and what may be recorded and
// drafted by AI. Each change is saved as it is made, as in Admin, Scheduling rules. Precedent: Doxy.me's clinic settings (waiting room, link, features) and
// Google Calendar's settings for the way it saves. Requirements: TELE-002, 017, 248 and, for recording and drafts, CaptureSettings.tsx.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, InputNumber, Select } from 'antd';
import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { PartTabs } from '../../platform/Views';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput, UserInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { WhileEditing } from '../../ui/reading';
import { Head, MoreActions, Nothing, Notice, Page, Section, Status } from '../../ui/Page';
import { act } from '../cards/data';
import '../calendar/_parts/settings.css';
import '../../styles/visits.css';
import { API_URL } from '../../config';
import { Loading, Row, SavedBadge, SavedProvider, SaveOnBlurInput, SaveOnBlurNumber, SwitchRow, useTrack } from '../calendar/settings/common';
import type { Features, TwoLang } from './api';
import { Ask, errorText, needed, neededText } from './Ask';
import { RecordingRules, Services, SummaryRules, type Rules } from './CaptureSettings';

interface Waiting { for: 'agency' | 'program' | 'staff'; id: string | null; en: string; es: string; mediaId: string | null; alt: string }
interface Interpreter { name: string; phone: string | null; email: string | null; instructions: string | null }
export interface Settings {
  opensMinutesBefore: number; closesHoursAfter: number; joinButtonMinutes: number; lateAfterMinutes: number; rejoinMinutes: number; endWarningMinutes: number;
  waitingMessage: TwoLang; closingMessage: TwoLang; identifiers: string[]; identifiersRequired: number; identifiersByProgram: Record<string, number>; quickReplies: string[]; waiting: Waiting[]; personalRooms: boolean; saveChat: boolean; showNext: boolean; phoneLine: string | null; backgrounds: Array<{ mediaId: string; name: string }>; group: { firstNames: boolean; hideList: boolean }; visitName: TwoLang; interpreter: Interpreter | null;
  features: Features; speechLanguage: 'auto' | 'en' | 'es'; speechToText: 'none' | 'simulator' | 'self_hosted'; consentText: TwoLang; consentApprovedBy: string | null; consentApprovedOn: string | null;
}
export interface Answer { settings: Settings; defaults: Settings; notes: Record<string, string>; canEdit: boolean; media: { provider: string; label: string; topology: string; maxParticipants: number; carriesMedia: boolean; addressDiscovery: boolean; relay: boolean; held: string | null } }
export interface PartProps { a: Answer; save: (patch: Partial<Settings>) => Promise<unknown> }

export function VisitSettingsPage() { return <SavedProvider><Settings /></SavedProvider>; }
function Settings() {
  const { can } = useMeta(); const track = useTrack(); const [params, setParams] = useSearchParams(); const tab = params.get('tab') ?? 'visits'; const edit = can('setup.customize'); const rulesToo = edit || can('compliance.manage') || can('privacy.grant_sensitive');
  const q = useQuery({ queryKey: ['visit-settings'], queryFn: () => api<Answer>('/api/visits/settings') }); const rules = useQuery({ queryKey: ['recording-rules'], enabled: rulesToo, queryFn: () => act<Rules>('get_recording_rules', {}) });
  const save = (patch: Partial<Settings>) => track(api('/api/visits/settings', { method: 'PATCH', json: patch })).then(() => Promise.all([q.refetch(), rules.refetch()])); const head = <Head title="Video visits" status={<SavedBadge />} />;
  if (!rulesToo) return <Page cards parts className="is-setup">{head}<Nothing title="Your role does not include these settings" /></Page>;
  const failed = q.error ?? rules.error; if (failed) return <Page cards parts className="is-setup">{head}<Nothing title="The settings could not be loaded" action={<Button onClick={() => { void q.refetch(); void rules.refetch(); }}>Try again</Button>}>{errorText(failed)}</Nothing></Page>;
  if (!q.data || !rules.data) return <Page cards parts className="is-setup">{head}<Loading /></Page>;
  const a = q.data; const p: PartProps = { a, save }; const r = { rules: rules.data, reload: () => void rules.refetch() };
  // Somebody who may only stop recording or decide about sensitive records sees that part.
  const tabs = [...(edit ? [{ key: 'visits', label: 'Visits', children: <Visits {...p} /> }, { key: 'members', label: 'Member experience', children: <ForMembers {...p} /> }, { key: 'checks', label: 'Identity and consent', children: <Checks {...p} /> }] : []), { key: 'recording', label: 'Recording', children: <RecordingRules {...r} {...p} /> }, { key: 'services', label: 'Services', children: <Services {...r} {...p} /> }];
  return <Page cards parts className="is-setup">{head}<PartTabs activeKey={tabs.some((t) => t.key === tab) ? tab : tabs[0]!.key} destroyOnHidden onChange={(k) => setParams(k === tabs[0]!.key ? {} : { tab: k }, { replace: true })} items={tabs} /></Page>;
}

function Visits({ a, save }: PartProps) {
  const s = a.settings; const d = a.defaults; const [service, setService] = useState(false); const [backdrop, setBackdrop] = useState(false); const f = (k: keyof Features) => ({ checked: s.features[k] === true, onChange: (on: boolean) => void save({ features: { ...s.features, [k]: on } }) });
  // A default that the agency has not looked at says so, once, at the setting itself.
  const note = (key: 'opensMinutesBefore' | 'closesHoursAfter') => (a.notes[key]?.includes('Not confirmed') && s[key] === d[key] ? 'Proposed by SupportSync. Not confirmed.' : undefined);
  return (
    <>
      <Section title="Joining">
        <Row label="Link opens before start" help={note('opensMinutesBefore')} htmlFor="vs-open"><SaveOnBlurNumber id="vs-open" value={s.opensMinutesBefore} min={0} max={240} suffix="minutes" onSave={(v) => void save({ opensMinutesBefore: v ?? d.opensMinutesBefore })} /></Row>
        <Row label="Join button appears before start" htmlFor="vs-join"><SaveOnBlurNumber id="vs-join" value={s.joinButtonMinutes} min={0} max={240} suffix="minutes" onSave={(v) => void save({ joinButtonMinutes: v ?? d.joinButtonMinutes })} /></Row>
        <Row label="Link expires after end" help={note('closesHoursAfter')} htmlFor="vs-close"><SaveOnBlurNumber id="vs-close" value={s.closesHoursAfter} min={0} max={168} suffix="hours" onSave={(v) => void save({ closesHoursAfter: v ?? d.closesHoursAfter })} /></Row>
        <Row label="Rejoin without waiting room after a lost connection" htmlFor="vs-rejoin"><SaveOnBlurNumber id="vs-rejoin" value={s.rejoinMinutes} min={1} max={120} suffix="minutes" onSave={(v) => void save({ rejoinMinutes: v ?? d.rejoinMinutes })} /></Row>
        <SwitchRow label="Personal video links" help="One permanent link for each staff member." checked={s.personalRooms} onChange={(on) => void save({ personalRooms: on })} />
      </Section>
      <Section title="Staff prompts">
        <Row label="Late arrival" help="Staff are prompted. No visit is marked as a no-show automatically." htmlFor="vs-late"><SaveOnBlurNumber id="vs-late" value={s.lateAfterMinutes} min={1} max={120} suffix="minutes" onSave={(v) => void save({ lateAfterMinutes: v ?? d.lateAfterMinutes })} /></Row>
        <Row label="End-of-visit reminder" help="Enter 0 to turn off." htmlFor="vs-end"><SaveOnBlurNumber id="vs-end" value={s.endWarningMinutes} min={0} max={60} suffix="minutes" onSave={(v) => void save({ endWarningMinutes: v ?? d.endWarningMinutes })} /></Row>
      </Section>
      <Section title="In-visit features">
        <SwitchRow label="Chat" {...f('chat')} /><SwitchRow label="File sharing" {...f('files')} /><SwitchRow label="Save chat to documents" help="Chat and shared files are filed with the member after the visit. When off, they are not kept." checked={s.saveChat} onChange={(on) => void save({ saveChat: on })} />
        <SwitchRow label="Screen sharing" {...f('screenShare')} /><SwitchRow label="Guest links" {...f('guests')} /><SwitchRow label="Snapshots" help="The member approves each snapshot." {...f('snapshots')} /><SwitchRow label="Whiteboard" {...f('whiteboard')} /><SwitchRow label="Breakout rooms" {...f('breakouts')} /><SwitchRow label="Reactions" {...f('reactions')} /><SwitchRow label="Captions" help="Requires a speech-to-text service." {...f('captions')} />
      </Section>
      <Section title="Virtual backgrounds" extra={s.backgrounds.length < 8 ? <Button type="text" onClick={() => setBackdrop(true)}>Add background</Button> : undefined}>
        {s.backgrounds.length ? <ul className="vv-heard">{s.backgrounds.map((b) => <li key={b.mediaId}><img className="vv-backdrop" src={`${API_URL}/api/visits/media/${b.mediaId}`} alt="" /><b>{b.name}</b><Button size="small" type="text" onClick={() => void save({ backgrounds: s.backgrounds.filter((x) => x.mediaId !== b.mediaId) })}>Remove</Button></li>)}</ul> : <p className="vv-quiet">No backgrounds. People can still blur theirs.</p>}
      </Section>
      {backdrop && (
        <Ask title="Add background" ok="Add background" onClose={() => setBackdrop(false)} onOk={async (x: { mediaId?: string | null; name?: string }) => { if (!x.mediaId) throw new Error('Upload a picture.'); await save({ backgrounds: [...s.backgrounds, { mediaId: x.mediaId, name: (x.name ?? '').trim() }] }); }}>
          <Form.Item name="name" label="Name" rules={neededText('Name')}><Input maxLength={60} /></Form.Item><Form.Item name="mediaId" label="Picture"><MediaInput /></Form.Item>
        </Ask>
      )}
      <Section title="Phone visits">
        <Row label="Agency phone line" help="The number members see when staff call from a phone visit. Calls also need a phone service connected to SupportSync." htmlFor="vs-line"><SaveOnBlurInput id="vs-line" key={s.phoneLine ?? ''} maxLength={40} value={s.phoneLine ?? ''} onSave={(t) => void save({ phoneLine: t.trim() || null })} /></Row>
      </Section>
      <Section title="Group visits">
        <SwitchRow label="Show members first names only" help="Staff always see full names." checked={s.group.firstNames} onChange={(on) => void save({ group: { ...s.group, firstNames: on } })} />
        <SwitchRow label="Hide the participant list from members" help="Members and their guests see only staff in the list, and no names of other members." checked={s.group.hideList} onChange={(on) => void save({ group: { ...s.group, hideList: on } })} />
      </Section>
      <Section title="Interpreter service" extra={<Button type="text" onClick={() => setService(true)}>{s.interpreter ? 'Change' : 'Add service'}</Button>}>{s.interpreter ? <p><b>{s.interpreter.name}</b> {[s.interpreter.phone, s.interpreter.email].filter(Boolean).join(', ')}{s.interpreter.instructions && <><br />{s.interpreter.instructions}</>}</p> : <p className="vv-quiet">No service. Staff can invite an interpreter with a guest link.</p>}</Section>
      {service && (
        <Ask title={s.interpreter ? 'Change interpreter service' : 'Add interpreter service'} ok="Save service" start={{ ...s.interpreter }} onClose={() => setService(false)} third={s.interpreter && <Button onClick={() => { setService(false); void save({ interpreter: null }); }}>Remove service</Button>}
          onOk={async (v: Partial<Interpreter>) => { await api('/api/visits/settings', { method: 'PATCH', json: { interpreter: { name: v.name, phone: v.phone?.trim() || null, email: v.email?.trim() || null, instructions: v.instructions?.trim() || null } } }); await save({}); }}>
          <Form.Item name="name" label="Name" rules={neededText('Name')}><Input maxLength={120} /></Form.Item><Form.Item name="email" label="Email" extra="Receives interpreter requests with the language and a one-time link. The member is not named."><Input maxLength={160} /></Form.Item>
          <Form.Item name="phone" label="Phone"><Input maxLength={40} /></Form.Item><Form.Item name="instructions" label="Instructions for staff"><Input.TextArea maxLength={500} autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
        </Ask>
      )}
    </>
  );
}

const LANGS = [{ value: 'en' as const, label: 'English' }, { value: 'es' as const, label: 'Spanish' }];
function ForMembers({ a, save }: PartProps) {
  const s = a.settings; const { meta } = useMeta(); const [lang, setLang] = useState<'en' | 'es'>('en'); const [edit, setEdit] = useState<number | 'new' | null>(null); const rules = useQuery({ queryKey: ['recording-rules'], queryFn: () => act<Rules>('get_recording_rules', {}) }).data; const programs = rules?.programs ?? [];
  const nameOf = (w: Waiting) => (w.for === 'agency' ? 'Everyone' : w.for === 'program' ? programs.find((p) => p.id === w.id)?.name ?? 'Program' : meta.people.find((p) => p.id === w.id)?.name ?? 'Former staff');
  return (
    <>
      <Section title="Messages" extra={<Choose view label="Language" options={LANGS} value={lang} onChange={setLang} />}>
        <Row label="Visit name" htmlFor="vs-name"><SaveOnBlurInput id="vs-name" key={`n-${lang}`} required maxLength={60} value={s.visitName[lang]} onSave={(t) => void save({ visitName: { ...s.visitName, [lang]: t } })} /></Row>
        <Row label="Waiting room message" htmlFor="vs-wait" top><SaveOnBlurInput id="vs-wait" key={`w-${lang}`} area maxLength={500} value={s.waitingMessage[lang]} onSave={(t) => void save({ waitingMessage: { ...s.waitingMessage, [lang]: t } })} /></Row>
        <Row label="After the visit" htmlFor="vs-closing" top><SaveOnBlurInput id="vs-closing" key={`c-${lang}`} area maxLength={500} value={s.closingMessage[lang]} onSave={(t) => void save({ closingMessage: { ...s.closingMessage, [lang]: t } })} /></Row>
      </Section>
      <Section title="After the visit"><SwitchRow label="Show next appointment" checked={s.showNext} onChange={(on) => void save({ showNext: on })} />{rules && <SummaryRules rules={rules} />}</Section>
      <Section title="Custom waiting rooms" extra={<Button type="text" icon={<Icon name="plus" />} onClick={() => setEdit('new')}>Add waiting room</Button>}>
        <DataTable<Waiting> opens={{ run: (w) => setEdit(s.waiting.indexOf(w)) }} rowKey={(w) => `${w.for}|${w.id ?? ''}`} dataSource={s.waiting} pagination={false} cards={['Message', 'Media']} locale={{ emptyText: 'No custom waiting rooms' }} columns={[
          { title: 'For', render: (_, w) => <strong>{nameOf(w)}</strong> }, { title: 'Message', render: (_, w) => w.en || 'Default message' }, { title: 'Media', render: (_, w) => (w.mediaId ? w.alt || 'Image or video' : '') },
        ]} />
      </Section>
      <Section title="Waiting room quick replies"><Row label="Replies" help={<WhileEditing>One per line.</WhileEditing>} htmlFor="vs-quick" top><SaveOnBlurInput id="vs-quick" area rows={4} maxLength={2000} value={s.quickReplies.join('\n')} onSave={(t) => void save({ quickReplies: lines(t) })} /></Row></Section>
      {edit !== null && <WaitingFor all={s.waiting} at={edit === 'new' ? null : edit} programs={programs} onClose={() => setEdit(null)} onSave={(waiting) => api('/api/visits/settings', { method: 'PATCH', json: { waiting } }).then(() => save({}))} />}
    </>
  );
}
const lines = (text: string) => text.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 20);
function WaitingFor({ all, at, programs, onClose, onSave }: { all: Waiting[]; at: number | null; programs: Array<{ id: string; name: string }>; onClose: () => void; onSave: (w: Waiting[]) => Promise<unknown> }) {
  const w = at === null ? null : all[at]!; const [form] = Form.useForm(); const who = (Form.useWatch('for', form) as Waiting['for'] | undefined) ?? w?.for; const media = Form.useWatch<string | null | undefined>('mediaId', form);
  const taken = (v: Waiting) => all.some((x, i) => i !== at && x.for === v.for && (x.id ?? null) === (v.id ?? null));
  return (
    <Ask wide form={form} title={w ? 'Change waiting room' : 'Add waiting room'} ok="Save waiting room" start={w ? { ...w } : undefined} onClose={onClose} third={w && <Button onClick={() => void onSave(all.filter((_, i) => i !== at)).then(onClose)}>Remove</Button>}
      onOk={async (v: Partial<Waiting>) => { const next: Waiting = { for: v.for!, id: v.for === 'agency' ? null : v.id ?? null, en: v.en?.trim() ?? '', es: v.es?.trim() ?? '', mediaId: v.mediaId ?? null, alt: v.alt?.trim() ?? '' }; if (taken(next)) throw new Error('A waiting room already exists for this. Edit that one instead.'); await onSave(at === null ? [...all, next] : all.map((x, i) => (i === at ? next : x))); }}>
      <Form.Item name="for" label="For" rules={needed('For')}><Choose label="For" options={[{ value: 'agency', label: 'Everyone' }, { value: 'program', label: 'One program' }, { value: 'staff', label: 'One staff member' }]} onChange={() => form.setFieldValue('id', undefined)} /></Form.Item>
      {who === 'program' && <Form.Item name="id" label="Program" rules={needed('Program')}><Choose label="Program" options={programs.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>}{who === 'staff' && <Form.Item name="id" label="Staff member" rules={needed('Staff member')}><UserInput /></Form.Item>}
      <Form.Item name="en" label="Message in English"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item><Form.Item name="es" label="Message in Spanish"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
      <Form.Item name="mediaId" label="Image or video"><MediaInput /></Form.Item>{media && <Form.Item name="alt" label="Alt text" extra="Describes the image or video for screen readers." rules={neededText('Alt text')}><Input maxLength={200} /></Form.Item>}
    </Ask>
  );
}
/** A picture up to 3 MB or an MP4 video up to 25 MB. */
function MediaInput({ value, onChange }: { value?: string | null; onChange?: (v: string | null) => void }) {
  const file = useRef<HTMLInputElement>(null); const [busy, setBusy] = useState(false); const [video, setVideo] = useState(false); const { message } = App.useApp();
  const pick = async (f: File | undefined) => { if (!f) return; setBusy(true); try { const m = await api<{ id: string; kind: 'image' | 'video' }>(`/api/visits/settings/media?name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f, headers: { 'Content-Type': 'application/octet-stream' } }); setVideo(m.kind === 'video'); onChange?.(m.id); } catch (e) { void message.error(errorText(e, 'The file could not be uploaded.')); } finally { setBusy(false); } };
  return <div className="vv-media">{value && (video ? <video src={`${API_URL}/api/visits/media/${value}`} controls muted /> : <img src={`${API_URL}/api/visits/media/${value}`} alt="" onError={() => setVideo(true)} />)}<div className="vv-row"><Button icon={<Icon name="upload" />} loading={busy} onClick={() => file.current?.click()}>{value ? 'Upload another' : 'Upload'}</Button>{value && <Button type="text" onClick={() => onChange?.(null)}>Remove</Button>}</div><input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif,video/mp4" aria-label="Image or video" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} /></div>;
}

function Checks({ a, save }: PartProps) {
  const s = a.settings; const [lang, setLang] = useState<'en' | 'es'>('en'); const [add, setAdd] = useState(false); const amount = [{ value: 0, label: 'None' }, ...s.identifiers.map((_, i) => ({ value: i + 1, label: String(i + 1) }))]; const by = Object.entries(s.identifiersByProgram); const approved = Boolean(s.consentText.en.trim() && s.consentApprovedBy && s.consentApprovedOn);
  const programs = useQuery({ queryKey: ['recording-rules'], queryFn: () => act<Rules>('get_recording_rules', {}) }).data?.programs ?? [];
  return (
    <>
      <Section title="Identity verification">
        <Row label="Identifiers" help={<WhileEditing>One per line.</WhileEditing>} htmlFor="vs-ids" top><SaveOnBlurInput id="vs-ids" area rows={5} maxLength={2000} value={s.identifiers.join('\n')} onSave={(t) => { const next = lines(t); void save({ identifiers: next, identifiersRequired: Math.min(s.identifiersRequired, next.length) }); }} /></Row>
        <Row label="Required identifiers" htmlFor="vs-idn" shown={s.identifiersRequired || 'None'}><Select id="vs-idn" value={s.identifiersRequired} onChange={(v) => void save({ identifiersRequired: v })} options={amount} /></Row>
      </Section>
      <Section title="Program requirements" extra={<Button type="text" icon={<Icon name="plus" />} onClick={() => setAdd(true)}>Add program</Button>}>
        <DataTable<[string, number]> opens={null} rowKey={([id]) => id} dataSource={by} pagination={false} cards={['Required identifiers']} locale={{ emptyText: 'No program requirements' }} columns={[
          { title: 'Program', render: (_, [id]) => <strong>{programs.find((p) => p.id === id)?.name ?? 'Program'}</strong> }, { title: 'Required identifiers', render: (_, [, n]) => (n ? String(n) : 'None') },
          { title: '', align: 'right', render: (_, [id]) => <MoreActions items={[{ key: 'remove', label: 'Remove', icon: <Icon name="trash" />, onClick: () => void save({ identifiersByProgram: Object.fromEntries(by.filter(([x]) => x !== id)) }) }]} /> },
        ]} />
      </Section>
      <Section title="Consent" extra={<Choose view label="Language" options={LANGS} value={lang} onChange={setLang} />}>
        <Notice of={[!approved && { tone: 'info', title: 'Online consent is off', why: 'To let members consent when they join, enter the consent text and its approval. Until then, staff record consent.' }]} />
        <Row label="Consent text" help="Changes clear the approval." htmlFor="vs-consent" top stack={Boolean(s.consentText[lang])}><SaveOnBlurInput id="vs-consent" key={`k-${lang}`} area rows={6} maxLength={4000} value={s.consentText[lang]} onSave={(t) => void save({ consentText: { ...s.consentText, [lang]: t } })} /></Row>
        <Row label="Approved by" htmlFor="vs-by"><SaveOnBlurInput id="vs-by" maxLength={200} value={s.consentApprovedBy} onSave={(t) => void save({ consentApprovedBy: t.trim() || null })} /></Row>
        <Row label="Approved on" htmlFor="vs-on" shown={s.consentApprovedOn ? formatDate(s.consentApprovedOn) : 'Not set'}><DateInput id="vs-on" value={s.consentApprovedOn ?? undefined} onChange={(d) => void save({ consentApprovedOn: (d as string | null) ?? null })} /></Row>
        {approved && <p><Status tone="good">Active</Status> since {formatDate(s.consentApprovedOn)}</p>}
      </Section>
      {add && <Ask title="Add program" ok="Add program" onClose={() => setAdd(false)} onOk={async (v: { program?: string; n?: number }) => { await save({ identifiersByProgram: { ...s.identifiersByProgram, [v.program!]: v.n! } }); }}><Form.Item name="program" label="Program" rules={needed('Program')}><LookupInput object="program" /></Form.Item><Form.Item name="n" label="Required identifiers" rules={needed('Number')}><InputNumber min={0} max={s.identifiers.length} precision={0} /></Form.Item></Ask>}
    </>
  );
}
