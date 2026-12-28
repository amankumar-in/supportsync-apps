// Beside the note: the one next step, what signing still asks for, billing, privacy and where the note came from. Under the page on a small screen.
import { Button } from 'antd';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime } from '../../../lib/format';
import { memberAddress } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import { Icon } from '../../../ui/Icon';
import { Side } from '../../../ui/Page';
import { usePickLabel } from '../shared';
import { HEADER_LABELS, useEarlierNotes, type BillingOutlook, type GoalOption, type NoteRow, type NoteView, type OverlapWarning } from './data';
import { Why } from '../../../platform/Why';

export interface Problem { message: string; go?: () => void; /** The rule behind it, when it is not only an empty field. */ rule?: string }
const step = (title: ReactNode, detail?: ReactNode, tone?: 'late' | 'warn') => <p className={`pl-step${tone ? ` is-${tone}` : ''}`}>{tone && <Icon name={tone === 'late' ? 'late' : 'warning'} />}<span><b>{title}</b>{detail && <span>{detail}</span>}</span></p>;

/** What would hold the charge, said before signing. The note itself can be signed. */
const HELD: Record<string, [string, string]> = {
  'No procedure code': ['This billable note has no procedure code', 'Billing chooses one before the charge goes out'], 'No coverage on this date': ['No coverage on this date', 'Charge on hold until coverage is on file'],
  'No contract': ['No contract with the health plan covers this service', 'Charge on hold for billing review'], 'No rate': ['The contract has no rate for this code', 'Charge on hold for billing review'], 'No unit rule': ['The contract does not say how units are counted', 'Charge on hold for billing review'],
};
/** What signing asks for, as the act a person does. */
const ACT: Array<[RegExp, string]> = [[/^A billable service needs start and end times/, 'Add the start and end time'], [/^ECM core service is required/, 'Choose the ECM core service'], [/^Narrative is required/, 'Write the narrative']];
const actOf = (words: string) => ACT.find(([is]) => is.test(words))?.[1] ?? words;
export function NoteNext({ view, note, problems, cosigner, warnings, asked, billing, onBilling }: { billing: BillingOutlook | null; onBilling?: () => void; view: NoteView; note: NoteRow; problems: Problem[]; cosigner: string | null; warnings: OverlapWarning[]; /** The person tried to sign: the list is what stands in the way. */ asked: boolean }) {
  const { personName, meta } = useMeta(); const draft = note.status === 'draft'; const late = view.aging && view.aging.hoursLeft < 0; const due = note.sign_due_at ? formatDateTime(note.sign_due_at) : null;
  const next = draft ? (!view.can.sign ? step(`${personName(note.author_id)} signs this note`, due ? `By ${due}` : undefined) : problems.length ? <>{late && step('Sign this note', `Was due ${due}`, 'late')}{step(problems.length === 1 ? 'Finish 1 thing, then sign' : `Finish ${problems.length} things, then sign`, undefined, asked ? 'warn' : undefined)}<ul className="pl-todo">{problems.map((p) => <li key={p.message}>{p.go ? <button type="button" className="pl-fix" onClick={p.go}>{actOf(p.message)}</button> : p.message}{p.rule && <Why rule={p.rule} />}</li>)}</ul></>
    : late ? step('Sign this note', `Was due ${due}`, 'late') : step(due ? `Sign by ${due}` : 'Sign the note', cosigner ? `${cosigner} co-signs after you` : undefined))
    : note.status === 'pending_cosign' ? (view.can.cosign ? step('Read the note, then co-sign or return it', `Signed by ${note.signer_name ?? 'the author'} on ${formatDateTime(note.signed_at)}`) : step(note._labels?.cosigner_id || note.cosigner_name ? `${note.cosigner_name ?? note._labels?.cosigner_id} co-signs or returns it` : 'A supervisor co-signs or returns it', 'Not billed and not in reports until then'))
    : null;
  return (
    <>
      {next && <div className="pl-next" tabIndex={-1}><Side title="Next step">{next}
        {draft && warnings.map((w) => <div key={w.noteId}>{step(w.with === 'same_staff' ? 'The time overlaps another note of yours' : 'The time overlaps another note for this member', <Link to={`/notes/${w.noteId}`} target="_blank">{w.number}</Link>, 'warn')}</div>)}
        {draft && billing?.missing && HELD[billing.missing] && step(HELD[billing.missing]![0], billing.missing === 'No procedure code' && onBilling ? <button type="button" className="pl-fix" onClick={onBilling}>Choose a code</button> : HELD[billing.missing]![1], 'warn')}
        {draft && view.noPlan && step('No active care plan', <Link to={memberAddress(String(note.member_id), 'care-plan')} target="_blank">Open care plans</Link>, 'warn')}
        {draft && note.billable && note.author_id === meta.user.id && !['clinical', 'non_clinical'].includes(String(meta.membership.preferences?.staff_classification ?? note.author_classification ?? '')) && step('Your staff classification is not set', 'The charge is on hold until an administrator sets it on your staff profile.', 'warn')}
      </Side></div>}
    </>
  );
}

/** Where the side column stands under the paper (a narrow window, a phone): one line under the head says what is missing to sign and since when, and leads to the list. */
export function NoteNextLine({ view, note, problems }: { view: NoteView; note: NoteRow; problems: Problem[] }) {
  const late = Boolean(view.aging && view.aging.hoursLeft < 0); const due = note.sign_due_at ? formatDate(note.sign_due_at) : null;
  if (note.status !== 'draft' || !view.can.sign || (!problems.length && !late)) return null;
  const words = [problems.length ? `${problems.length} ${problems.length === 1 ? 'thing' : 'things'} to finish` : null, late && due ? `${problems.length ? 'was' : 'Was'} due ${due}` : null].filter(Boolean).join(', ');
  return <button type="button" className={late ? 'nt-nextline is-late' : 'nt-nextline'} onClick={() => { const el = document.querySelector<HTMLElement>('.pl-next'); el?.scrollIntoView({ block: 'center' }); el?.focus({ preventScroll: true }); }}>{words}<Icon name="down" /></button>;
}

export function NoteBilling({ note, billing, unconfirmed, onEdit }: { /** The plan has not confirmed how units are counted. */ unconfirmed?: boolean; note: NoteRow; billing: BillingOutlook | null; onEdit?: () => void }) {
  const { can } = useMeta(); const label = usePickLabel(); const charges = useRecords('service_line', { filters: [note.appointment_id ? { field: 'id', op: 'eq', value: note.appointment_id } : { field: 'note_id', op: 'eq', value: note.id }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 1 }, can('service_line.view') && note.status !== 'draft' && note.billable === true); const charge = charges.data?.records[0];
  const own = [note.service_code, note.modifiers].filter(Boolean).join(' '); const code = own || (billing?.code ? [billing.code, ...billing.modifiers].join(' ') : ''); const count = note.units ?? billing?.units; const units = count ? `${count} ${count === 1 ? 'unit' : 'units'}` : null;
  return (
    <Side title="Billing" extra={onEdit && <Button type="link" size="small" onClick={onEdit}>Edit</Button>}>
      {['superseded', 'entered_in_error', 'closed_unsigned'].includes(String(note.status)) && !charge?.claim_id ? step('Not billed', note.status === 'superseded' ? 'The corrected note is billed instead' : undefined) : note.billable ? step(['Billable', code || null, units].filter(Boolean).join(', '), [!own && code && 'Code from the contract', unconfirmed && 'Units not confirmed with the plan', note.diagnosis_code && `Diagnosis ${note.diagnosis_code}`, note._labels?.authorization_id].filter(Boolean).join(', ') || undefined) : step('Not billable')}
      {charges.error ? step('The charge could not be loaded', <button type="button" className="pl-fix" onClick={() => void charges.refetch()}>Try again</button>, 'warn') : charge ? step(<Link to={`/o/service_line/${charge.id}`}>Charge {String(charge.number ?? '')}</Link>, label('service_line_status', charge.status) || undefined) : note.billable && note.status !== 'draft' && note.service_line_id && !can('service_line.view') ? step('Sent to billing', 'You get a task if a fix is needed') : null}
    </Side>
  );
}

export function NoteRest({ view, note, edit, assistant, formatName, onFormat, onRestrict }: { view: NoteView; note: NoteRow; edit: boolean; assistant: string[]; formatName: string | null; onFormat?: ReactNode; onRestrict?: () => void }) {
  const { can } = useMeta(); const label = usePickLabel(); const event = useRecords('calendar_event', { filters: [{ field: 'note_id', op: 'eq', value: note.id }], pageSize: 1 }, can('calendar_event.view')).data?.records[0]; const c = note.copied_fields; const ai = note.ai_origin;
  const about: ReactNode[] = [
    event && step(<Link to={`/o/calendar_event/${event.id}`}>{String(event.title || 'Appointment')}</Link>, formatDateTime(String(event.start_at))), note.group_session_id && step(<Link to={`/notes/groups/${note.group_session_id}`}>Group session</Link>, 'Written for the whole group, with each person’s own part'),
    ai && step(`Drafted with AI${ai.simulated ? ' (simulated)' : ''}`, ai.approved_by ? `Reviewed by ${ai.approved_by}${ai.approved_at ? ` on ${formatDateTime(ai.approved_at)}` : ''}` : 'Not reviewed yet', ai.approved_by ? undefined : 'warn'),
    (c?.fields?.length ?? 0) > 0 && !note.copied_fields?.sections?.length && step(<>Copied from {note.copied_from_note_id ? <Link to={`/notes/${note.copied_from_note_id}`} target="_blank">{c!.from_number}</Link> : c!.from_number}{c?.from_service_date ? `, ${formatDate(c.from_service_date)}` : ''}</>, `Check: ${c!.fields!.map((f) => HEADER_LABELS[f] ?? f).join(', ')}`), edit && assistant.length > 0 && step('Filled in by the assistant', `Check: ${assistant.map((f) => HEADER_LABELS[f] ?? f).join(', ')}`),
  ].filter(Boolean);
  return (
    <>
      <Side title="Format" extra={onFormat}>{step(formatName ?? 'No template', view.template ? `Version ${view.template.version}` : undefined)}</Side>
      {(note.sensitive || onRestrict) && <Side title="Privacy" extra={onRestrict && <Button type="link" size="small" onClick={onRestrict}>Edit</Button>}>{note.sensitive ? step('Restricted note', label('note_restriction_reason', note.restriction_reason) || 'No reason given') : step('Not restricted')}</Side>}
      {about.length > 0 && <Side title="About this note">{about.map((a, i) => <div key={i}>{a}</div>)}</Side>}
    </>
  );
}

/** Beside a draft, what the writer looks up while writing: the goals of the care plan in force and the last signed note. Precedent: the right column of Profound's document editor. */
export function NoteHelp({ note, goals, goalsFailed, onGoalsAgain, onReference }: { note: NoteRow; goals: GoalOption[] | undefined; /** The goals could not be loaded: said so, never shown as none. */ goalsFailed?: boolean; onGoalsAgain?: () => void; onReference: () => void }) {
  const label = usePickLabel(); const earlier = useEarlierNotes(note.member_id ? String(note.member_id) : undefined);
  const inForce = (goals ?? []).filter((g) => g.current);
  const last = (earlier.data?.records ?? []).find((n) => n.id !== note.id);
  if (!note.member_id) return null;
  return (
    <>
      <Side title="Care plan goals" extra={<Link to={memberAddress(String(note.member_id), 'care-plan')} target="_blank">Open plan</Link>}>
        {goalsFailed ? <p className="nt-none">The goals could not be loaded. <Button type="link" size="small" onClick={onGoalsAgain}>Try again</Button></p> : goals === undefined ? null : inForce.length ? <ul className="nt-goals">{inForce.map((g) => <li key={g.id}><span>{g.goal}</span><small>{[g.domain && label('care_domain', g.domain), label('goal_status', g.status)].filter(Boolean).join(', ')}</small></li>)}</ul> : <p className="nt-none">No open goals</p>}
      </Side>
      <Side title="Last note" extra={last ? <Button type="link" size="small" onClick={onReference}>Earlier notes</Button> : undefined}>
        {earlier.error ? <p className="nt-none">Earlier notes could not be loaded. <Button type="link" size="small" onClick={() => void earlier.refetch()}>Try again</Button></p> : earlier.isLoading ? null : last ? <div className="nt-last l-grid l-g4"><b>{formatDate(last.service_date)}, {label('note_type', last.type)}</b><small>{last._labels?.author_id}</small><p>{last.narrative || 'No text'}</p>{last.plan && <p><b>Plan:</b> {last.plan}</p>}<Link to={`/notes/${last.id}`} target="_blank">Open note</Link></div> : <p className="nt-none">No earlier notes</p>}
      </Side>
    </>
  );
}
