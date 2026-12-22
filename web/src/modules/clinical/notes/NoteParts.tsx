// Pieces shared by the notes screens: status tags and the read-only rendering of a note
// (used for the locked view, the "what you are signing" dialog, the side panel and printing).
import { Link } from 'react-router';
import { ClockCircleOutlined, LockOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { Tag, Tooltip, Typography } from 'antd';
import { formatDate, formatDateTime, formatTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { FormRenderer } from '../FormRenderer';
import type { FormDefinition } from '../forms-eval';
import { Facts, PickTag, usePickLabel } from '../shared';
import { formatMinutes, type Amendment, type NoteRow, type NoteView } from './data';
import '../../../styles/clinical.css';

export interface TaggedNote { status: string; returned_at?: string | null; late_entry?: boolean | null; sensitive?: boolean | null; encounter_status?: string | null }
export function NoteTags({ note, compact }: { note: TaggedNote; compact?: boolean }) {
  return (
    <span className="cln-tags">
      <PickTag list="note_status" value={note.status} />
      {note.status === 'pending_cosign' && !compact && <Tooltip title="Not final until a supervisor co-signs. It is left out of billing and reports until then."><Tag color="gold" variant="outlined">Not final</Tag></Tooltip>}
      {note.status === 'draft' && note.returned_at && <Tag color="orange" variant="outlined">Returned for changes</Tag>}
      {note.late_entry && <Tooltip title="Written later than the agency’s limit after the service. Both dates are kept."><Tag color="volcano" variant="outlined" icon={<ClockCircleOutlined />}>Late entry</Tag></Tooltip>}
      {note.sensitive && <Tooltip title="Restricted: only people with access to sensitive records can open it."><Tag color="purple" variant="outlined" icon={<LockOutlined />}>Restricted</Tag></Tooltip>}
      {note.encounter_status && note.encounter_status !== 'completed' && <PickTag list="encounter_status" value={note.encounter_status} />}
    </span>
  );
}

export function timeRange(note: Partial<NoteRow>): string {
  const parts = [note.start_time ? formatTime(String(note.start_time).slice(0, 5)) : '', note.end_time ? formatTime(String(note.end_time).slice(0, 5)) : ''].filter(Boolean);
  const minutes = formatMinutes(note.duration_minutes);
  return [parts.join(' to '), minutes ? (parts.length ? `(${minutes})` : minutes) : ''].filter(Boolean).join(' ');
}

export function AmendmentList({ amendments }: { amendments: Amendment[] | null | undefined }) {
  if (!amendments?.length) return null;
  return (
    <section className="cln-amendments" aria-label="Amendments">
      <Typography.Title level={5} className="cln-doc-heading">Added after signing</Typography.Title>
      {amendments.map((a) => (
        <div key={a.id} className="cln-amendment">
          <div className="cln-amendment-head">
            <Tag color={a.kind === 'addendum' ? 'blue' : 'cyan'} variant="outlined">{a.kind === 'addendum' ? 'Addendum' : 'Amendment'}</Tag>
            <span>{a.by_name}{a.credentials ? `, ${a.credentials}` : ''}</span>
            <span className="cl-muted">{formatDateTime(a.at)}</span>
          </div>
          <div className="cl-pre">{a.text}</div>
          <div className="cl-muted cl-small">Reason: {a.reason}</div>
        </div>
      ))}
    </section>
  );
}

export function SignatureBlock({ note }: { note: NoteRow }) {
  if (!note.signed_at) return null;
  return (
    <section className="cln-signatures" aria-label="Signatures">
      <div className="cln-signature">
        <SafetyCertificateOutlined aria-hidden />
        <div>
          <div><strong>Signed by {note.signer_name}{note.signature_credentials ? `, ${note.signature_credentials}` : ''}</strong></div>
          <div className="cl-muted cl-small">{formatDateTime(note.signed_at)}</div>
        </div>
      </div>
      {note.status === 'pending_cosign' && (
        <div className="cln-signature cln-signature-waiting">
          <ClockCircleOutlined aria-hidden />
          <div><div><strong>Waiting for co-signature{note.cosigner_name || note._labels?.cosigner_id ? ` by ${note.cosigner_name ?? note._labels?.cosigner_id}` : ''}</strong></div>{note.cosign_reason && <div className="cl-muted cl-small">{note.cosign_reason}</div>}</div>
        </div>
      )}
      {note.cosigned_at && (
        <div className="cln-signature">
          <SafetyCertificateOutlined aria-hidden />
          <div>
            <div><strong>Co-signed by {note.cosigner_name}{note.cosigner_credentials ? `, ${note.cosigner_credentials}` : ''}</strong></div>
            <div className="cl-muted cl-small">{formatDateTime(note.cosigned_at)}</div>
            {note.cosign_comment && <div className="cl-pre">Comment: {note.cosign_comment}</div>}
          </div>
        </div>
      )}
    </section>
  );
}

/** The whole note as it reads: facts, body, goals, signatures, amendments. Nothing here can be edited. */
export function NoteDocument({ note, template, goals, billing = true, signatures = true, idPrefix = 'nd' }: { note: NoteRow; template: FormDefinition | null | undefined; goals?: NoteView['goals']; billing?: boolean; signatures?: boolean; idPrefix?: string }) {
  const label = usePickLabel();
  const { personName } = useMeta();
  const links = note.goal_links ?? [];
  const goalText = (id: string) => goals?.find((g) => g.id === id)?.goal ?? 'Care plan goal';
  const hasBilling = note.billable !== null || note.service_code || note.diagnosis_code;
  return (
    <div className="cln-doc">
      <Facts
        columns={3}
        items={[
          { label: 'Member', value: note._labels?.member_id },
          { label: 'Date of service', value: formatDate(note.service_date) },
          { label: 'Time', value: timeRange(note) },
          { label: 'Type of note', value: label('note_type', note.type) },
          { label: 'How', value: label('outreach_method', note.contact_method) },
          { label: 'Place of service', value: label('place_of_service', note.place_of_service) },
          { label: 'Did the contact happen?', value: label('encounter_status', note.encounter_status ?? 'completed') },
          { label: 'Who took part', value: note.participants },
          { label: 'Episode', value: note._labels?.episode_id },
          { label: 'ECM core services', value: (note.core_services ?? []).map((v) => label('ecm_core_service', v)).join('; ') },
          { label: 'Written by', value: note._labels?.author_id ?? personName(note.author_id) },
          { label: 'Entered', value: formatDateTime(note.entered_at) },
        ]}
      />
      {note.late_entry && (
        <div className="cln-late">
          <strong>Late entry.</strong> The service was on {formatDate(note.service_date)}; the note was entered on {formatDateTime(note.entered_at)}.{note.late_entry_reason ? ` Reason: ${note.late_entry_reason}` : ''}
        </div>
      )}
      {note.shared_section && (
        <section>
          <Typography.Title level={5} className="cln-doc-heading">What the group did</Typography.Title>
          <div className="cl-pre">{note.shared_section}</div>
        </section>
      )}
      {template
        ? <section><Typography.Title level={5} className="cln-doc-heading">{typeof template.title === 'string' ? template.title : template.title.en}</Typography.Title><FormRenderer def={template} answers={note.content ?? {}} readOnly idPrefix={idPrefix} /></section>
        : (
          <>
            {note.narrative && <section><Typography.Title level={5} className="cln-doc-heading">What happened</Typography.Title><div className="cl-pre">{note.narrative}</div></section>}
          </>
        )}
      {note.member_response && <section><Typography.Title level={5} className="cln-doc-heading">Member’s response</Typography.Title><div className="cl-pre">{note.member_response}</div></section>}
      {note.plan && <section><Typography.Title level={5} className="cln-doc-heading">Plan and next steps</Typography.Title><div className="cl-pre">{note.plan}</div></section>}
      {links.length > 0 && (
        <section>
          <Typography.Title level={5} className="cln-doc-heading">Care plan goals addressed</Typography.Title>
          <ul className="cln-doc-goals">
            {links.map((link) => (
              <li key={link.goal_id}>
                <div>{goalText(link.goal_id)}</div>
                <div className="cl-muted cl-small">
                  {[link.progress_pct !== null && link.progress_pct !== undefined ? `Progress ${link.progress_pct}%` : '', link.status ? label('goal_status', link.status) : '', link.intervention_ids?.length ? `${link.intervention_ids.length} action${link.intervention_ids.length === 1 ? '' : 's'} worked on` : ''].filter(Boolean).join(' · ')}
                </div>
                {link.progress_note && <div className="cl-pre">{link.progress_note}</div>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {note.visit_id && (
        <section>
          <Typography.Title level={5} className="cln-doc-heading">Video visit</Typography.Title>
          <Facts
            columns={4}
            items={[
              { label: 'Visit', value: <Link to={`/visits/${note.visit_id}`}>Open visit</Link> },
              { label: 'Modality', value: note.visit_facts?.modality === 'audio_only' ? 'Audio only' : 'Video' },
              { label: 'Attendees', value: (note.visit_facts?.attendees ?? []).map((a) => `${a.name} (${a.role})`).join(', ') },
              { label: 'Member location', value: note.visit_facts?.checks?.location ? `${note.visit_facts.checks.location.description ?? ''}, ${note.visit_facts.checks.location.state ?? ''}${note.visit_facts.checks.location.at_home ? ' · At home' : ''}` : null },
              { label: 'Identity verified', value: note.visit_facts?.checks?.identity ? note.visit_facts.checks.identity.join(', ') : null },
              { label: 'Telehealth consent', value: note.visit_facts?.checks?.consent ?? null },
            ]}
          />
        </section>
      )}
      {billing && hasBilling && (
        <section>
          <Typography.Title level={5} className="cln-doc-heading">Billing</Typography.Title>
          <Facts
            columns={4}
            items={[
              { label: 'Billable', value: note.billable ? 'Yes' : 'No' },
              { label: 'Procedure code', value: [note.service_code, note.modifiers].filter(Boolean).join(' ') },
              { label: 'Units', value: note.units },
              { label: 'Diagnosis code', value: note.diagnosis_code },
              note.authorization_id ? { label: 'Authorization', value: note._labels?.authorization_id } : null,
            ]}
          />
        </section>
      )}
      {note.copied_fields?.from_number && <div className="cl-muted cl-small">Some parts were carried forward from note {note.copied_fields.from_number}{note.copied_fields.from_service_date ? ` (${formatDate(note.copied_fields.from_service_date)})` : ''} and reviewed by the author.</div>}
      {signatures && <SignatureBlock note={note} />}
      {signatures && <AmendmentList amendments={note.amendments} />}
    </div>
  );
}
