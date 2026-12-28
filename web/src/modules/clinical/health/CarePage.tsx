// One transition of care, or one pregnancy, worked from the first notice to a reviewed closing. Precedent: PointClickCare Care
// Transitions and Epic Compass Rose: the deadlines first, then the contact log, then what the member needs, with the steps on the right.
import { LeftOut } from '../../../platform/LeftOut';
import { TextDraft } from '../../ai/Drafts';
import { MedicineBoxOutlined, SwapOutlined, UserSwitchOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, Modal, Select, Space, Tooltip, Typography } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { act } from '../../cards/data';
import type { OpenStep } from '../../compliance/types';
import { CaseFrame, Side, StatusTag } from '../../foster/CaseFrame';
import { cPost, errorText, useClinical } from '../api';
import { ReconcileModal } from '../chart/Reconcile';
import { Notice, Section, Status, type Tone } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { MemberLink, usePickLabel } from '../shared';
import { CaseDecision } from '../../programs/case/Decisions';
import { ClockTag, type Clock } from './clocks';

type Kind = 'transition_event' | 'pregnancy';
interface Contact { id: string; purpose: 'member' | 'visit'; outcome: string; method: string | null; on: string; booked_for: string | null; provider_name: string | null; provider_role: string | null; staff: string | null; details: string | null; note_id: string | null; entered_in_error: boolean | null; error_reason: string | null }
interface Line { key: string; status: string; detail: string | null; on: string; by: string; referral_id?: string | null }
interface Support { key: string; label: string; line: Line | null }
interface CareDetail {
  record: RecordRow; steps: OpenStep[]; can_edit: boolean; contacts: Contact[]; notes: Array<{ id: string; number: string; on: string; method: string; author: string | null }>; source: string; qualifies: boolean; path: string; clocks: Clock[];
  notice: { due: string; done: string | null; late: boolean } | null; supports: Support[]; open_points: string[]; related: Array<{ id: string; number: string; type: string; on: string | null; status: string | null }>; pregnancy: { id: string; number: string } | null; third_trimester: string | null;
}
interface Guide {
  endsEcm: boolean; information: string[]; tasks: Array<{ id: string; subject: string; status: string; due_date: string | null; assignee: string | null }>;
  acknowledgment: { hours: number; due_at: string | null; acknowledged_at: string | null; late: boolean; escalated_at: string | null }; carePlan: { id: string; number: string; version: number } | null; episodeId: string | null; canTakeOver: boolean;
}
const STATUS = [{ value: 'needed', label: 'Needed' }, { value: 'offered', label: 'Offered' }, { value: 'arranged', label: 'Referred or arranged' }, { value: 'received', label: 'Received' }, { value: 'declined', label: 'Declined' }, { value: 'unavailable', label: 'Unavailable' }, { value: 'alternative', label: 'Alternative' }, { value: 'not_needed', label: 'Not needed' }];
const TONE: Record<string, Tone> = { needed: 'warn', arranged: 'info', received: 'good' };
/** A date that never breaks over two lines. */
const whole = (v: unknown) => formatDate(String(v)).replace(/ /g, '\u00a0');
const BASE = { transition_event: 'transitions', pregnancy: 'pregnancies' } as const;

const Part = ({ title, extra, children }: { title: string; extra?: ReactNode; children: ReactNode }) => <Section title={title} extra={extra}>{children}</Section>;

function SupportForm({ kind, id, support, onClose, onSaved }: { kind: Kind; id: string; support: Support; onClose: () => void; onSaved: () => void }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const status = Form.useWatch('status', form);
  const save = async (v: { status: string; detail?: string }) => { setBusy(true); setProblem(null); try { await act('update_transition_support', { record_type: kind, record_id: id, support: support.key, ...v }); onSaved(); onClose(); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  return (
    <Modal open title={support.label} okText="Save" okButtonProps={{ loading: busy }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ status: support.line?.status, detail: support.line?.detail ?? undefined }} onFinish={(v) => void save(v as { status: string; detail?: string })}>
        <Form.Item name="status" label="Status" rules={[{ required: true, message: 'Status is required.' }]}><Select placeholder="Select" options={STATUS} /></Form.Item>
        <Form.Item name="detail" label="Details" rules={[{ required: ['received', 'unavailable', 'alternative'].includes(String(status)), message: 'Details is required.' }]}><Input.TextArea rows={3} maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}

function CarePage({ kind }: { kind: Kind }) {
  const phone = useSize() === 'phone'; const { message, modal } = App.useApp(); const { can, personName } = useMeta(); const pickLabel = usePickLabel(); const client = useQueryClient();
  const [support, setSupport] = useState<Support | null>(null); const [recon, setRecon] = useState<RecordRow | null>(null); const stay = kind === 'transition_event';
  const { id: pageId } = useParams(); const guide = useClinical<Guide>(['transition-guide', pageId], stay && pageId ? `/transitions/${pageId}/guide` : null); const g = guide.data;
  const area = { path: (id: string) => `/api/clinical/${BASE[kind]}/${id}/case`, home: '/clinical/hospital-follow-ups', homeName: 'transitions of care' };
  const reload = () => { void client.invalidateQueries(); };
  const run = async (work: () => Promise<unknown>, said: string) => { try { await work(); void message.success(said); reload(); } catch (e) { void message.error(errorText(e)); } };
  const wrong = (c: Contact) => { let reason = ''; modal.confirm({ title: 'Mark as entered in error?', content: <><p>The entry stays in the log and no longer counts toward a deadline.</p><Input aria-label="Reason" placeholder="Reason" maxLength={500} onChange={(e) => { reason = e.target.value; }} /></>, okText: 'Mark as entered in error', onOk: async () => { try { await act('correct_transition_contact', { contact_id: c.id, reason }); reload(); } catch (e) { void message.error(errorText(e)); throw e; } } }); };

  return <CaseFrame<CareDetail> object={kind} area={area} back={stay ? '/clinical/hospital-follow-ups' : '/clinical/hospital-follow-ups?tab=pregnancies'}>{(d, step) => {
    const r = d.record; const late = d.clocks.filter((c) => c.state === 'late' && c.key !== 'support' && !c.done); const s = (k: string) => (r[k] ? String(r[k]) : '');
    const labels = (r._labels ?? {}) as Record<string, string>; const closed = r.status === 'closed'; const later = d.related.filter((x) => stay || ['hospital_admission', 'psychiatric_admission', 'snf', 'residential_treatment', 'ed_visit'].includes(x.type));
    // What is on record in full; what is not is one line, so that an empty part stays small.
    const facts = (list: Array<[string, ReactNode]>) => { const on = list.filter(([, value]) => Boolean(value)); const off = list.filter(([, value]) => !value).map(([label]) => label);
      return <>{on.length > 0 && <dl className="cp-side l-grid l-g12 l-m0 cls-facts">{on.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}{off.length > 0 && <p className={on.length ? 'l-quiet l-m0 ss-gap-top' : 'l-quiet l-m0'}>{on.length ? `Not recorded: ${off.join(', ')}` : 'Not recorded yet'}</p>}</>; };
    // A deadline that has passed says what has not happened, and the button beside it is the step that puts it right.
    const missed = (c: Clock) => ({ start: 'Support has not started', contact: stay ? 'Nobody has talked with the member' : 'Nobody has talked with the member since the pregnancy ended', plan: 'The plan has not been notified' } as Record<string, string>)[c.key] ?? `${c.label}: overdue`;
    const right = (c: Clock) => (c.key === 'start' && !r.screened_on ? null : step(c.key)); const first = (c: Clock) => (c.key === 'start' && !r.screened_on ? '. Screen the support level first.' : '');
    const answer = (v: unknown) => (v ? pickLabel('yes_no_unknown', v) : null);
    const by = (on: string, who: string) => (on ? `${formatDate(on)}${who ? `, ${who}` : ''}` : null);
    return {
      // Whose it is and what kind, as on a visit and a note: “Walter Greene’s hospital stay”. The place and its days stand in the line under it.
      title: ((kindOf: string) => (labels.member_id ? `${labels.member_id}’s ${kindOf.charAt(0).toLowerCase()}${kindOf.slice(1)}` : kindOf))(stay ? pickLabel('transition_type', r.type) || 'Transition' : 'Pregnancy support'),
      named: true, sub: stay ? [s('facility') || s('facility_name'), r.admit_date ? `${r.discharge_date && String(r.admit_date).slice(0, 4) === String(r.discharge_date).slice(0, 4) ? whole(r.admit_date).replace(/,.*$/, '') : whole(r.admit_date)}${r.discharge_date ? ` to ${whole(r.discharge_date)}` : ''}` : ''].filter(Boolean).join(', ') || undefined : undefined,
      actions: [
        ...(stay && g?.canTakeOver && !closed ? [{ key: 'take', icon: <UserSwitchOutlined />, label: 'Take over', onClick: () => void run(() => cPost(`/transitions/${r.id}/take-over`), 'You’re assigned to this transition') }] : []),
        ...(stay && d.can_edit && can('medication_reconciliation.create') && r.discharge_date ? [{ key: 'recon', icon: <SwapOutlined />, label: 'Reconcile medications', onClick: () => void cPost<{ reconciliation: RecordRow }>('/medication-reconciliations', { memberId: r.member_id, transitionEventId: r.id }).then((x) => setRecon(x.reconciliation)).catch((e: unknown) => message.error(errorText(e))) }] : []),
      ],
      banner: <>
        {r.status !== 'closed' && <Notice of={[...late.map((c) => ({ tone: 'warn' as const, title: missed(c), why: `Was due ${formatDate(c.due)}${first(c)}`, action: right(c) })), stay && g?.acknowledgment.late && !g.acknowledgment.acknowledged_at && { tone: 'warn', title: 'Nobody has acknowledged this transition', why: g.acknowledgment.due_at ? `Was due ${formatDateTime(g.acknowledgment.due_at)}` : undefined, action: step('acknowledge') }]} />}
        {stay && !closed && <TextDraft kind="stay" record={{ type: 'transition_event', id: String(r.id) }} />}
        {stay && <CaseDecision transition={r} facts={closed ? undefined : g?.information} />}
        {!stay && Boolean(r.rescreen_due) && Boolean(r.screened_on) && !closed && <Notice of={[{ tone: 'warn', title: 'Screen again', why: s('rescreen_why') }]} />}
      </>,
      tabs: [
        { key: 'follow-up', label: 'Follow-up', children: <>
          <Part title="Deadlines" extra={step('notice')}><DataTable<Clock> rowKey="key" size="middle" opens={null} pagination={false} dataSource={closed ? d.clocks.filter((c) => c.done) : d.clocks} locale={{ emptyText: 'No deadlines' }} cards={['Due', 'Status']} scroll={{ x: 'max-content' }} columns={[
            { title: 'Deadline', render: (_, c) => <><strong>{c.label}</strong>{c.note && <div><Typography.Text type="secondary">{c.note}</Typography.Text></div>}</> }, { title: 'Due', render: (_, c) => (c.due ? formatDate(c.due) : c.key === 'plan' ? null : <span className="l-quiet">{`${phone ? 'after' : 'After'} ${stay ? 'discharge' : 'the pregnancy ends'}`}</span>) },
            ...(d.clocks.some((c) => c.done && c.key !== 'support') ? [{ title: 'Completed', render: (_: unknown, c: Clock) => (c.key === 'support' || !c.done ? null : formatDate(c.done)) }] : []), { title: 'Status', render: (_, c) => (c.due || c.done ? <ClockTag clock={c} /> : null) },
          ]} />{d.notice && <p className="ss-gap-top">Care manager notified within 24 hours of the plan: {d.notice.done ? <>{formatDateTime(d.notice.done)} <Status tone={d.notice.late ? 'warn' : 'good'}>{d.notice.late ? 'Late' : 'On time'}</Status></> : <>due {formatDateTime(d.notice.due)} {d.notice.late && <Status tone="bad">Overdue</Status>}</>}</p>}</Part>
          <Part title="Contacts and visits" extra={<Space wrap>{step('contact')}{step('visit')}</Space>}>
            {!closed && <LeftOut what="Restricted notes are not offered here as proof of a contact." />}
            {d.notes.length > 0 && !(stay ? r.follow_up_done_on : r.contact_on) && <Alert className="ss-gap-bottom" type="info" showIcon title="A signed note shows a conversation with the member" description={<ul className="cls-plain">{d.notes.map((n) => <li key={n.id}><Link to={`/notes/${n.id}`}>{n.number}</Link>, {formatDate(n.on)}{n.author ? `, ${n.author}` : ''} <Button size="small" onClick={() => void run(() => act('use_note_as_transition_contact', { record_type: kind, record_id: r.id, note_id: n.id }), 'Contact recorded from the note')}>Use as the contact</Button></li>)}</ul>} />}
            <DataTable<Contact> rowKey="id" size="middle" pagination={false} dataSource={d.contacts} opens={null} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No contacts' }} cards={[]} columns={[
              { title: 'Date', render: (_, c) => <span className={c.entered_in_error ? 'cls-struck' : undefined}>{formatDate(c.on)}</span> }, { title: 'Outcome', render: (_, c) => <Space size={4} wrap>{pickLabel('transition_contact_outcome', c.outcome)}{c.booked_for && `for ${formatDate(c.booked_for)}`}{c.entered_in_error && <Tooltip title={c.error_reason}><span><Status tone="none">Entered in error</Status></span></Tooltip>}</Space> },
              { title: 'Method', render: (_, c) => pickLabel('transition_contact_method', c.method) }, { title: 'Provider', render: (_, c) => c.provider_name }, { title: 'Staff', dataIndex: 'staff' }, { title: 'Details', render: (_, c) => (c.note_id ? <Link to={`/notes/${c.note_id}`}>{c.details}</Link> : <span className="ss-longtext">{c.details}</span>) },
              ...(d.can_edit ? [{ title: '', key: 'x', width: 80, render: (_: unknown, c: Contact) => (c.entered_in_error ? null : <Button size="small" type="link" onClick={() => wrong(c)}>Correct</Button>) }] : []),
            ]} />
          </Part>
          {stay && <Part title="Tasks"><DataTable rowKey="id" size="middle" pagination={false} dataSource={g?.tasks ?? []} loading={guide.isLoading} opens={{ to: (t) => `/tasks?task=${t.id}` }} locale={{ emptyText: 'No tasks' }} cards={['Assigned to']} scroll={{ x: 'max-content' }} columns={[{ title: 'Task', render: (_, t) => <strong>{t.subject}</strong> }, { title: 'Assigned to', render: (_, t) => t.assignee ?? 'Unassigned' }, { title: 'Due', render: (_, t) => formatDate(t.due_date) }, { title: 'Status', render: (_, t) => <StatusTag list="task_status" value={t.status} /> }]} /></Part>}
        </> },
        ...(d.qualifies ? [{ key: 'supports', label: 'Supports', children: <DataTable<Support> rowKey="key" size="middle" pagination={false} dataSource={d.supports} opens={d.can_edit ? { run: setSupport } : null} cards={['status']} scroll={{ x: 'max-content' }} columns={[
          { title: 'Support', render: (_, x) => <strong>{x.label}</strong> }, { title: 'Status', key: 'status', render: (_, x) => (x.line ? <Status tone={TONE[x.line.status] ?? 'none'}>{STATUS.find((o) => o.value === x.line!.status)?.label}</Status> : <span className="ss-empty">Not reviewed</span>) }, { title: 'Details', render: (_, x) => <span className="ss-longtext">{x.line?.detail}</span> }, { title: 'Updated', render: (_, x) => (x.line ? `${formatDate(x.line.on)}, ${x.line.by}` : '') },
        ]} /> }] : []),
        ...(stay && d.qualifies ? [{ key: 'plan', label: 'Discharge plan', children: <>
          <Part title="Discharge risk assessment" extra={step('assess', r.assessed_on ? 'Update' : 'Record')}>{facts([['Assessed', by(s('assessed_on'), r.assessed_by ? personName(String(r.assessed_by)) : '')], ['Shared with', s('assessment_shared_with')], ['Destination and support', s('destination')], ['Home safety', s('safety_barriers')], ['Medical needs', s('medical_barriers')], ['Social barriers', s('social_barriers')]])}</Part>
          <Part title="Discharge summary and plan" extra={step('plan', ['summary_requested_on', 'summary_received_on', 'plan_language', 'plan_accepted', 'plan_understood', 'pcp_sent_on', 'pcp_received_on', 'facility_sent_on', 'facility_received_on'].some((k) => r[k]) ? 'Update' : 'Record')}>{facts([['Summary requested', formatDate(r.summary_requested_on)], ['Summary received', formatDate(r.summary_received_on)], ['Language', s('plan_language')], ['Member agrees', answer(r.plan_accepted)], ['Member repeated it back (teach-back)', answer(r.plan_understood)], ['Sent to primary care', formatDate(r.pcp_sent_on)], ['Primary care confirmed', formatDate(r.pcp_received_on)], ['Sent to the next facility', formatDate(r.facility_sent_on)], ['Next facility confirmed', formatDate(r.facility_received_on)]])}</Part>
          <Part title="Medication reconciliation" >
            <ul className="cls-rows l-list">{([['By the facility at discharge', by(s('facility_med_review_on'), s('facility_med_review_by')), 'facility_meds'], ['By a licensed person after discharge', by(s('licensed_med_review_on'), s('licensed_med_review_by')), 'licensed_meds'], ...(r.medication_reconciliation_id ? [['Agency medication review', 'Complete', ''] as const] : []), ...(s('med_barriers') ? [['Problems found', s('med_barriers'), ''] as const] : [])] as Array<[string, string | null, string]>).map(([name, value, key]) => <li key={name}><span><b>{name}</b><span className="l-quiet">{value ?? 'Not recorded yet'}</span></span>{key && step(key, value ? 'Update' : 'Record')}</li>)}</ul>
          </Part>
        </> }] : []),
      ],
      open: true,
      first: d.open_points.length > 0 && { title: 'Needed before closing', body: <><ul className="cls-plain">{d.open_points.map((x) => <li key={x}>{x}</li>)}</ul>{!can('notes.cosign') && <Typography.Text type="secondary">A supervisor can close it with these items open.</Typography.Text>}</> },
      side: <>
        <Side label="Member"><MemberLink id={String(r.member_id)} name={labels.member_id} /></Side>
        {d.qualifies && <Side label={stay ? 'Risk path' : 'Support level'}>{pickLabel('care_path', d.path)}{r.screened_on ? <div><Typography.Text type="secondary">{personName(String(r.screened_by))}, {formatDate(r.screened_on)}</Typography.Text></div> : null}{Boolean(r.screen_note) && <div className="ss-longtext">{s('screen_note')}</div>}</Side>}
        {stay ? <><Side label={d.qualifies || r.type === 'ed_visit' ? 'Admission' : 'Date'}>{formatDate(r.admit_date)}</Side>{(d.qualifies || r.type === 'ed_visit' || Boolean(r.discharge_date)) && <Side label="Discharge">{formatDate(r.discharge_date)}{r.readmission ? <> <Status tone="warn">Readmission</Status></> : null}</Side>}<Side label="Source">{pickLabel('transition_source', r.source)} {s('source_detail')}</Side></>
          : <><Side label="Estimated due date">{formatDate(r.due_date)}</Side>{!r.ended_on && <Side label="Third trimester starts">{formatDate(d.third_trimester)}</Side>}<Side label="Pregnancy ended">{formatDate(r.ended_on)}</Side>{r.outcome ? <Side label="Outcome"><StatusTag list="pregnancy_outcome" value={r.outcome} /></Side> : null}<Side label="Prenatal provider">{[s('provider_name'), s('provider_phone')].filter(Boolean).join(', ')}</Side></>}
        <Side label="Lead">{r.owner_user_id ? personName(String(r.owner_user_id)) : <Status tone="warn">Unassigned</Status>}</Side><Side label="Backup">{r.backup_user_id ? personName(String(r.backup_user_id)) : null}</Side>
        {stay && g && !closed && <Side label={g.acknowledgment.acknowledged_at ? "Acknowledged" : "Acknowledgment"}>{g.acknowledgment.acknowledged_at ? formatDateTime(g.acknowledgment.acknowledged_at) : <><Status tone={g.acknowledgment.late ? 'bad' : 'warn'}>{g.acknowledgment.late ? 'Overdue' : 'Pending'}</Status> {g.acknowledgment.due_at ? `due ${formatDateTime(g.acknowledgment.due_at)}` : ''}</>}</Side>}
        {r.team_told_on ? <Side label="Care team contact given">{formatDate(r.team_told_on)}, {s('team_told_how')}</Side> : null}
        {d.pregnancy && <Side label="Pregnancy record"><Link to={`/clinical/pregnancies/${d.pregnancy.id}`}>{d.pregnancy.number}</Link></Side>}
        {g?.carePlan && <Side label="Care plan"><Link to={`/care-plans/${g.carePlan.id}`}>{g.carePlan.number}, version {g.carePlan.version}</Link></Side>}
        {later.length > 0 && <Side label="Other transitions">{later.map((x) => <div key={x.id}><Link to={`/clinical/hospital-follow-ups/${x.id}`}><MedicineBoxOutlined /> {x.number}</Link>{x.on ? `, ${formatDate(x.on)}` : ''}</div>)}</Side>}
        {closed && <Side label="Closed">{formatDate(r.closed_on)}, {personName(String(r.closed_by))}<div className="ss-longtext">{s('closing_note')}</div></Side>}
        {d.qualifies && <Side label="Source">{d.source}</Side>}
        {support && <SupportForm kind={kind} id={r.id} support={support} onClose={() => setSupport(null)} onSaved={reload} />}
        {recon && <ReconcileModal reconciliation={recon} meds={((recon.items as Array<{ medication_id: string; name: string }> | null) ?? []).map((m) => ({ id: m.medication_id, name: m.name }) as unknown as RecordRow)} onClose={() => setRecon(null)} onDone={() => { setRecon(null); reload(); }} />}
      </>,
    };
  }}</CaseFrame>;
}
export const TransitionPage = () => <CarePage kind="transition_event" />;
export const PregnancyPage = () => <CarePage kind="pregnancy" />;
