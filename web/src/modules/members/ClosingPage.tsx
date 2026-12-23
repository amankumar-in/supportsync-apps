// Closing a case (flow phase 14), one page from the graduation review to the close. Each step shows what is recorded
// and what is still missing; the order is the order the work happens in. The three reasons sit side by side, each in
// its own list with its source. Nothing here tells a plan anything, and no reason is filled in for the person.
// Precedent: discharge and case-closure checklists in case management systems (one ordered page, a second person's sign-off).
import { TextDraft } from '../ai/Drafts';
import { CheckCircleFilled, ClockCircleOutlined, CloseCircleFilled } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, Modal, Progress, Radio, Select, Skeleton, Tag, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { UserInput } from '../../platform/FieldInput';
import { dateFormats } from '../../lib/dates-input';
import { DocumentPage, useDocumentPen } from '../../ui/document/pen';
import '../../styles/members.css';

interface Closing {
  id: string; status: 'review' | 'continued' | 'in_progress' | 'awaiting_approval' | 'approved' | 'closed' | 'cancelled'; started_from: string | null;
  decision: string | null; decision_reason: string | null; decided_by_name: string | null; decided_at: string | null;
  dhcs_reason: string | null; dhcs_detail: string | null; loop_reason: string | null; reasons_by_name: string | null;
  discussed: boolean | null; discussed_on: string | null; discussion_note: string | null; no_discussion_reason: string | null;
  receiving_service: string | null; level_of_care: string | null; handoff_note: string | null;
  task_outcomes: Record<string, { action: string; reason?: string | null; by: string }>; referral_outcomes: Record<string, { action: string; reason?: string | null; by: string }>;
  end_date: string | null; short_notice_reason: string | null; review_status: string | null; review_requested_by: string | null; reviewed_by_name: string | null; reviewed_at: string | null; review_comment: string | null;
  plan_response: string | null; plan_response_on: string | null; plan_response_source: string | null; plan_response_note: string | null; plan_response_by_name: string | null; no_response_reason: string | null;
  closed_at: string | null; closed_by_name: string | null;
}
interface View {
  episode: { id: string; number: string; stage: string; member_id: string; closed_on: string | null; enrolled_on: string | null; closure_reason: string | null };
  closing: Closing | null; history: Array<{ id: string; status: string; decision: string | null; decision_reason: string | null; decided_by_name: string | null; decided_at: string | null }>;
  reasons: { dhcs: Array<{ code: string; label: string; safety?: boolean }>; dhcsSource: string; loop: Array<{ code: string; label: string }>; loopSource: string; loopOpen: boolean; suggestedLoop: string | null; formNote: string };
  /** Facts on file that the chosen reason does not match. */
  contradictions: string[];
  goals: { total: number; met: number; list: Array<{ id: string; goal: string; status: string; progress_pct: number | null }> };
  outreach: { attempts: number; required: number | null; last: string | null } | null;
  work: { tasks: Array<{ id: string; subject: string; due_date: string | null; assignee: string | null }>; referrals: Array<{ id: string; number: string; service: string | null; organization: string | null }>; loopOpen: boolean; memberTodos: number };
  form: { required: boolean; plan: string | null; form: { id: string; number: string; form_title: string; status: string; sent_reference: string | null } | null; sentOn: string | null; path: string };
  notice: { days: number; send_by: string | null; lead: number | null; short: boolean; state: 'no_end_date' | 'waiting' | 'late' | 'sent_in_time' | 'sent_short' };
  gaps: { forApproval: string[]; forClose: string[] }; can: { edit: boolean; review: boolean }; today: string;
}
type Dialog = null | { kind: 'decide'; decision: 'continue' | 'discontinue' } | { kind: 'task'; id: string; subject: string; action: 'reassign' | 'cancel' } | { kind: 'referral'; id: string; label: string; action: 'close' | 'hand_over' } | { kind: 'approve' } | { kind: 'return' } | { kind: 'cancel' };

function Step({ n, title, state, children }: { n: number; title: string; state: 'done' | 'todo' | 'waiting' | 'off'; children: ReactNode }) {
  return (
    <section className={`cz-step is-${state}`} aria-label={title}>
      <header>
        {state === 'done' ? <CheckCircleFilled className="cs-yes" /> : state === 'waiting' ? <ClockCircleOutlined className="cs-maybe" /> : state === 'todo' ? <CloseCircleFilled className="cs-no" /> : <ClockCircleOutlined className="cz-num" />}
        <Typography.Title level={5}>{n}. {title}</Typography.Title>
      </header>
      <div className="cz-body">{children}</div>
    </section>
  );
}

export function ClosingPage() {
  const { episodeId } = useParams();
  const { message } = App.useApp();
  const { option, meta } = useMeta();
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['closing', episodeId], queryFn: () => api<View>(`/api/episodes/${episodeId}/closing`), enabled: Boolean(episodeId) });
  const member = useQuery({ queryKey: ['closing-member', q.data?.episode.member_id], queryFn: () => api<{ _name?: string }>(`/api/o/member/${q.data!.episode.member_id}`), enabled: Boolean(q.data?.episode.member_id) });
  const pen = useDocumentPen('case_closing', q.data?.closing?.id ?? '', Boolean(q.data?.can.edit && ['in_progress', 'approved'].includes(q.data.closing?.status ?? '')), q.refetch, null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [pick, setPick] = useState<string | null>(null);
  const [reasonForm] = Form.useForm(); const [talkForm] = Form.useForm(); const [handForm] = Form.useForm(); const [planForm] = Form.useForm();
  const talked = Form.useWatch('discussed', talkForm);
  const dhcsPick = Form.useWatch('dhcsReason', reasonForm);

  const run = async (key: string, work: () => Promise<unknown>, said: string) => {
    setBusy(key); setProblem(null);
    try { await work(); void message.success(said); setDialog(null); setText(''); setPick(null); await Promise.all([client.invalidateQueries({ queryKey: ['closing', episodeId] }), client.invalidateQueries({ queryKey: ['case'] })]); }
    catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); }
    finally { setBusy(null); }
  };
  const open = (next: Dialog) => { setProblem(null); setText(''); setPick(null); setDialog(next); };

  if (q.isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 12 }} /></div>;
  if (q.error || !q.data) return <div className="ss-page"><Alert type="error" showIcon title="Closing could not be loaded." description={(q.error as Error | null)?.message} /></div>;
  const d = q.data; const c = d.closing;
  const at = (path: string) => `/api/closings/${c!.id}/${path}`;
  const live = c && ['in_progress', 'approved', 'awaiting_approval'].includes(c.status);
  const locked = pen.reading || !d.can.edit || !c || c.status !== 'in_progress' && c.status !== 'approved';
  const dhcsLabel = (code: string | null) => (code ? `${code} ${d.reasons.dhcs.find((r) => r.code === code)?.label ?? ''}` : '');
  const loopLabel = (code: string | null) => (code ? `${code} ${d.reasons.loop.find((r) => r.code === code)?.label ?? ''}` : '');
  const suggested = d.reasons.dhcs.find((r) => r.code === (dhcsPick ?? c?.dhcs_reason)) ? d.reasons.suggestedLoop : null;
  const tasksLeft = d.work.tasks.filter((t) => !c?.task_outcomes[t.id]);
  const referralsLeft = d.work.referrals.filter((r) => !c?.referral_outcomes[r.id]);
  const formSent = Boolean(d.form.form && ['sent', 'acknowledged'].includes(d.form.form.status));
  const memberName = member.data?._name ?? 'Member';
  // Before enrollment there are no services to graduate from: the case is simply closed.
  const enrolled = Boolean(d.episode.enrolled_on);
  const reviewTitle = enrolled ? 'Graduation review' : 'Closing decision';

  return (
    <DocumentPage pen={pen} me={meta.user.id}><div className="ss-page cz">
      <header className="cz-head">
        <div>
          <Typography.Text type="secondary"><Link to={`/o/member/${d.episode.member_id}`}>{memberName}</Link> · case {d.episode.number}</Typography.Text>
          <Typography.Title level={3}>Case closing <Tag variant="filled" color={option('episode_stage', d.episode.stage)?.color ?? 'default'}>{option('episode_stage', d.episode.stage)?.label ?? d.episode.stage}</Tag></Typography.Title>
        </div>
        {live && d.can.edit && <Button danger type="text" onClick={() => open({ kind: 'cancel' })}>Stop closing</Button>}
      </header>
      {problem && !dialog && <Alert className="ss-gap-bottom" type="error" showIcon closable onClose={() => setProblem(null)} title={problem} />}
      {c?.status === 'closed' && <Alert className="ss-gap-bottom" type="success" showIcon title={`Closed ${formatDate(d.episode.closed_on)}: ${dhcsLabel(c.dhcs_reason)}`} description={`Closed by ${c.closed_by_name ?? 'Unknown'}${c.closed_at ? ` ${formatDateTime(c.closed_at)}` : ''}. Record is read-only.`} />}

      <Step n={1} title={reviewTitle} state={!c || c.status === 'review' ? 'todo' : c.status === 'continued' || c.status === 'cancelled' ? 'off' : 'done'}>
        <div className="cz-evidence">
          {enrolled && <div>
            <Typography.Text strong>Goals</Typography.Text>
            {d.goals.total === 0 ? <Typography.Paragraph type="secondary">No approved care plan goals.</Typography.Paragraph> : (
              <>
                <Typography.Paragraph className="cs-auth-detail">{d.goals.met} of {d.goals.total} met</Typography.Paragraph>
                <ul className="cs-renew-goals">{d.goals.list.map((g) => <li key={g.id}><span className="cs-renew-goal">{g.goal}</span><Tag variant="filled" color={option('goal_status', g.status)?.color ?? 'default'}>{option('goal_status', g.status)?.label ?? g.status}</Tag><Progress className="cs-renew-bar" percent={Math.round(g.progress_pct ?? 0)} size="small" /></li>)}</ul>
              </>
            )}
          </div>}
          <div>
            <Typography.Text strong>Outreach</Typography.Text>
            <Typography.Paragraph className="cs-auth-detail">{d.outreach ? `${d.outreach.attempts} outreach ${d.outreach.attempts === 1 ? 'attempt' : 'attempts'}${d.outreach.required ? ` (minimum ${d.outreach.required})` : ''}. Last contact ${d.outreach.last ? formatDate(d.outreach.last) : 'none'}.` : 'No outreach attempts.'}</Typography.Paragraph>
            <Link to={`/o/member/${d.episode.member_id}?contact=1`}>Log outreach attempt</Link>
          </div>
        </div>
        {c && c.decision && <p className="cs-renew-said"><Tag variant="filled" color={c.decision === 'continue' ? 'green' : 'gold'}>{c.decision === 'continue' ? (enrolled ? 'Continue ECM' : 'Keep open') : enrolled ? 'Discontinue' : 'Close case'}</Tag> {c.decided_by_name}{c.decided_at ? `, ${formatDateTime(c.decided_at)}` : ''}. {c.decision_reason}</p>}
        {c?.started_from && c.status === 'review' && <Typography.Paragraph type="secondary">Started from: {c.started_from}.</Typography.Paragraph>}
        {d.can.edit && d.episode.stage !== 'closed' && (!c || ['continued', 'cancelled'].includes(c.status)) && <div className="cs-auth-actions"><Button type="primary" loading={busy === 'start'} onClick={() => void run('start', () => api(`/api/episodes/${episodeId}/closing`, { json: {} }), 'Review started')}>{enrolled ? 'Start graduation review' : 'Start closing'}</Button></div>}
        {d.can.edit && c?.status === 'review' && <div className="cs-auth-actions"><Button onClick={() => open({ kind: 'decide', decision: 'continue' })}>{enrolled ? 'Continue ECM' : 'Keep case open'}</Button><Button type="primary" onClick={() => open({ kind: 'decide', decision: 'discontinue' })}>{enrolled ? 'Discontinue ECM' : 'Close case'}</Button></div>}
        {d.history.length > 0 && <details className="cs-auth-history"><summary>Review history ({d.history.length})</summary><ul className="cs-auth-list">{d.history.map((h) => <li key={h.id}><span>{h.decision === 'continue' ? 'Continued' : h.status === 'cancelled' ? 'Stopped' : h.status === 'closed' ? 'Closed' : h.status}{h.decided_at ? ` · ${formatDate(h.decided_at)}` : ''}{h.decided_by_name ? ` · ${h.decided_by_name}` : ''}<Typography.Text type="secondary" className="cs-auth-detail">{h.decision_reason}</Typography.Text></span></li>)}</ul></details>}
      </Step>

      {c && !['review', 'continued', 'cancelled'].includes(c.status) && (
        <>
          <Step n={2} title="Closing reasons" state={c.dhcs_reason && (!d.reasons.loopOpen || c.loop_reason) ? 'done' : 'todo'}>
            <Form form={reasonForm} layout="vertical" disabled={locked} initialValues={{ dhcsReason: c.dhcs_reason ?? undefined, detail: c.dhcs_detail ?? '', loopReason: c.loop_reason ?? undefined }}
              onFinish={(v: { dhcsReason: string; detail?: string; loopReason?: string }) => void run('reasons', () => api(at('reasons'), { json: { dhcsReason: v.dhcsReason, detail: v.detail || null, loopReason: v.loopReason ?? null } }), 'Reasons saved')}>
              <div className="cz-three">
                <div>
                  <Form.Item name="dhcsReason" label="State reason" rules={[{ required: true, message: 'State reason is required.' }]} extra={d.reasons.dhcsSource}>
                    <Select showSearch optionFilterProp="label" options={d.reasons.dhcs.map((r) => ({ value: r.code, label: `${r.code} ${r.label}` }))} />
                  </Form.Item>
                  {d.contradictions.length > 0 && <Alert className="ss-gap-bottom" type="warning" showIcon title="The record does not match this reason" description={<ul className="cs-auth-list">{d.contradictions.map((x) => <li key={x}>{x}</li>)}</ul>} />}
                  <Form.Item name="detail" label="Details" extra={d.contradictions.length ? 'Explanation required.' : 'Required for Other.'}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>
                </div>
                <div>
                  {d.reasons.loopOpen ? (
                    <>
                      <Form.Item name="loopReason" label="Closed-loop referral reason" rules={[{ required: true, message: 'Closed-loop referral reason is required.' }]} extra={d.reasons.loopSource}>
                        <Select options={d.reasons.loop.map((r) => ({ value: r.code, label: `${r.code} ${r.label}` }))} />
                      </Form.Item>
                      {suggested && !locked && <Typography.Paragraph type="secondary" className="cs-auth-detail">Suggested: {loopLabel(suggested)}. <Button type="link" size="small" onClick={() => reasonForm.setFieldValue('loopReason', suggested)}>Use</Button></Typography.Paragraph>}
                    </>
                  ) : <><Typography.Text strong>Closed-loop referral reason</Typography.Text><Typography.Paragraph type="secondary">Loop already closed.</Typography.Paragraph></>}
                </div>
                <div>
                  <Typography.Text strong>{d.form.plan ?? 'Plan'} form</Typography.Text>
                  <Typography.Paragraph type="secondary">{d.reasons.formNote}</Typography.Paragraph>
                  {d.form.required ? <Link to={d.form.path}>Open discontinuation form</Link> : <Typography.Text type="secondary">No discontinuation form for this plan.</Typography.Text>}
                </div>
              </div>
              {d.reasons.dhcs.find((r) => r.code === (dhcsPick ?? c.dhcs_reason))?.safety && <Alert className="ss-gap-bottom" type="warning" showIcon title="Safety closure" description="A supervisor must review before the case closes." />}
              {!locked && <Button htmlType="submit" loading={busy === 'reasons'}>Save</Button>}
            </Form>
          </Step>

          <Step n={3} title="Member discussion" state={c.discussed === true || c.no_discussion_reason ? 'done' : 'todo'}>
            <Form form={talkForm} layout="vertical" disabled={locked} initialValues={{ discussed: c.discussed ?? undefined, on: c.discussed_on ? dayjs(c.discussed_on) : undefined, note: c.discussion_note ?? '', whyNot: c.no_discussion_reason ?? '' }}
              onFinish={(v: { discussed: boolean; on?: dayjs.Dayjs; note?: string; whyNot?: string }) => void run('talk', () => api(at('discussion'), { json: { discussed: v.discussed, on: v.discussed && v.on ? v.on.format('YYYY-MM-DD') : null, note: v.note || null, whyNot: v.whyNot || null } }), 'Saved')}>
              <Form.Item name="discussed" rules={[{ required: true, message: 'Select an answer.' }]}><Radio.Group options={[{ value: true, label: 'Discussed with member' }, { value: false, label: 'Not discussed' }]} /></Form.Item>
              {talked === undefined ? null : talked ? (
                <div className="cz-two">
                  <Form.Item name="on" label="Date" rules={[{ required: true, message: 'Date is required.' }]}><DatePicker className="cs-wide" format={dateFormats('MMM D, YYYY')} disabledDate={(x) => x.isAfter(dayjs(agencyToday()), 'day')} /></Form.Item>
                  <Form.Item name="note" label="Discussion notes" rules={[{ required: true, min: 10, message: 'Discussion notes are required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item>
                </div>
              ) : <Form.Item name="whyNot" label="Reason" rules={[{ required: true, min: 10, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>}
              {!locked && <Button htmlType="submit" loading={busy === 'talk'}>Save</Button>}
            </Form>
          </Step>

          <Step n={4} title="Handoff and open work" state={c.end_date && !tasksLeft.length && !referralsLeft.length ? 'done' : 'todo'}>
            {!locked && !c.handoff_note && episodeId && <TextDraft kind="closing" record={{ type: 'case_closing', id: episodeId }} useLabel="Use as handoff notes" onUse={(t) => handForm.setFieldValue('note', t)} />}
            <Form form={handForm} layout="vertical" disabled={locked} initialValues={{ receivingService: c.receiving_service ?? '', levelOfCare: c.level_of_care ?? '', note: c.handoff_note ?? '', endDate: c.end_date ? dayjs(c.end_date) : null }}
              onFinish={(v: { receivingService?: string; levelOfCare?: string; note?: string; endDate?: dayjs.Dayjs | null }) => void run('hand', () => api(at('handoff'), { json: { receivingService: v.receivingService || null, levelOfCare: v.levelOfCare || null, note: v.note || null, endDate: v.endDate ? v.endDate.format('YYYY-MM-DD') : null } }), 'Saved')}>
              <div className="cz-two">
                <Form.Item name="receivingService" label="Receiving service"><Input maxLength={300} /></Form.Item>
                <Form.Item name="levelOfCare" label="Level of care"><Input maxLength={300} /></Form.Item>
                <Form.Item name="endDate" label="Services end date" rules={[{ required: true, message: 'Services end date is required.' }]} extra="The case closes on or after this date."><DatePicker className="cs-wide" format={dateFormats('MMM D, YYYY')} /></Form.Item>
                <Form.Item name="note" label="Handoff notes"><Input.TextArea autoSize={{ minRows: 1 }} maxLength={2000} /></Form.Item>
              </div>
              {!locked && <Button htmlType="submit" loading={busy === 'hand'}>Save</Button>}
            </Form>
            <Typography.Text strong className="cz-sub">Open tasks ({d.work.tasks.length})</Typography.Text>
            {d.work.tasks.length === 0 && Object.keys(c.task_outcomes).length === 0 && <Typography.Paragraph type="secondary">None.</Typography.Paragraph>}
            <ul className="cz-work">
              {d.work.tasks.map((t) => (
                <li key={t.id}>
                  <span><Link to={`/tasks?task=${t.id}`}>{t.subject}</Link><Typography.Text type="secondary" className="cs-auth-detail">{t.assignee ?? 'Unassigned'}{t.due_date ? ` · due ${formatDate(t.due_date)}` : ''}</Typography.Text></span>
                  {!locked && <span className="cs-auth-actions"><Button size="small" loading={busy === t.id} onClick={() => void run(t.id, () => api(at(`tasks/${t.id}`), { json: { action: 'done' } }), 'Task done')}>Done</Button><Button size="small" onClick={() => open({ kind: 'task', id: t.id, subject: t.subject, action: 'reassign' })}>Reassign</Button><Button size="small" onClick={() => open({ kind: 'task', id: t.id, subject: t.subject, action: 'cancel' })}>Cancel</Button></span>}
                </li>
              ))}
            </ul>
            {Object.keys(c.task_outcomes).length > 0 && <Typography.Paragraph type="secondary" className="cs-auth-detail">{Object.keys(c.task_outcomes).length} {Object.keys(c.task_outcomes).length === 1 ? 'task' : 'tasks'} resolved during closing.</Typography.Paragraph>}
            <Typography.Text strong className="cz-sub">Open outgoing referrals ({d.work.referrals.length})</Typography.Text>
            {d.work.referrals.length === 0 && <Typography.Paragraph type="secondary">None.</Typography.Paragraph>}
            <ul className="cz-work">
              {d.work.referrals.map((r) => {
                const done = c.referral_outcomes[r.id];
                return (
                  <li key={r.id}>
                    <span><Link to={`/referrals-out?open=${r.id}`}>{r.number}</Link> {option('referral_service', r.service ?? '')?.label ?? r.service ?? ''}{r.organization ? `, ${r.organization}` : ''}{done && <Typography.Text type="secondary" className="cs-auth-detail">Handed over: {done.reason}</Typography.Text>}</span>
                    {!locked && !done && <span className="cs-auth-actions"><Button size="small" onClick={() => open({ kind: 'referral', id: r.id, label: r.number, action: 'close' })}>Close loop</Button><Button size="small" onClick={() => open({ kind: 'referral', id: r.id, label: r.number, action: 'hand_over' })}>Hand over</Button></span>}
                  </li>
                );
              })}
            </ul>
            {d.work.memberTodos > 0 && <Typography.Paragraph type="secondary">{d.work.memberTodos} open member to-{d.work.memberTodos === 1 ? 'do' : 'dos'}. Closing the case cancels {d.work.memberTodos === 1 ? 'it' : 'them'}.</Typography.Paragraph>}
          </Step>

          <Step n={5} title="Approval" state={c.review_status === 'approved' ? 'done' : c.review_status === 'pending' ? 'waiting' : 'todo'}>
            {c.review_status === 'approved' && <p className="cs-renew-said"><Tag color="green" variant="filled">Approved</Tag> {c.reviewed_by_name}{c.reviewed_at ? `, ${formatDateTime(c.reviewed_at)}` : ''}.{c.review_comment ? ` ${c.review_comment}` : ''}</p>}
            {c.review_status === 'pending' && <p className="cs-renew-said"><Tag color="gold" variant="filled">Pending review</Tag></p>}
            {c.review_status === 'returned' && <Alert className="ss-gap-bottom" type="warning" showIcon title="Closure returned" description={c.review_comment ?? undefined} />}
            {c.status === 'in_progress' && d.gaps.forApproval.length > 0 && <Typography.Paragraph type="secondary">Missing: {d.gaps.forApproval.join('; ')}.</Typography.Paragraph>}
            <div className="cs-auth-actions">
              {d.can.edit && c.status === 'in_progress' && <Button type={d.gaps.forApproval.length ? 'default' : 'primary'} disabled={pen.reading || d.gaps.forApproval.length > 0} onClick={() => open({ kind: 'approve' })}>{c.review_status === 'returned' ? 'Resend for approval' : 'Send for approval'}</Button>}
              {c.review_status === 'pending' && d.can.review && c.review_requested_by !== meta.user.id && (
                <><Button type="primary" loading={busy === 'ok'} onClick={() => void run('ok', () => api(at('approval'), { json: { decision: 'approved' } }), 'Closure approved')}>Approve</Button><Button onClick={() => open({ kind: 'return' })}>Return</Button></>
              )}
            </div>
          </Step>

          <Step n={6} title={`${d.form.plan ?? 'Plan'} discontinuation request`} state={!d.form.required ? 'off' : formSent ? 'done' : 'todo'}>
            {!d.form.required ? <Typography.Paragraph type="secondary">No discontinuation form for this plan.</Typography.Paragraph> : (
              <>
                <dl className="cs-auth-facts">
                  <dt>Form</dt><dd>{d.form.form ? <><Link to={`/plan-forms/${d.form.form.id}`}>{d.form.form.number}</Link> <Tag variant="filled">{option('plan_form_status', d.form.form.status)?.label ?? d.form.form.status}</Tag></> : 'Not started'}</dd>
                  <dt>Notice</dt>
                  <dd className={d.notice.state === 'late' || d.notice.state === 'sent_short' ? 'cs-late' : ''}>
                    {d.notice.state === 'no_end_date' && 'Enter the services end date in step 4.'}
                    {d.notice.state === 'waiting' && `Send by ${formatDate(d.notice.send_by)} for ${d.notice.days === 1 ? '1 day’s' : `${d.notice.days} days’`} notice.`}
                    {d.notice.state === 'late' && `${d.notice.days === 1 ? '1 day’s' : `${d.notice.days} days’`} notice is no longer possible. Sending today gives ${Math.max(0, d.notice.lead ?? 0)}.`}
                    {d.notice.state === 'sent_in_time' && `Sent ${formatDate(d.form.sentOn)}, ${d.notice.lead === 1 ? '1 day' : `${d.notice.lead} days`} before services end.`}
                    {d.notice.state === 'sent_short' && `Sent ${formatDate(d.form.sentOn)}, ${Math.max(0, d.notice.lead ?? 0) === 1 ? '1 day' : `${Math.max(0, d.notice.lead ?? 0)} days`} before services end.`}
                  </dd>
                </dl>
                {d.notice.short && (d.notice.state === 'late' || d.notice.state === 'sent_short') && (
                  <Form layout="vertical" disabled={locked}>
                    <Form.Item label="Short notice reason">
                      <Input.TextArea defaultValue={c.short_notice_reason ?? ''} autoSize={{ minRows: 2 }} maxLength={1000} onBlur={(e) => { if (e.target.value.trim() !== (c.short_notice_reason ?? '')) void run('short', () => api(at('handoff'), { json: { shortNoticeReason: e.target.value } }), 'Saved'); }} />
                    </Form.Item>
                  </Form>
                )}
                <Link to={d.form.path}><Button type={formSent ? 'default' : 'primary'}>{d.form.form ? 'Open discontinuation form' : 'Prepare discontinuation form'}</Button></Link>
              </>
            )}
          </Step>

          <Step n={7} title="Plan response" state={!d.form.required ? 'off' : c.plan_response || c.no_response_reason ? 'done' : formSent ? 'waiting' : 'off'}>
            {c.plan_response && <p className="cs-renew-said"><Tag variant="filled" color={c.plan_response === 'accepted' ? 'green' : 'gold'}>{c.plan_response === 'accepted' ? 'Accepted' : c.plan_response === 'asked_for_more' ? 'More information requested' : 'Not accepted'}</Tag> {formatDate(c.plan_response_on)} · {c.plan_response_source} · {c.plan_response_by_name}{c.plan_response_note ? ` ${c.plan_response_note}` : ''}</p>}
            {c.no_response_reason && !c.plan_response && <p className="cs-renew-said"><Tag variant="filled">Closing without plan response</Tag> {c.no_response_reason}</p>}
            {d.form.required && d.can.edit && c.status !== 'closed' && (
              <Form form={planForm} layout="vertical" initialValues={{ on: dayjs(agencyToday()) }}
                onFinish={(v: { response: string; on: dayjs.Dayjs; source: string; note?: string }) => void run('plan', () => api(at('plan-response'), { json: { response: v.response, on: v.on.format('YYYY-MM-DD'), source: v.source, note: v.note || null } }), 'Response recorded')}>
                <div className="cz-two">
                  <Form.Item name="response" label="Response" rules={[{ required: true, message: 'Response is required.' }]}><Select options={[{ value: 'accepted', label: 'Accepted' }, { value: 'asked_for_more', label: 'More information requested' }, { value: 'not_accepted', label: 'Not accepted' }]} /></Form.Item>
                  <Form.Item name="on" label="Response date" rules={[{ required: true, message: 'Response date is required.' }]}><DatePicker className="cs-wide" format={dateFormats('MMM D, YYYY')} disabledDate={(x) => x.isAfter(dayjs(agencyToday()), 'day')} /></Form.Item>
                  <Form.Item name="source" label="Source" rules={[{ required: true, min: 3, message: 'Source is required.' }]}><Input maxLength={300} /></Form.Item>
                  <Form.Item name="note" label="Note"><Input maxLength={2000} /></Form.Item>
                </div>
                <div className="cs-auth-actions"><Button htmlType="submit" loading={busy === 'plan'}>Record response</Button></div>
              </Form>
            )}
          </Step>

          <Step n={8} title="Close the case" state={c.status === 'closed' ? 'done' : 'todo'}>
            {c.status !== 'closed' && (
              <>
                {[...d.gaps.forApproval, ...d.gaps.forClose].length > 0 && <Typography.Paragraph>Missing: {[...d.gaps.forApproval, ...d.gaps.forClose].join('; ')}.</Typography.Paragraph>}
                {c.end_date && c.end_date > d.today && <Typography.Paragraph type="secondary">Services end {formatDate(c.end_date)}. The case closes on or after that date.</Typography.Paragraph>}
                {d.can.edit && <Button type="primary" danger disabled={pen.reading || c.status !== 'approved' || d.gaps.forClose.length > 0 || d.gaps.forApproval.length > 0 || Boolean(c.end_date && c.end_date > d.today)} loading={busy === 'close'} onClick={() => void run('close', () => api(at('close'), { json: {} }), 'Case closed')}>Close the case</Button>}
              </>
            )}
          </Step>
        </>
      )}

      <Modal open={dialog?.kind === 'decide'} title={dialog?.kind === 'decide' && dialog.decision === 'continue' ? (enrolled ? 'Continue ECM' : 'Keep case open') : enrolled ? 'Discontinue ECM' : 'Close case'} okText="Record" okButtonProps={{ disabled: text.trim().length < 10 }} confirmLoading={busy === 'decide'} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => dialog?.kind === 'decide' && void run('decide', () => api(at('decide'), { json: { decision: dialog.decision, reason: text } }), dialog.decision === 'continue' ? (enrolled ? 'Recorded: ECM continues' : 'Recorded: case stays open') : 'Closing started')}>
        {problem && <Alert className="cs-auth-alert" type="error" showIcon title={problem} />}
        {dialog?.kind === 'decide' && dialog.decision === 'discontinue' && <Alert className="cs-auth-alert" type="info" showIcon title="Case moves to Closing" />}
        <Form layout="vertical"><Form.Item label="Reason" required><Input.TextArea value={text} onChange={(e) => setText(e.target.value)} autoSize={{ minRows: 3 }} maxLength={2000} /></Form.Item></Form>
      </Modal>

      <Modal open={dialog?.kind === 'task'} title={dialog?.kind === 'task' ? (dialog.action === 'cancel' ? `Cancel “${dialog.subject}”` : `Reassign “${dialog.subject}”`) : ''} okText="Save" confirmLoading={busy === 'task'} okButtonProps={{ disabled: dialog?.kind === 'task' && (dialog.action === 'cancel' ? text.trim().length < 5 : !pick) }} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => dialog?.kind === 'task' && void run('task', () => api(at(`tasks/${dialog.id}`), { json: { action: dialog.action, to: pick, reason: text || null } }), 'Saved')}>
        {problem && <Alert className="cs-auth-alert" type="error" showIcon title={problem} />}
        <Form layout="vertical">
          {dialog?.kind === 'task' && dialog.action === 'reassign' && <Form.Item label="Assign to" required><UserInput value={pick ?? undefined} onChange={(v) => setPick(typeof v === 'string' ? v : null)} /></Form.Item>}
          <Form.Item label={dialog?.kind === 'task' && dialog.action === 'cancel' ? 'Cancellation reason' : 'Note'} required={dialog?.kind === 'task' && dialog.action === 'cancel'}><Input.TextArea value={text} onChange={(e) => setText(e.target.value)} autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog?.kind === 'referral'} title={dialog?.kind === 'referral' ? (dialog.action === 'close' ? `Close loop: ${dialog.label}` : `Hand over ${dialog.label}`) : ''} okText="Save" confirmLoading={busy === 'ref'} okButtonProps={{ disabled: dialog?.kind === 'referral' && (dialog.action === 'close' ? !pick : text.trim().length < 10) }} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => dialog?.kind === 'referral' && void run('ref', () => api(at(`referrals/${dialog.id}`), { json: { action: dialog.action, reason: pick, note: text || null } }), 'Saved')}>
        {problem && <Alert className="cs-auth-alert" type="error" showIcon title={problem} />}
        <Form layout="vertical">
          {dialog?.kind === 'referral' && dialog.action === 'close' && <Form.Item label="Loop closure reason" required><Select value={pick ?? undefined} onChange={setPick} options={d.reasons.loop.map((r) => ({ value: r.code, label: `${r.code} ${r.label}` }))} /></Form.Item>}
          <Form.Item label={dialog?.kind === 'referral' && dialog.action === 'hand_over' ? 'Follow-up owner' : 'Note'} required={dialog?.kind === 'referral' && dialog.action === 'hand_over'}><Input.TextArea value={text} onChange={(e) => setText(e.target.value)} autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog?.kind === 'approve'} title="Send for approval" okText="Send for approval" confirmLoading={busy === 'send'} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void run('send', () => api(at('request-approval'), { json: { reviewerId: pick } }), 'Sent for approval')}>
        {problem && <Alert className="cs-auth-alert" type="error" showIcon title={problem} />}
        <Form layout="vertical"><Form.Item label="Reviewer" extra="Blank sends to your supervisor."><UserInput value={pick ?? undefined} onChange={(v) => setPick(typeof v === 'string' ? v : null)} /></Form.Item></Form>
      </Modal>

      <Modal open={dialog?.kind === 'return' || dialog?.kind === 'cancel'} title={dialog?.kind === 'cancel' ? 'Stop closing' : 'Return closure'} okText={dialog?.kind === 'cancel' ? 'Stop closing' : 'Return'} okButtonProps={{ danger: dialog?.kind === 'cancel', disabled: text.trim().length < (dialog?.kind === 'cancel' ? 10 : 1) }} confirmLoading={busy === 'back'} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void run('back', () => (dialog?.kind === 'cancel' ? api(at('cancel'), { json: { reason: text } }) : api(at('approval'), { json: { decision: 'returned', comment: text } })), dialog?.kind === 'cancel' ? 'Closing stopped' : 'Returned')}>
        {problem && <Alert className="cs-auth-alert" type="error" showIcon title={problem} />}
        <Form layout="vertical"><Form.Item label={dialog?.kind === 'cancel' ? 'Reason' : 'Comments'} required><Input.TextArea value={text} onChange={(e) => setText(e.target.value)} autoSize={{ minRows: 3 }} maxLength={1000} /></Form.Item></Form>
      </Modal>
    </div></DocumentPage>
  );
}
