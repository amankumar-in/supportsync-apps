// What may be recorded, turned into text and drafted by AI: the three switches with what each still needs, where they stay off, how long things are kept, the stop
// for the whole agency, sensitive records, how drafts are made, and the outside services that see the data. The server refuses a switch whose needs are not met.
// Precedent: Abridge and Nuance DAX administration (who, where, how long) and Google Vault for retention rules. Requirements: TELE-060, 070, 071, 080, 083, 088, 093,
// 100, 101, 132, 133, 141, 249.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Checkbox, Form, Input, InputNumber, Select } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { UserInput } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Facts, MoreActions, Notice, Section, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { Row, SaveOnBlurNumber, SwitchRow, useTrack } from '../calendar/settings/common';
import type { Stop } from './api';
import { Ask, needed, neededText } from './Ask';
import { LENGTHS, PERSONS, STYLES } from './NoteDraft';
import type { PartProps } from './SettingsPage';

type What = 'recording' | 'transcription' | 'notes'; type Named = { id: string; name: string };
interface Except { programs: string[]; roles: string[]; noteTypes: string[] }
interface Keep { what: 'audio' | 'transcript'; from: 'signed' | 'made'; days: number; program: string | null; noteType: string | null }
interface Allowed { recording: boolean; ai: boolean; by: string; at: string; lawyer: string | null }
interface Scribe { auto: boolean; templates: string[] | null; leaveOut: Record<string, string[]>; length: 'brief' | 'detailed'; style: 'bullets' | 'narrative'; person: 'first' | 'third'; reasons: string[]; fields: string[]; diagnoses: boolean; memberSummary: boolean; spanishReviewers: string[] }
interface Pile { label: string; count: number; bytes: number }
export interface Rules {
  recording: boolean; capture: { transcription: boolean; notes: boolean; except: Record<What, Except>; onWithdraw: 'ask' | 'keep' | 'delete'; keep: Keep[]; draftDays: number; vocabulary: string[]; tags: Record<string, Allowed | undefined>; stopped: { by: string; at: string; reason: string } | null };
  scribe: Scribe; spoken_fields: Array<{ key: string; label: string }>; missing: Record<What, Stop[]>; tags: Array<{ key: string; label: string }>; storage: { count: number; bytes: number; transcripts: number; by_program: Pile[]; by_age: Pile[]; due: { audio: number; transcripts: number }; held: number };
  can: { edit: boolean; stop: boolean; tags: boolean }; services: Array<{ id: string; service: string; name: string; purpose: string; countries: string | string[]; agreement: string | null; approved: boolean }>; fictional: boolean; programs: Named[]; roles: Named[]; note_types: Named[]; templates: Array<Named & { sections: Array<{ key: string; label: string }> }>;
}
interface Props { rules: Rules; reload: () => void }
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`; const size = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : b >= 1024 ** 2 ? `${Math.round(b / 1024 ** 2)} MB` : `${Math.ceil(b / 1024)} KB`);
const useSave = () => { const track = useTrack(); const client = useQueryClient(); return (name: string, input: Record<string, unknown>) => track(act<Rules>(name, input)).then((r) => { if (r) client.setQueryData(['recording-rules'], r); else void client.invalidateQueries({ queryKey: ['recording-rules'] }); void client.invalidateQueries({ queryKey: ['visit-settings'] }); }); };
/** For a dialog: a refusal stays in it. */
const useSend = () => { const client = useQueryClient(); return async (name: string, input: Record<string, unknown>) => { client.setQueryData(['recording-rules'], await act<Rules>(name, input)); void client.invalidateQueries({ queryKey: ['visit-settings'] }); }; };

type Dialog = { kind: 'stop' | 'again' } | { kind: 'except'; what: What } | { kind: 'keep'; at: number | null } | { kind: 'tag'; key: string };
const SWITCHES: Array<{ what: What; label: string; help: string }> = [
  { what: 'recording', label: 'Session recording', help: 'Audio only. Everyone in the session must consent first.' }, { what: 'transcription', label: 'Transcription', help: 'Requires session recording.' }, { what: 'notes', label: 'AI note drafts', help: 'Requires transcription. Staff review every draft.' },
];
export function RecordingRules({ rules: r }: Props & PartProps) {
  const save = useSave(); const send = useSend(); const [ask, setAsk] = useState<Dialog | null>(null); const c = r.capture; const on: Record<What, boolean> = { recording: r.recording, transcription: c.transcription, notes: c.notes }; const name = (list: Named[], id: string) => list.find((x) => x.id === id)?.name ?? 'Removed';
  const off = (what: What) => { const e = c.except[what]; return [...e.programs.map((x) => name(r.programs, x)), ...e.roles.map((x) => name(r.roles, x)), ...e.noteTypes.map((x) => name(r.note_types, x))]; };
  return (
    <>
      <Notice of={[c.stopped && { tone: 'bad', title: 'Recording and AI drafts are stopped for the whole agency', why: `${c.stopped.by}, ${formatDateTime(c.stopped.at)}: ${c.stopped.reason}`, action: r.can.stop && <Button onClick={() => setAsk({ kind: 'again' })}>Allow recording</Button> }]} />
      <Section title="Features" extra={r.can.stop && !c.stopped && <Button type="text" danger onClick={() => setAsk({ kind: 'stop' })}>Stop all recording</Button>}>
        {SWITCHES.map(({ what, label, help }) => {
          const missing = r.missing[what]; const except = off(what);
          return (
            <div key={what} className="vv-switch">
              <SwitchRow label={label} help={help} checked={on[what]} disabled={!r.can.edit || (!on[what] && missing.length > 0)} onChange={(x) => void save('save_recording_rules', { [what]: x })} />
              {missing.length > 0 && <ul className="vv-needs" aria-label={`${label}: still needed`}>{missing.map((m) => <li key={m.key}><Icon name="warning" />{m.text}{m.to && <> <Link to={m.to}>Consent forms</Link></>}</li>)}</ul>}
              {on[what] && <p className="vv-except">{except.length ? `Off for ${except.join(', ')}.` : 'On for all programs, roles, and note types.'} {r.can.edit && <Button type="link" size="small" onClick={() => setAsk({ kind: 'except', what })}>Change</Button>}</p>}
            </div>
          );
        })}
      </Section>
      {r.can.edit && (
        <>
          <Section title="Withdrawn consent"><Row label="Existing recordings"><Choose label="Existing recordings" options={[{ value: 'ask', label: 'Ask the member' }, { value: 'keep', label: 'Keep' }, { value: 'delete', label: 'Delete' }]} value={c.onWithdraw} onChange={(v) => void save('save_recording_rules', { onWithdraw: v })} /></Row></Section>
          <Section title="Retention" extra={<Button type="text" icon={<Icon name="plus" />} onClick={() => setAsk({ kind: 'keep', at: null })}>Add rule</Button>}>
            <DataTable<Keep> opens={{ run: (k) => setAsk({ kind: 'keep', at: c.keep.indexOf(k) }) }} rowKey={(k) => JSON.stringify(k)} dataSource={c.keep} pagination={false} cards={['Retention period', 'Program', 'Note type']} locale={{ emptyText: 'No retention rules. Recordings and transcripts are kept until someone deletes them.' }} columns={[
              { title: 'Item', render: (_, k) => <strong>{k.what === 'audio' ? 'Audio' : 'Transcript'}</strong> }, { title: 'Retention period', render: (_, k) => `${days(k.days)} after the ${k.from === 'signed' ? 'note is signed' : 'session'}` }, { title: 'Program', render: (_, k) => (k.program ? name(r.programs, k.program) : 'All') }, { title: 'Note type', render: (_, k) => (k.noteType ? name(r.note_types, k.noteType) : 'All') },
              { title: '', align: 'right', render: (_, k) => <MoreActions items={[{ key: 'remove', label: 'Remove rule', icon: <Icon name="trash" />, onClick: () => void save('save_recording_rules', { keep: c.keep.filter((x) => x !== k) }) }]} /> },
            ]} />
            <Row label="Unused AI drafts" help="Deleted after this period. The author is notified first." htmlFor="vr-draft"><SaveOnBlurNumber id="vr-draft" value={c.draftDays} min={1} max={365} suffix="days" onSave={(v) => v && void save('save_recording_rules', { draftDays: v })} /></Row>
          </Section>
          <Section title="Custom vocabulary"><Row label="Program, agency, medication, and staff names" help="Don’t enter member names." htmlFor="vr-words" stack><Select id="vr-words" mode="tags" className="ss-full" open={false} suffix={null} placeholder="Enter a word" tokenSeparators={[',', '\n']} value={c.vocabulary} onChange={(v: string[]) => void save('save_recording_rules', { vocabulary: v })} /></Row></Section>
        </>
      )}
      <Section title="Sensitive records">
        <DataTable<{ key: string; label: string }> opens={r.can.tags ? { run: (t) => setAsk({ kind: 'tag', key: t.key }) } : null} rowKey="key" dataSource={r.tags} pagination={false} cards={['Recording', 'Transcription and AI', 'Approved by']} columns={[
          { title: 'Category', render: (_, t) => <strong>{t.label}</strong> }, { title: 'Recording', render: (_, t) => (c.tags[t.key]?.recording ? <Status tone="warn">Allowed</Status> : 'Off') }, { title: 'Transcription and AI', render: (_, t) => (c.tags[t.key]?.ai ? <Status tone="warn">Allowed</Status> : 'Off') }, { title: 'Approved by', render: (_, t) => (c.tags[t.key] ? `${c.tags[t.key]!.by}, ${formatDate(c.tags[t.key]!.at)}` : '') },
        ]} />
      </Section>
      {ask?.kind === 'stop' && <Ask title="Stop all recording" ok="Stop recording" danger onClose={() => setAsk(null)} onOk={(v) => send('stop_all_recording', v)}><p>Recording, transcription, and AI drafts stop now for the whole agency, including sessions in progress.</p><Reason /></Ask>}
      {ask?.kind === 'again' && <Ask title="Allow recording again" ok="Allow recording" onClose={() => setAsk(null)} onOk={(v) => send('allow_recording_again', v)}><p>The settings on this page apply again.</p><Reason /></Ask>}
      {ask?.kind === 'except' && <ExceptDialog rules={r} what={ask.what} onClose={() => setAsk(null)} send={send} />}{ask?.kind === 'keep' && <KeepDialog rules={r} at={ask.at} onClose={() => setAsk(null)} send={send} />}{ask?.kind === 'tag' && <TagDialog rules={r} tag={r.tags.find((t) => t.key === ask.key)!} onClose={() => setAsk(null)} send={send} />}
    </>
  );
}
// The owner took this section and the page of note drafts (DraftRules) off the screen on 2026-12-23. Their code, routes and data stay, and so do the values in force.
export function StorageFacts({ rules: r }: Props) {
  const s = r.storage;
  return (
      <Section title="Storage">
        <Facts items={[['Recordings', s.count ? `${s.count}, ${size(s.bytes)}` : 'None'], ['Transcripts', s.transcripts ? String(s.transcripts) : 'None'], ['Due for deletion in 30 days', s.due.audio || s.due.transcripts ? [s.due.audio && `${s.due.audio} recordings`, s.due.transcripts && `${s.due.transcripts} transcripts`].filter(Boolean).join(', ') : 'None'], s.held > 0 && ['On legal hold', String(s.held)]]} />
        {s.count > 0 && <div className="vv-piles">{([['Program', s.by_program], ['Age', s.by_age]] as Array<[string, Pile[]]>).map(([title, piles]) => <DataTable<Pile> key={title} opens={null} rowKey="label" size="small" dataSource={piles} pagination={false} cards={['Recordings', 'Size']} columns={[{ title, render: (_, p) => <strong>{p.label}</strong> }, { title: 'Recordings', align: 'right', dataIndex: 'count' }, { title: 'Size', align: 'right', render: (_, p) => size(p.bytes) }]} />)}</div>}
      </Section>
  );
}
type Send = (name: string, input: Record<string, unknown>) => Promise<void>;
const Reason = () => <Form.Item name="reason" label="Reason" rules={neededText('Reason')}><Input.TextArea maxLength={300} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>;
const many = (list: Named[]) => ({ mode: 'multiple' as const, className: 'ss-full', placeholder: 'None', options: list.map((x) => ({ value: x.id, label: x.name })), showSearch: searchBox(list.length) });
function ExceptDialog({ rules: r, what, onClose, send }: { rules: Rules; what: What; onClose: () => void; send: Send }) {
  return <Ask title={`Exceptions: ${SWITCHES.find((s) => s.what === what)!.label.toLowerCase()}`} ok="Save" start={{ ...r.capture.except[what] }} onClose={onClose} onOk={(v) => send('save_recording_rules', { except: { [what]: v } })}><Form.Item name="programs" label="Programs"><Select {...many(r.programs)} /></Form.Item><Form.Item name="roles" label="Roles"><Select {...many(r.roles)} /></Form.Item><Form.Item name="noteTypes" label="Note types"><Select {...many(r.note_types)} /></Form.Item></Ask>;
}
function KeepDialog({ rules: r, at, onClose, send }: { rules: Rules; at: number | null; onClose: () => void; send: Send }) {
  const all = r.capture.keep; const k = at === null ? null : all[at]!;
  return (
    <Ask title={k ? 'Change rule' : 'Add rule'} ok="Save rule" start={k ? { ...k, program: k.program ?? undefined, noteType: k.noteType ?? undefined } : undefined} onClose={onClose} onOk={(v: Partial<Keep>) => { const next = { what: v.what, from: v.from, days: v.days, program: v.program ?? null, noteType: v.noteType ?? null }; return send('save_recording_rules', { keep: at === null ? [...all, next] : all.map((x, i) => (i === at ? next : x)) }); }}>
      <Form.Item name="what" label="Item" rules={needed('Item')}><Choose label="Item" options={[{ value: 'audio', label: 'Audio' }, { value: 'transcript', label: 'Transcript' }]} /></Form.Item><Form.Item name="days" label="Retention period (days)" rules={needed('Retention period')}><InputNumber min={0} max={3650} precision={0} /></Form.Item>
      <Form.Item name="from" label="Starts from" rules={needed('Start')}><Choose label="Starts from" options={[{ value: 'signed', label: 'Note signed' }, { value: 'made', label: 'Session date' }]} /></Form.Item>
      <Form.Item name="program" label="Program"><Select allowClear placeholder="All" options={r.programs.map((x) => ({ value: x.id, label: x.name }))} showSearch={searchBox(r.programs.length)} /></Form.Item><Form.Item name="noteType" label="Note type"><Select allowClear placeholder="All" options={r.note_types.map((x) => ({ value: x.id, label: x.name }))} showSearch={searchBox(r.note_types.length)} /></Form.Item>
    </Ask>
  );
}
function TagDialog({ rules: r, tag, onClose, send }: { rules: Rules; tag: { key: string; label: string }; onClose: () => void; send: Send }) {
  const now = r.capture.tags[tag.key]; const [form] = Form.useForm(); const ai = Form.useWatch<boolean | undefined>('ai', form); const recording = Form.useWatch<boolean | undefined>('recording', form);
  return (
    <Ask form={form} title={`Recording: ${tag.label}`} ok="Save decision" start={{ recording: now?.recording ?? false, ai: now?.ai ?? false, lawyer: now?.lawyer ?? undefined }} onClose={onClose} onOk={(v) => send('allow_recording_for_tag', { tag: tag.key, ...(v as object), ai: Boolean(recording && ai) })}>
      <Form.Item name="recording" valuePropName="checked"><Checkbox>Allow recording</Checkbox></Form.Item>{recording && <Form.Item name="ai" valuePropName="checked"><Checkbox>Allow transcription and AI drafts</Checkbox></Form.Item>}
      {tag.key === 'part2' && recording && ai && <Form.Item name="lawyer" label="Confirming attorney" rules={neededText('Lawyer')}><Input maxLength={160} /></Form.Item>}<Reason />
    </Ask>
  );
}

// ---------- Note drafts ----------

const NONE = { id: 'none', name: 'Note without a template', sections: [{ key: 'narrative', label: 'Narrative' }, { key: 'member_response', label: 'Member response' }, { key: 'plan', label: 'Plan' }] };
/** The summary a member may get after a visit, and who may approve its Spanish. Precedent: the after-visit summary of an EHR. It stands under "After the visit". */
export function SummaryRules({ rules: r }: Pick<Props, 'rules'>) {
  const save = useSave(); const s = r.scribe; const put = (x: Partial<Scribe>) => void save('save_draft_rules', x); const ready = r.capture.notes;
  return (
    <>
      <SwitchRow label="Visit summary for the member" help={ready || s.memberSummary ? 'AI drafts it from the transcript. Staff approve it before it is sent.' : 'Requires AI note drafts, under Recording.'} disabled={!ready && !s.memberSummary} checked={s.memberSummary} onChange={(x) => put({ memberSummary: x })} />
      {s.memberSummary && <Row label="Spanish reviewers" help="Staff who approve the Spanish version. Without one, the summary is sent in English only." htmlFor="vd-es" top><UserInput id="vd-es" multiple value={s.spanishReviewers} onChange={(v) => put({ spanishReviewers: (v as string[] | null) ?? [] })} /></Row>}
    </>
  );
}
export function DraftRules({ rules: r }: Props) {
  const save = useSave(); const send = useSend(); const s = r.scribe; const [edit, setEdit] = useState<Rules['templates'][number] | null>(null); const put = (x: Partial<Scribe>) => void save('save_draft_rules', x); const on = (id: string) => id === 'none' || !s.templates || s.templates.includes(id);
  return (
    <>
      <Notice of={[!r.capture.notes && { tone: 'info', title: 'AI note drafts are off', why: 'These settings apply when AI note drafts are turned on under Recording.' }]} />
      <Section title="Draft settings">
        <SwitchRow label="Draft automatically after a recorded session" checked={s.auto} onChange={(x) => put({ auto: x })} />
        <Row label="Length"><Choose label="Length" options={[...LENGTHS]} value={s.length} onChange={(v) => put({ length: v })} /></Row><Row label="Format"><Choose label="Format" options={[...STYLES]} value={s.style} onChange={(v) => put({ style: v })} /></Row><Row label="Point of view"><Choose label="Point of view" options={[...PERSONS]} value={s.person} onChange={(v) => put({ person: v })} /></Row>
      </Section>
      <Section title="Templates">
        <DataTable<Rules['templates'][number]> opens={{ run: setEdit }} rowKey="id" dataSource={[NONE, ...r.templates]} pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }} cards={['Drafts', 'Excluded sections']} columns={[
          { title: 'Template', render: (_, t) => <strong>{t.name}</strong> }, { title: 'Drafts', render: (_, t) => (!t.sections.length ? 'No narrative sections' : on(t.id) ? 'On' : 'Off') }, { title: 'Excluded sections', render: (_, t) => (on(t.id) ? t.sections.filter((x) => s.leaveOut[t.id]?.includes(x.key)).map((x) => x.label).join(', ') : '') },
        ]} />
      </Section>
      <Section title="Suggestions">
        <Row label="Contact details" help="Staff confirm each one. Coverage, consent, and other protected fields are never suggested." htmlFor="vd-fields" top><Select id="vd-fields" mode="multiple" placeholder="None" value={s.fields} options={r.spoken_fields.map((f) => ({ value: f.key, label: f.label }))} showSearch={false} onChange={(v: string[]) => put({ fields: v })} /></Row>
        <SwitchRow label="Health conditions mentioned" help="Listed for clinician review. AI never adds them to the record." checked={s.diagnoses} onChange={(x) => put({ diagnoses: x })} />
      </Section>
      <Section title="Draft feedback"><Row label="Reasons" htmlFor="vd-why" stack><Select id="vd-why" mode="tags" className="ss-full" open={false} suffix={null} value={s.reasons} onChange={(v: string[]) => put({ reasons: v })} /></Row></Section>
      {edit && (
        <Ask title={edit.name} ok="Save template rules" start={{ on: on(edit.id), sections: edit.sections.filter((x) => !s.leaveOut[edit.id]?.includes(x.key)).map((x) => x.key) }} onClose={() => setEdit(null)}
          onOk={(v: { on?: boolean; sections?: string[] }) => { const now = r.templates.map((t) => t.id).filter(on); const next = edit.id === 'none' || v.on === undefined || v.on === on(edit.id) ? undefined : v.on ? [...now, edit.id] : now.filter((x) => x !== edit.id); return send('save_draft_rules', { ...(next ? { templates: next.length === r.templates.length ? null : next } : {}), leaveOut: { ...s.leaveOut, [edit.id]: edit.sections.map((x) => x.key).filter((k) => !(v.sections ?? []).includes(k)) } }); }}>
          {edit.id !== 'none' && <Form.Item name="on" valuePropName="checked"><Checkbox>Allow AI drafts with this template</Checkbox></Form.Item>}
          {edit.sections.length > 0 ? <Form.Item name="sections" label="Sections to draft"><Checkbox.Group className="vv-list-checks" options={edit.sections.map((x) => ({ value: x.key, label: x.label }))} /></Form.Item> : <p className="vv-quiet">This template has no narrative sections.</p>}
        </Ask>
      )}
    </>
  );
}

// ---------- Outside services ----------

interface Health { configured: boolean; ok: boolean; error: string | null; detail: { live_model?: string; final_model?: string; device?: string; gpu?: { name: string } | null; waiting?: { live: number; final: number } } | null }
/** Who carries or reads the data, with the agreement behind it. SupportSync keeps this list; the agency reads it. */
export function Services({ rules: r, a, save }: Props & PartProps) {
  const s = a.settings; const own = s.speechToText === 'self_hosted'; const q = useQuery({ queryKey: ['visit-speech-health'], enabled: own, queryFn: () => api<Health>('/api/visits/speech-health'), refetchInterval: 30_000 }); const h = q.data;
  return (
    <>
      <Notice of={[a.media.held && { tone: 'bad', title: 'Visits with real members cannot start', why: a.media.held }]} />
      <Section title="Video" className="vs-facts">
        <Row label="Service" open>{a.media.label}</Row>
        <Row label="Participants" open>Up to {a.media.maxParticipants}</Row>
        <Row label="Relay for restricted networks" help={!a.media.relay && 'Video can fail on restricted networks.'} open>{a.media.relay ? <Status tone="good">Connected</Status> : <Status tone="warn">Not connected</Status>}</Row>
      </Section>
      <Section title="Speech to text" className="vs-facts">
        <Row label="Service" help={s.speechToText === 'none' ? 'Required for captions, transcripts, and AI drafts.' : s.speechToText === 'simulator' ? 'Produces marked test text. Available only for agencies without real members.' : 'Runs on SupportSync’s own server. No outside service receives the audio.'}><Choose label="Service" options={[{ value: 'none', label: 'None' }, { value: 'self_hosted', label: 'SupportSync' }, ...(r.fictional ? [{ value: 'simulator' as const, label: 'Simulator' }] : [])]} value={s.speechToText} onChange={(v) => void save({ speechToText: v })} /></Row>
        {own && <Row label="Spoken language"><Choose label="Spoken language" options={[{ value: 'auto', label: 'Automatic' }, { value: 'en', label: 'English' }, { value: 'es', label: 'Spanish' }]} value={s.speechLanguage} onChange={(v) => void save({ speechLanguage: v })} /></Row>}
        {own && h && <Row label="Status">{!h.configured ? <Status tone="warn">Not connected</Status> : h.ok ? <><Status tone="good">Connected</Status>{h.detail?.waiting && h.detail.waiting.live + h.detail.waiting.final > 0 ? ` ${h.detail.waiting.live + h.detail.waiting.final} waiting` : ''}</> : <><Status tone="bad">Not responding</Status> {h.error}</>}</Row>}
      </Section>
      <Section title="Subprocessors">
        <DataTable<Rules['services'][number]> opens={null} rowKey="id" dataSource={r.services} pagination={false} cards={['Status', 'Purpose', 'BAA', 'Data location']} locale={{ emptyText: 'No subprocessors' }} columns={[
          { title: 'Name', render: (_, x) => <strong>{x.name}</strong> }, { title: 'Purpose', dataIndex: 'purpose' }, { title: 'Status', render: (_, x) => (x.approved ? <Status tone="good">Approved for member data</Status> : <Status tone="warn">Not approved</Status>) }, { title: 'BAA', render: (_, x) => (x.agreement ? `Signed ${formatDate(x.agreement)}` : 'Not on file') }, { title: 'Data location', render: (_, x) => (Array.isArray(x.countries) ? x.countries.join(', ') : x.countries) },
        ]} />
      </Section>
    </>
  );
}
