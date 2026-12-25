// The closed loop of one incoming referral in one place: what the plan is told, what the plan decided and answered, what is suggested and what is late.
// Every status is a dated line by a named person, and the plan is told each of them once. Precedent: the referral history of Unite Us.
import { App, Button, Form, Input, Select } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { MoreActions, Nothing, Notice, Section, Status } from '../../ui/Page';
import { FormDialog, ReasonField, required } from '../billing/shared';
import { act } from '../cards/data';
import type { PlanDuty, PlanLine } from '../clinical/referrals/data';
import { PlanDialog, PlanSteps, type PlanAsk } from '../clinical/referrals/PlanContact';
import { ROUTES } from '../planforms/api';
import { ProofFields, ProofLink, type ProofFile } from '../planforms/ProofFields';

export interface Suggested { status: string; on: string; closure_reason: string | null; why: string; choose?: string[]; /** More than one status fits: the person picks one. */ statuses?: string[]; key?: string }
interface Entry { id: string; status: string; on_date: string; closure_reason: string | null; note: string | null; source: 'agency' | 'plan'; by_name: string; corrects_id: string | null; correction_reason: string | null; reported_file_id: string | null; reported_file: string | null; reported_via: string | null; reported_ref: string | null; reported_doc: string | null; reported_by: string | null; reported_on: string | null; replaced: boolean }
interface Tracked {
  tracked: true; entries: Entry[]; tell: { by_hand: boolean; route: string | null }; decision: { needed: boolean; on: string | null; denied: boolean; number: string | null }; suggestion: Suggested | null; closed: boolean; may_edit: boolean; first_service: string | null;
  authorizations: Array<{ id: string; number: string; type: string; status: string; decision_on: string | null; start_date: string | null; end_date: string | null }>; next: Array<{ id: string; number: string }>; may_create: boolean; lines: PlanLine[]; duties: PlanDuty[]; calendar_confirmed: boolean; stale_since: string | null;
}
export const useLoopLabels = () => { const { option } = useMeta(); return { status: (v: string) => option('referral_loop_status', v)?.label ?? v, reason: (v: string) => (option('referral_loop_closure', v)?.label ?? v).replace(/^\d\s/, '') }; };

/** Records a status, or corrects the latest one. */
export function StatusDialog({ referralId, preset, correct, service, onClose, onSaved }: { referralId: string; preset?: Suggested | null; correct?: Entry | null; /** The first billable service on file, when it is known. */ service?: string | null; onClose: () => void; onSaved: () => void }) {
  const { picklist } = useMeta(); const { message } = App.useApp(); const statuses = (picklist('referral_loop_status')?.options ?? []).map((o) => ({ value: o.value, label: o.label })); const reasons = (picklist('referral_loop_closure')?.options ?? []).filter((o) => o.value !== '7' && (!preset?.choose || preset.choose.includes(o.value))).map((o) => ({ value: o.value, label: o.label }));
  const save = async (v: { status: string; on: string; closure_reason?: string; note?: string; reason?: string }) => {
    const closure_reason = ['loop_closed', 'declined'].includes(v.status) ? v.closure_reason ?? null : null;
    const r = await act<{ warnings: string[] }>(correct ? 'correct_referral_status' : 'record_referral_status', correct ? { entry_id: correct.id, status: v.status, on: v.on, closure_reason, reason: v.reason } : { referral_id: referralId, status: v.status, on: v.on, closure_reason, note: v.note?.trim() || null });
    onSaved(); if (r.warnings.length) message.warning(r.warnings.join(' ')); else message.success(correct ? 'Status corrected' : 'Status recorded');
  };
  return (
    <FormDialog title={correct ? 'Correct status' : 'Record status'} ok={correct ? 'Save correction' : 'Record status'} about={preset?.why} onClose={onClose} onSave={save}
      initial={correct ? { status: correct.status, on: correct.on_date, closure_reason: correct.closure_reason ?? undefined } : { status: preset?.statuses ? undefined : preset?.status, on: preset?.on ?? agencyToday(), closure_reason: preset?.closure_reason ?? undefined }}>
      <Form.Item name="status" label="Status" rules={[required('Status')]}>{preset?.statuses ? <Choose options={statuses.filter((o) => preset.statuses!.includes(o.value))} /> : <Select placeholder="Select" options={statuses} />}</Form.Item>
      <Form.Item name="on" label="Date of status" rules={[required('Date of status')]}><DateInput what="Date of status" max="today" /></Form.Item>
      <Form.Item noStyle dependencies={['status', 'closure_reason']}>{(f) => { const s = f.getFieldValue('status') as string; if (s !== 'loop_closed' && s !== 'declined') return null; return <Form.Item name="closure_reason" label="Closure reason" rules={s === 'loop_closed' ? [required('Closure reason')] : undefined}
        extra={f.getFieldValue('closure_reason') === '1' ? `The first billable service other than outreach. ${service ? `One is on file for ${formatDate(service)}.` : service === null ? 'None is on file yet.' : ''}` : undefined}><Select placeholder="Select" allowClear options={reasons} /></Form.Item>; }}</Form.Item>
      {correct ? <ReasonField label="Reason for correction" /> : <Form.Item name="note" label="Comments for staff"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>}
    </FormDialog>
  );
}

/** How staff told the plan, for a plan that takes no return file. */
function ToldDialog({ referralId, entries, route, onClose, onSaved }: { referralId: string; entries: Entry[]; route: string | null; onClose: () => void; onSaved: () => void }) {
  const label = useLoopLabels();
  return (
    <FormDialog<{ entry_ids: string[]; via: string; on: string; reference?: string; proof?: ProofFile }> title="Record how the plan was told" ok="Record as sent" initial={{ entry_ids: entries.map((e) => e.id), via: route ?? undefined, on: agencyToday() }} onClose={onClose}
      onSave={async (v) => { await act('record_referral_status_told', { entry_ids: v.entry_ids, via: v.via, on: v.on, reference: v.reference ?? null, document_id: v.proof?.id ?? null }); onSaved(); }}>
      <Form.Item name="entry_ids" label="Status" rules={[{ required: true, message: 'Status is required.' }]}><Select mode="multiple" options={entries.map((e) => ({ value: e.id, label: `${label.status(e.status)}, ${formatDate(e.on_date)}` }))} /></Form.Item>
      <Form.Item name="via" label="Sent by" rules={[required('Sent by')]}><Select placeholder="Select" options={ROUTES} /></Form.Item>
      <ProofFields object="referral" record={referralId} />
      <Form.Item name="on" label="Date sent" rules={[required('Date sent')]}><DateInput what="Date sent" max="today" /></Form.Item>
    </FormDialog>
  );
}

type Dialog = 'told' | 'again' | { preset?: Suggested | null; correct?: Entry } | { dismiss: Suggested } | { plan: PlanAsk };
export function StatusHistory({ referralId, memberId }: { referralId: string; memberId: string | null }) {
  const client = useQueryClient(); const label = useLoopLabels(); const { option } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const [dialog, setDialog] = useState<Dialog | null>(null); const close = () => setDialog(null);
  const q = useQuery({ queryKey: ['intake', 'loop', referralId], queryFn: () => act<{ tracked: false } | Tracked>('get_referral_loop', { referral_id: referralId }) }); const refresh = () => { void client.invalidateQueries({ queryKey: ['intake'] }); };
  if (q.error) return <Section title="Referral status"><Nothing title="The status history did not load" action={<Button onClick={() => void q.refetch()}>Try again</Button>} /></Section>;
  const d = q.data; if (!d || !d.tracked) return null; const s = d.may_edit ? d.suggestion : null; const last = d.entries.filter((e) => !e.replaced).at(-1); const waiting = d.decision.needed && !d.decision.on;
  const untold = d.tell.by_hand ? d.entries.filter((e) => !e.replaced && e.source === 'agency' && !e.reported_via && !e.reported_file_id) : []; const steps = d.duties.length > 0 || d.lines.length > 0 || d.may_edit;
  const told = (e: Entry) => (e.reported_file ? <Link to={`/exchange/files/${e.reported_file_id}`}>In {e.reported_file}</Link> : e.reported_via ? <Status tone="good">{`${formatDate(e.reported_on)} notified`}</Status> : e.source === 'plan' || e.replaced ? null : <Status tone={d.tell.by_hand ? 'warn' : 'none'}>{d.tell.by_hand ? 'Plan not notified' : 'For the next file'}</Status>);
  return (
    <>
      <Section title="Referral status" count={d.entries.length} extra={d.may_edit && <span className="bl-row">{untold.length > 0 && <Button data-saves onClick={() => setDialog('told')}>Record as notified</Button>}{!d.closed && !waiting && <Button data-saves onClick={() => setDialog({})}>Record status</Button>}{d.closed && d.may_create && d.next.length === 0 && <Button onClick={() => setDialog('again')}>New linked referral</Button>}</span>}>
        <Notice of={[
          waiting && { tone: 'info', title: 'The plan has not decided the authorization', why: 'A status can be recorded on or after the decision date.', action: d.may_edit && <Button data-saves size="small" onClick={() => setDialog({ plan: 'answer' })}>Record decision</Button> },
          d.stale_since && !d.closed && { tone: 'warn', title: 'No status for too long', why: last ? `Last status: ${formatDate(last.on_date)}.` : 'None was recorded since the referral came.' },
          s && { tone: 'info', title: s.statuses ? 'Choose the next status' : `Suggested: ${label.status(s.status)}${s.closure_reason ? `, ${label.reason(s.closure_reason)}` : ''}, ${formatDate(s.on)}`, why: s.why, action: <span className="bl-row"><Button size="small" onClick={() => setDialog({ dismiss: s })}>Dismiss</Button><Button size="small" onClick={() => setDialog({ preset: s })}>{s.choose ? 'Choose reason' : s.statuses ? 'Choose status' : 'Review'}</Button></span> },
        ]} />
        {d.entries.length === 0 ? (waiting || s || d.stale_since ? null : <Nothing title="No status recorded" />) : <ul className="cr-lines">{[...d.entries].reverse().map((e) => (
          <li key={e.id} className={e.replaced ? 'is-replaced' : undefined}>
            <div><b>{label.status(e.status)}</b><small>{[e.closure_reason && label.reason(e.closure_reason), e.note, e.source === 'plan' ? 'Set by the plan' : e.by_name, e.correction_reason && `Correction: ${e.correction_reason}`, e.reported_via && [ROUTES.find((r) => r.value === e.reported_via)?.label, e.reported_ref, e.reported_by].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}</small></div>
            <span className="cr-when">{formatDate(e.on_date)}</span>{e.replaced ? <Status tone="none">Corrected</Status> : told(e)}{e.reported_doc && <ProofLink id={e.reported_doc} />}
            {e.id === last?.id && e.source === 'agency' && !e.reported_file_id && !e.reported_via && d.may_edit && <MoreActions label={`Actions for ${label.status(e.status)}`} items={[{ key: 'c', label: 'Correct', onClick: () => setDialog({ correct: e }) }]} />}
          </li>
        ))}</ul>}
        {d.next.length > 0 && <p className="cr-source">Referred again: {d.next.map((n, i) => <span key={n.id}>{i > 0 && ', '}<Link to={`/referrals/${n.id}`}>{n.number}</Link></span>)}</p>}
        {d.authorizations.length > 0 && <><h3 className="cr-sub">Authorizations</h3><ul className="cr-lines">{d.authorizations.map((a) => <li key={a.id}><div><b><Link to={`/o/authorization/${a.id}`}>{a.number}</Link></b><small>{option('auth_type', a.type)?.label ?? a.type}. {a.start_date ? `${formatDate(a.start_date)} to ${a.end_date ? formatDate(a.end_date) : 'no end date'}` : 'No dates'}</small></div><span className="cr-when">{a.decision_on ? `Decided ${formatDate(a.decision_on)}` : ['approved', 'denied'].includes(a.status) ? 'No decision date' : 'No decision'}</span><Status tone={a.status === 'approved' ? 'good' : a.status === 'denied' ? 'bad' : 'none'}>{option('auth_status', a.status)?.label ?? a.status}</Status></li>)}</ul></>}
        {memberId && waiting && d.authorizations.length === 0 && <p className="cr-source"><Link to={`/o/member/${memberId}?tab=case#authorization`}>Authorizations of the member</Link></p>}
      </Section>
      {steps && <PlanSteps duties={d.duties} lines={d.lines} confirmed={d.calendar_confirmed} onAsk={d.may_edit ? (plan) => setDialog({ plan }) : undefined} />}
      {dialog === 'told' && <ToldDialog referralId={referralId} entries={untold} route={d.tell.route} onClose={close} onSaved={refresh} />}
      {dialog === 'again' && <FormDialog<{ reason: string }> title="New linked referral" ok="Create referral" about="The closed referral stays as it is. The new one starts with the same person and referrer." onClose={close} onSave={async (v) => { const r = await act<{ referral_id: string }>('create_linked_referral', { referral_id: referralId, reason: v.reason.trim() }); refresh(); navigate(`/referrals/${r.referral_id}`); }}><ReasonField label="Reason for referral" /></FormDialog>}
      {typeof dialog === 'object' && dialog && 'dismiss' in dialog && <FormDialog<{ reason: string }> title="Dismiss suggestion" ok="Dismiss" onClose={close} onSave={async (v) => { await act('dismiss_referral_suggestion', { referral_id: referralId, key: dialog.dismiss.key, reason: v.reason.trim() }); refresh(); message.success('Suggestion dismissed'); }}><ReasonField /></FormDialog>}
      {typeof dialog === 'object' && dialog && 'plan' in dialog && <PlanDialog ask={dialog.plan} object="referral" id={referralId} onClose={close} onSaved={refresh} />}
      {typeof dialog === 'object' && dialog && !('dismiss' in dialog) && !('plan' in dialog) && <StatusDialog referralId={referralId} preset={dialog.preset} correct={dialog.correct} service={d.first_service} onClose={close} onSaved={refresh} />}
    </>
  );
}
