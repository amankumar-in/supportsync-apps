// Pieces shared by the notes screens: status tags and the read-only rendering of a note
// (used for the locked view, the "what you are signing" dialog, the side panel and printing).
import { afterOutage } from '../../../platform/AfterOutage';
import { ClockCircleOutlined, LockOutlined } from '@ant-design/icons';
import type { JSONContent } from '@tiptap/core';
import { Tag } from 'antd';
import { formatDate, formatDateTime, formatTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Words } from '../../../ui/document/Words';
import { Facts, type Tone } from '../../../ui/Page';
import { FormRenderer } from '../FormRenderer';
import { tr, type FormDefinition } from '../forms-eval';
import { PickTag, usePickLabel } from '../shared';
import { formatMinutes, type NoteRow, type NoteView } from './data';
import { fromPlain, partKey, trimmed } from './note-doc';
import { NoteAmendments, NoteSignatures, timeWords } from './NotePaper';
import '../../../styles/clinical.css';
import '../../../styles/careplan.css';
import '../../../styles/note.css';

const TONE: Record<string, Tone> = { signed: 'good', amended: 'none', pending_cosign: 'info', superseded: 'none', entered_in_error: 'bad', closed_unsigned: 'warn', draft: 'none' };
export const noteTone = (note: { status: string; returned_at?: string | null }): Tone => (note.status === 'draft' && note.returned_at ? 'warn' : TONE[note.status] ?? 'none');
export interface TaggedNote { status: string; returned_at?: string | null; late_entry?: boolean | null; sensitive?: boolean | null; encounter_status?: string | null }
export function NoteTags({ note, compact }: { note: TaggedNote; compact?: boolean }) {
  return (
    <span className="cln-tags">
      <PickTag list="note_status" value={note.status} />
      {note.status === 'pending_cosign' && !compact && <Tag color="gold" variant="outlined">Not final</Tag>}
      {note.status === 'draft' && note.returned_at && <Tag color="orange" variant="outlined">Returned</Tag>}
      {note.late_entry && <Tag color="volcano" variant="outlined" icon={<ClockCircleOutlined />}>Late entry</Tag>}
      {note.sensitive && <Tag color="purple" variant="outlined" icon={<LockOutlined />}>Restricted</Tag>}
      {note.encounter_status && note.encounter_status !== 'completed' && <PickTag list="encounter_status" value={note.encounter_status} />}
    </span>
  );
}

export function timeRange(note: Partial<NoteRow>): string {
  const parts = [note.start_time ? formatTime(String(note.start_time).slice(0, 5)) : '', note.end_time ? formatTime(String(note.end_time).slice(0, 5)) : ''].filter(Boolean);
  const minutes = formatMinutes(note.duration_minutes);
  return [parts.join(' to '), minutes ? (parts.length ? `(${minutes})` : minutes) : ''].filter(Boolean).join(' ');
}

/** The whole note as it reads: facts, goals, words, next steps, signatures. For a preview, a printed page and an earlier version; the note's own page draws the same order. */
export function NoteDocument({ note, template, goals, words, billing = true, signatures = true, idPrefix = 'nd' }: { note: NoteRow; template: FormDefinition | null | undefined; goals?: NoteView['goals']; /** The form of the words, by field. */ words?: Record<string, JSONContent[]>; billing?: boolean; signatures?: boolean; idPrefix?: string }) {
  const label = usePickLabel(); const { personName, meta } = useMeta(); const outage = afterOutage(meta, 'note', { ...note }); const links = note.goal_links ?? []; const steps = (note.next_steps ?? []).filter((s) => s.text); const files = note.attached ?? []; const status = note.encounter_status ?? 'completed';
  const say = (field: string, text: string | null | undefined) => <Words blocks={trimmed(words?.[field] ?? words?.[partKey(note.id, field)] ?? fromPlain(text))} />; const visit = note.visit_facts; const place = visit?.checks?.location;
  return (
    <div className="nt-read">
      <Facts items={[
        note.member_id && note._labels?.member_id ? ['Member', note._labels.member_id] : null, ['Date of service', formatDate(note.service_date)], ['Time', timeWords(note) || 'Not recorded'], ['Contact', label('outreach_method', note.contact_method) || 'Not recorded'], note.place_of_service ? ['Place of service', label('place_of_service', note.place_of_service)] : null, status !== 'completed' ? ['Outcome', label('encounter_status', status)] : null,
        ['Participants', [note.member_present === false ? 'Without the member' : 'Member', note.participants].filter(Boolean).join(', ')], note._labels?.episode_id ? ['Case', note._labels.episode_id] : null, note.interventions?.length ? ['Interventions', note.interventions.map((v) => label('clinical_intervention', v)).join(', ')] : null, note.responses?.length ? ['Member’s response', note.responses.map((v) => label('member_response_type', v)).join(', ')] : null, (note.core_services ?? []).length ? ['ECM core services', (note.core_services ?? []).map((v) => label('ecm_core_service', v)).join(', ')] : null, ['Author', note._labels?.author_id ?? personName(note.author_id)],
        outage ? ['Entered after outage', `${formatDateTime(outage.from)} to ${formatDateTime(outage.to)}`] : null, note.late_entry ? ['Late entry', `Entered ${formatDateTime(note.entered_at)}${note.late_entry_reason ? `. ${note.late_entry_reason}` : ''}`] : null,
      ]} />
      {links.length > 0 && <section><h2>Care plan goals addressed</h2><ul className="nt-list">{links.map((l) => <li key={l.goal_id}><b>{goals?.find((g) => g.id === l.goal_id)?.goal ?? 'Care plan goal'}</b><span>{[l.progress_pct != null && `${l.progress_pct}%`, l.status && label('goal_status', l.status)].filter(Boolean).join(', ')}</span>{l.progress_note && <p className="cl-pre">{l.progress_note}</p>}</li>)}</ul></section>}
      {note.shared_section && <section><h2>Shared group section</h2><p className="cl-pre">{note.shared_section}</p></section>}
      {template ? <section><h2>{tr(template.title)}</h2><FormRenderer def={template} answers={note.content ?? {}} readOnly idPrefix={idPrefix} wordsOf={words && ((key) => { const w = words[`content.${key}`] ?? words[partKey(note.id, `content.${key}`)]; return w && <Words blocks={trimmed(w)} />; })} /></section> : note.narrative && <section><h2>Narrative</h2>{say('narrative', note.narrative)}</section>}
      {!template && note.member_response && <section><h2>Member response</h2>{say('member_response', note.member_response)}</section>}
      {note.plan && <section><h2>Plan</h2>{say('plan', note.plan)}</section>}
      {steps.length > 0 && <section><h2>Next steps</h2><ul className="nt-list">{steps.map((s) => <li key={s.id}><b>{s.text}</b><span>{[s.kind === 'member' ? 'The member' : personName(s.assignee_id ?? note.author_id), s.due_date && formatDate(s.due_date)].filter(Boolean).join(', ')}</span></li>)}</ul></section>}
      {files.length > 0 && <section><h2>Attached</h2><ul className="nt-list">{files.map((f) => <li key={f.id}>{f.label}</li>)}</ul></section>}
      {note.visit_id && <section><h2>Telehealth visit</h2><Facts items={[['By', visit?.modality === 'audio_only' ? 'Audio only' : 'Video'], visit?.attendees?.length ? ['Attendees', visit.attendees.map((a) => `${a.name} (${a.role})`).join(', ')] : null, place ? ['Member location', `${[place.description, place.state].filter(Boolean).join(', ')}${place.at_home ? ', at home' : ''}`] : null, visit?.checks?.identity ? ['Identity checked by', visit.checks.identity.join(', ')] : null, visit?.checks?.consent ? ['Telehealth consent', visit.checks.consent] : null]} /></section>}
      {billing && (note.billable !== null || note.service_code || note.diagnosis_code) && <section><h2>Billing</h2><p>{note.billable ? ['Billable', [note.service_code, note.modifiers].filter(Boolean).join(' '), note.units && `${note.units} ${note.units === 1 ? 'unit' : 'units'}`, note.diagnosis_code && `diagnosis ${note.diagnosis_code}`, note._labels?.authorization_id].filter(Boolean).join(', ') : 'Not billable'}</p></section>}
      {note.copied_fields?.from_number && <p className="nt-hint">Copied from note {note.copied_fields.from_number}{note.copied_fields.from_service_date ? `, ${formatDate(note.copied_fields.from_service_date)}` : ''}</p>}
      {note.ai_origin && <p className="nt-hint">Drafted with AI{note.ai_origin.approved_by ? `, reviewed by ${note.ai_origin.approved_by}` : ''}</p>}
      {signatures && note.signed_at && <NoteSignatures note={note} cosigner={null} />}{signatures && <NoteAmendments list={note.amendments} />}
    </div>
  );
}
