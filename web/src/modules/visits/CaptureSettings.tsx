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
  { what: 'recording', label: 'Record sessions', help: 'Sound only, and only after everyone in the session agreed.' }, { what: 'transcription', label: 'Turn recordings into text', help: 'Needs recording.' }, { what: 'notes', label: 'Draft notes with AI', help: 'Needs text. Staff check each draft before it is used.' },
];
export function RecordingRules({ rules: r }: Props & PartProps) {
  const save = useSave(); const send = useSend(); const [ask, setAsk] = useState<Dialog | null>(null); const c = r.capture; const on: Record<What, boolean> = { recording: r.recording, transcription: c.transcription, notes: c.notes }; const s = r.storage; const name = (list: Named[], id: string) => list.find((x) => x.id === id)?.name ?? 'Removed';
  const off = (what: What) => { const e = c.except[what]; return [...e.programs.map((x) => name(r.programs, x)), ...e.roles.map((x) => name(r.roles, x)), ...e.noteTypes.map((x) => name(r.note_types, x))]; };
  return (
    <>
      <Notice of={[c.stopped && { tone: 'bad', title: 'Recording and AI notes are stopped for the whole agency', why: `${c.stopped.by}, ${formatDateTime(c.stopped.at)}: ${c.stopped.reason}`, action: r.can.stop && <Button onClick={() => setAsk({ kind: 'again' })}>Allow again</Button> }]} />
      <Section title="What is on" extra={r.can.stop && !c.stopped && <Button type="text" danger onClick={() => setAsk({ kind: 'stop' })}>Stop all recording</Button>}>
        {SWITCHES.map(({ what, label, help }) => {
          const missing = r.missing[what]; const except = off(what);
          return (
            <div key={what} className="vv-switch">
              <SwitchRow label={label} help={help} checked={on[what]} disabled={!r.can.edit || (!on[what] && missing.length > 0)} onChange={(x) => void save('save_recording_rules', { [what]: x })} />
              {missing.length > 0 && <ul className="vv-needs" aria-label={`${label}: still needed`}>{missing.map((m) => <li key={m.key}><Icon name="warning" />{m.text}{m.to && <> <Link to={m.to}>Consent forms</Link></>}</li>)}</ul>}
              {on[what] && <p className="vv-except">{except.length ? `Off for ${except.join(', ')}.` : 'On for every program, role and note type.'} {r.can.edit && <Button type="link" size="small" onClick={() => setAsk({ kind: 'except', what })}>Change</Button>}</p>}
            </div>
          );
        })}
      </Section>
      {r.can.edit && (
        <>
          <Section title="When somebody takes their yes back"><Row label="What was recorded until then"><Choose label="What was recorded until then" options={[{ value: 'ask', label: 'Ask the member' }, { value: 'keep', label: 'Keep it' }, { value: 'delete', label: 'Delete it' }]} value={c.onWithdraw} onChange={(v) => void save('save_recording_rules', { onWithdraw: v })} /></Row></Section>
          <Section title="How long things are kept" extra={<Button type="text" icon={<Icon name="plus" />} onClick={() => setAsk({ kind: 'keep', at: null })}>Add rule</Button>}>
            <DataTable<Keep> opens={{ run: (k) => setAsk({ kind: 'keep', at: c.keep.indexOf(k) }) }} rowKey={(k) => JSON.stringify(k)} dataSource={c.keep} pagination={false} cards={['Kept', 'Program', 'Note type']} locale={{ emptyText: 'No rules. Everything is kept until somebody deletes it.' }} columns={[
              { title: 'What', render: (_, k) => <strong>{k.what === 'audio' ? 'Sound' : 'Transcript'}</strong> }, { title: 'Kept', render: (_, k) => `${days(k.days)} after the ${k.from === 'signed' ? 'note is signed' : 'session'}` }, { title: 'Program', render: (_, k) => (k.program ? name(r.programs, k.program) : 'All') }, { title: 'Note type', render: (_, k) => (k.noteType ? name(r.note_types, k.noteType) : 'All') },
              { title: '', align: 'right', render: (_, k) => <MoreActions items={[{ key: 'remove', label: 'Remove rule', icon: <Icon name="trash" />, onClick: () => void save('save_recording_rules', { keep: c.keep.filter((x) => x !== k) }) }]} /> },
            ]} />
            <Row label="AI drafts nobody used" help="Deleted after this time. Staff are told before." htmlFor="vr-draft"><SaveOnBlurNumber id="vr-draft" value={c.draftDays} min={1} max={365} suffix="days" onSave={(v) => v && void save('save_recording_rules', { draftDays: v })} /></Row>
          </Section>
          <Section title="Words the speech service should know"><Row label="Programs, local agencies, medicines, staff" help="Never the name of a member." htmlFor="vr-words" stack><Select id="vr-words" mode="tags" className="ss-full" open={false} suffix={null} placeholder="Type a word and press Enter" tokenSeparators={[',', '\n']} value={c.vocabulary} onChange={(v: string[]) => void save('save_recording_rules', { vocabulary: v })} /></Row></Section>
        </>
      )}
      <Section title="Sensitive records">
        <DataTable<{ key: string; label: string }> opens={r.can.tags ? { run: (t) => setAsk({ kind: 'tag', key: t.key }) } : null} rowKey="key" dataSource={r.tags} pagination={false} cards={['Recording', 'Text and AI', 'Decided by']} columns={[
          { title: 'Kind of record', render: (_, t) => <strong>{t.label}</strong> }, { title: 'Recording', render: (_, t) => (c.tags[t.key]?.recording ? <Status tone="warn">Allowed</Status> : 'Off') }, { title: 'Text and AI', render: (_, t) => (c.tags[t.key]?.ai ? <Status tone="warn">Allowed</Status> : 'Off') }, { title: 'Decided by', render: (_, t) => (c.tags[t.key] ? `${c.tags[t.key]!.by}, ${formatDate(c.tags[t.key]!.at)}` : '') },
        ]} />
      </Section>
      <Section title="What is stored">
        <Facts items={[['Recordings', s.count ? `${s.count}, ${size(s.bytes)}` : 'None'], ['Transcripts', s.transcripts ? String(s.transcripts) : 'None'], ['Deleted in the next 30 days', s.due.audio || s.due.transcripts ? [s.due.audio && `${s.due.audio} recordings`, s.due.transcripts && `${s.due.transcripts} transcripts`].filter(Boolean).join(', ') : 'None'], s.held > 0 && ['Kept by a legal hold', String(s.held)]]} />
        {s.count > 0 && <div className="vv-piles">{([['Program', s.by_program], ['Age', s.by_age]] as Array<[string, Pile[]]>).map(([title, piles]) => <DataTable<Pile> key={title} opens={null} rowKey="label" size="small" dataSource={piles} pagination={false} cards={['Recordings', 'Size']} columns={[{ title, render: (_, p) => <strong>{p.label}</strong> }, { title: 'Recordings', align: 'right', dataIndex: 'count' }, { title: 'Size', align: 'right', render: (_, p) => size(p.bytes) }]} />)}</div>}
      </Section>
      {ask?.kind === 'stop' && <Ask title="Stop all recording" ok="Stop recording" danger onClose={() => setAsk(null)} onOk={(v) => send('stop_all_recording', v)}><p>Recording, text and AI drafts stop for the whole agency at once, also in sessions going on now.</p><Reason /></Ask>}
      {ask?.kind === 'again' && <Ask title="Allow recording again" ok="Allow recording" onClose={() => setAsk(null)} onOk={(v) => send('allow_recording_again', v)}><p>The switches on this page count again.</p><Reason /></Ask>}
      {ask?.kind === 'except' && <ExceptDialog rules={r} what={ask.what} onClose={() => setAsk(null)} send={send} />}{ask?.kind === 'keep' && <KeepDialog rules={r} at={ask.at} onClose={() => setAsk(null)} send={send} />}{ask?.kind === 'tag' && <TagDialog rules={r} tag={r.tags.find((t) => t.key === ask.key)!} onClose={() => setAsk(null)} send={send} />}
    </>
  );
}
type Send = (name: string, input: Record<string, unknown>) => Promise<void>;
const Reason = () => <Form.Item name="reason" label="Reason" rules={neededText('Reason')}><Input.TextArea maxLength={300} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>;
const many = (list: Named[]) => ({ mode: 'multiple' as const, className: 'ss-full', placeholder: 'None', options: list.map((x) => ({ value: x.id, label: x.name })), showSearch: searchBox(list.length) });
function ExceptDialog({ rules: r, what, onClose, send }: { rules: Rules; what: What; onClose: () => void; send: Send }) {
  return <Ask title={`Where it stays off: ${SWITCHES.find((s) => s.what === what)!.label.toLowerCase()}`} ok="Save" start={{ ...r.capture.except[what] }} onClose={onClose} onOk={(v) => send('save_recording_rules', { except: { [what]: v } })}><Form.Item name="programs" label="Programs"><Select {...many(r.programs)} /></Form.Item><Form.Item name="roles" label="Roles"><Select {...many(r.roles)} /></Form.Item><Form.Item name="noteTypes" label="Note types"><Select {...many(r.note_types)} /></Form.Item></Ask>;
}
function KeepDialog({ rules: r, at, onClose, send }: { rules: Rules; at: number | null; onClose: () => void; send: Send }) {
  const all = r.capture.keep; const k = at === null ? null : all[at]!;
  return (
    <Ask title={k ? 'Change rule' : 'Add rule'} ok="Save rule" start={k ? { ...k, program: k.program ?? undefined, noteType: k.noteType ?? undefined } : undefined} onClose={onClose} onOk={(v: Partial<Keep>) => { const next = { what: v.what, from: v.from, days: v.days, program: v.program ?? null, noteType: v.noteType ?? null }; return send('save_recording_rules', { keep: at === null ? [...all, next] : all.map((x, i) => (i === at ? next : x)) }); }}>
      <Form.Item name="what" label="What" rules={needed('What')}><Choose label="What" options={[{ value: 'audio', label: 'Sound' }, { value: 'transcript', label: 'Transcript' }]} /></Form.Item><Form.Item name="days" label="Days it is kept" rules={needed('Days')}><InputNumber min={0} max={3650} precision={0} /></Form.Item>
      <Form.Item name="from" label="Counted from" rules={needed('Start')}><Choose label="Counted from" options={[{ value: 'signed', label: 'The note is signed' }, { value: 'made', label: 'The session' }]} /></Form.Item>
      <Form.Item name="program" label="Only this program (optional)"><Select allowClear placeholder="All" options={r.programs.map((x) => ({ value: x.id, label: x.name }))} showSearch={searchBox(r.programs.length)} /></Form.Item><Form.Item name="noteType" label="Only this note type (optional)"><Select allowClear placeholder="All" options={r.note_types.map((x) => ({ value: x.id, label: x.name }))} showSearch={searchBox(r.note_types.length)} /></Form.Item>
    </Ask>
  );
}
function TagDialog({ rules: r, tag, onClose, send }: { rules: Rules; tag: { key: string; label: string }; onClose: () => void; send: Send }) {
  const now = r.capture.tags[tag.key]; const [form] = Form.useForm(); const ai = Form.useWatch<boolean | undefined>('ai', form); const recording = Form.useWatch<boolean | undefined>('recording', form);
  return (
    <Ask form={form} title={`Recording: ${tag.label}`} ok="Save decision" start={{ recording: now?.recording ?? false, ai: now?.ai ?? false, lawyer: now?.lawyer ?? undefined }} onClose={onClose} onOk={(v) => send('allow_recording_for_tag', { tag: tag.key, ...(v as object), ai: Boolean(recording && ai) })}>
      <Form.Item name="recording" valuePropName="checked"><Checkbox>These sessions may be recorded</Checkbox></Form.Item>{recording && <Form.Item name="ai" valuePropName="checked"><Checkbox>Text and AI drafts may be made from them</Checkbox></Form.Item>}
      {tag.key === 'part2' && recording && ai && <Form.Item name="lawyer" label="Lawyer who confirmed it" rules={neededText('Lawyer')}><Input maxLength={160} /></Form.Item>}<Reason />
    </Ask>
  );
}

// ---------- Note drafts ----------

const NONE = { id: 'none', name: 'Note without a template', sections: [{ key: 'narrative', label: 'Narrative' }, { key: 'member_response', label: 'Member response' }, { key: 'plan', label: 'Plan' }] };
export function DraftRules({ rules: r }: Props) {
  const save = useSave(); const send = useSend(); const s = r.scribe; const [edit, setEdit] = useState<Rules['templates'][number] | null>(null); const put = (x: Partial<Scribe>) => void save('save_draft_rules', x); const on = (id: string) => id === 'none' || !s.templates || s.templates.includes(id);
  return (
    <>
      <Notice of={[!r.capture.notes && { tone: 'info', title: 'AI note drafts are off', why: 'These rules count once drafts are turned on under Recording.' }]} />
      <Section title="How drafts are made">
        <SwitchRow label="Start by itself after a recorded session" checked={s.auto} onChange={(x) => put({ auto: x })} />
        <Row label="Length"><Choose label="Length" options={[...LENGTHS]} value={s.length} onChange={(v) => put({ length: v })} /></Row><Row label="Layout"><Choose label="Layout" options={[...STYLES]} value={s.style} onChange={(v) => put({ style: v })} /></Row><Row label="Written in"><Choose label="Written in" options={[...PERSONS]} value={s.person} onChange={(v) => put({ person: v })} /></Row>
      </Section>
      <Section title="Templates">
        <DataTable<Rules['templates'][number]> opens={{ run: setEdit }} rowKey="id" dataSource={[NONE, ...r.templates]} pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }} cards={['Drafts', 'Left empty']} columns={[
          { title: 'Template', render: (_, t) => <strong>{t.name}</strong> }, { title: 'Drafts', render: (_, t) => (!t.sections.length ? 'Nothing to draft' : on(t.id) ? 'On' : 'Off') }, { title: 'Left empty', render: (_, t) => (on(t.id) ? t.sections.filter((x) => s.leaveOut[t.id]?.includes(x.key)).map((x) => x.label).join(', ') : '') },
        ]} />
      </Section>
      <Section title="What a draft may offer">
        <Row label="Contact details that were said" help="Staff confirm each one. Coverage, consent and other protected facts are never offered." htmlFor="vd-fields" top><Select id="vd-fields" mode="multiple" placeholder="None" value={s.fields} options={r.spoken_fields.map((f) => ({ value: f.key, label: f.label }))} showSearch={false} onChange={(v: string[]) => put({ fields: v })} /></Row>
        <SwitchRow label="Health conditions that were named" help="Listed for a clinician. Never put in the record by AI." checked={s.diagnoses} onChange={(x) => put({ diagnoses: x })} /><SwitchRow label="A summary for the member" help="Staff approve it before it can be sent." checked={s.memberSummary} onChange={(x) => put({ memberSummary: x })} />
        {s.memberSummary && <Row label="Who approves it in Spanish" help="Staff the agency names as qualified." htmlFor="vd-es" top><UserInput id="vd-es" multiple value={s.spanishReviewers} onChange={(v) => put({ spanishReviewers: (v as string[] | null) ?? [] })} /></Row>}
      </Section>
      <Section title="Reasons staff choose from when a draft is not good"><Row label="At least one" htmlFor="vd-why" stack><Select id="vd-why" mode="tags" className="ss-full" open={false} suffix={null} value={s.reasons} onChange={(v: string[]) => put({ reasons: v })} /></Row></Section>
      {edit && (
        <Ask title={edit.name} ok="Save template rules" start={{ on: on(edit.id), sections: edit.sections.filter((x) => !s.leaveOut[edit.id]?.includes(x.key)).map((x) => x.key) }} onClose={() => setEdit(null)}
          onOk={(v: { on?: boolean; sections?: string[] }) => { const now = r.templates.map((t) => t.id).filter(on); const next = edit.id === 'none' || v.on === undefined || v.on === on(edit.id) ? undefined : v.on ? [...now, edit.id] : now.filter((x) => x !== edit.id); return send('save_draft_rules', { ...(next ? { templates: next.length === r.templates.length ? null : next } : {}), leaveOut: { ...s.leaveOut, [edit.id]: edit.sections.map((x) => x.key).filter((k) => !(v.sections ?? []).includes(k)) } }); }}>
          {edit.id !== 'none' && <Form.Item name="on" valuePropName="checked"><Checkbox>AI may draft notes with this template</Checkbox></Form.Item>}
          {edit.sections.length > 0 ? <Form.Item name="sections" label="Parts that are drafted"><Checkbox.Group className="vv-list-checks" options={edit.sections.map((x) => ({ value: x.key, label: x.label }))} /></Form.Item> : <p className="vv-quiet">This template has no long text that a draft could fill.</p>}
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
      <Section title="Video"><Facts items={[['Service', a.media.label], ['People in a visit', `Up to ${a.media.maxParticipants}`], ['Networks that block direct video', a.media.relay ? 'Covered by a relay' : 'Not connected. People on such a network cannot join with video.']]} /></Section>
      <Section title="Speech to text">
        <Row label="Service" help={s.speechToText === 'none' ? 'Without one there are no captions, transcripts or drafts.' : s.speechToText === 'simulator' ? 'Makes marked test text. Works only while the agency has no real members.' : 'Runs on SupportSync’s own server. No outside service hears the sound.'}><Choose label="Service" options={[{ value: 'none', label: 'None' }, { value: 'self_hosted', label: 'SupportSync' }, ...(r.fictional ? [{ value: 'simulator' as const, label: 'Simulator' }] : [])]} value={s.speechToText} onChange={(v) => void save({ speechToText: v })} /></Row>
        {own && <Row label="Language that is spoken"><Choose label="Language that is spoken" options={[{ value: 'auto', label: 'Detect' }, { value: 'en', label: 'English' }, { value: 'es', label: 'Spanish' }]} value={s.speechLanguage} onChange={(v) => void save({ speechLanguage: v })} /></Row>}
        {own && h && <Row label="State">{!h.configured ? <Status tone="warn">Not connected</Status> : h.ok ? <><Status tone="good">Connected</Status>{h.detail?.waiting && h.detail.waiting.live + h.detail.waiting.final > 0 ? ` ${h.detail.waiting.live + h.detail.waiting.final} waiting` : ''}</> : <><Status tone="bad">No answer</Status> {h.error}</>}</Row>}
      </Section>
      <Section title="Services that may see member data">
        <DataTable<Rules['services'][number]> opens={null} rowKey="id" dataSource={r.services} pagination={false} cards={['Status', 'Used for', 'Agreement', 'Stored in']} locale={{ emptyText: 'No services' }} columns={[
          { title: 'Name', render: (_, x) => <strong>{x.name}</strong> }, { title: 'Used for', dataIndex: 'purpose' }, { title: 'Status', render: (_, x) => (x.approved ? <Status tone="good">Approved for member data</Status> : <Status tone="warn">Not approved</Status>) }, { title: 'Agreement', render: (_, x) => (x.agreement ? `Signed ${formatDate(x.agreement)}` : 'Not on file') }, { title: 'Stored in', render: (_, x) => (Array.isArray(x.countries) ? x.countries.join(', ') : x.countries) },
        ]} />
      </Section>
    </>
  );
}
