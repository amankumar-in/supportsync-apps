// What a renewal adds to the authorization card (flow phase 12): whether the period has lapsed, the question "does the
// member still need the service?" answered by a person beside the goals, and the supervisor's approval of the packet
// before anything goes to the plan. Nothing here contacts the plan.
import { Alert, App, Button, Form, Input, Modal, Progress, Select, Tag, Typography } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { UserInput } from '../../platform/FieldInput';

export interface Renewal {
  due: boolean; ends_on: string | null; alert_days: number[]; draft_id: string | null;
  continue: { decision: string; on: string | null; note: string | null } | null;
  review: { status: string | null; comment: string | null; reviewed_at: string | null; yours: boolean } | null;
  canReview: boolean;
  goals: { total: number; met: number; list: Array<{ id: string; goal: string; status: string; progress_pct: number | null; target_date: string | null }> };
  lapse: { since: string; with_plan: boolean; notes_after: number; charges_held: number } | null;
}
type Dialog = null | 'continue' | 'step_down' | 'review' | 'return' | 'days';

export function RenewalSteps({ memberId, episodeId, renewal, canEdit, checklistReady, onChanged }: { memberId: string; episodeId: string; renewal: Renewal; canEdit: boolean; checklistReady: boolean; onChanged: () => void }) {
  const { message } = App.useApp();
  const { can, option } = useMeta();
  const client = useQueryClient();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [reviewer, setReviewer] = useState<string | null>(null);
  const [days, setDays] = useState<string[]>(renewal.alert_days.map(String));
  const open = (next: Dialog) => { setProblem(null); setNote(''); setDialog(next); };
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setProblem(null);
    try { await work(); void message.success(done); setDialog(null); await Promise.all([client.invalidateQueries({ queryKey: ['member-authorization', memberId] }), client.invalidateQueries({ queryKey: ['case', memberId] })]); onChanged(); }
    catch (e) { setProblem(e instanceof Error ? e.message : 'That could not be saved.'); }
    finally { setBusy(false); }
  };
  const base = `/api/members/${memberId}/authorization/renewal`;
  const r = renewal.review;
  const decided = renewal.continue?.decision === 'continue';

  return (
    <div className="cs-renew">
      {renewal.lapse && (
        <Alert
          type="warning" showIcon title={renewal.lapse.with_plan ? `The authorization ended on ${formatDate(renewal.lapse.since)}. The renewal is with the plan.` : `The authorization ended on ${formatDate(renewal.lapse.since)} and no renewal is approved.`}
          description={`Care continues and every service is recorded. ${renewal.lapse.notes_after ? `${renewal.lapse.notes_after} ${renewal.lapse.notes_after === 1 ? 'service has' : 'services have'} been recorded since then` : 'No service has been recorded since then'}${renewal.lapse.charges_held ? `, and ${renewal.lapse.charges_held} ${renewal.lapse.charges_held === 1 ? 'charge waits' : 'charges wait'} in billing` : ''}. Charges for those dates wait until the plan approves a new period; nothing is sent for payment before that.`}
        />
      )}
      {renewal.ends_on && !renewal.lapse && (
        <p className="cs-auth-clock">
          This authorization ends on <strong>{formatDate(renewal.ends_on)}</strong>. Reminders go to the care manager, the supervisors and billing {renewal.alert_days.join(', ')} days before. These are your agency’s own settings, not a plan deadline.
          {can('setup.agency') && <> <Button type="link" size="small" onClick={() => { setDays(renewal.alert_days.map(String)); open('days'); }}>Change</Button></>}
        </p>
      )}

      <section aria-label="Does the member still need ECM?">
        <Typography.Text strong>Does the member still need ECM?</Typography.Text>
        <Typography.Paragraph type="secondary" className="cs-auth-detail">Renewal is the moment to ask. A provider tells the plan to discontinue when goals are met, the member is ready for a lower level of care, no longer wants ECM, or cannot be reached.</Typography.Paragraph>
        {renewal.goals.total === 0
          ? <Typography.Paragraph type="secondary">No approved care plan goals are on this case. <Link to={`/o/episode/${episodeId}`}>Open the case</Link></Typography.Paragraph>
          : (
            <>
              <Typography.Paragraph className="cs-auth-detail">{renewal.goals.met} of {renewal.goals.total} {renewal.goals.total === 1 ? 'goal' : 'goals'} met.</Typography.Paragraph>
              <ul className="cs-renew-goals">
                {renewal.goals.list.map((g) => (
                  <li key={g.id}>
                    <span className="cs-renew-goal">{g.goal}</span>
                    <Tag variant="filled" color={option('goal_status', g.status)?.color ?? 'default'}>{option('goal_status', g.status)?.label ?? g.status}</Tag>
                    <Progress className="cs-renew-bar" percent={Math.round(g.progress_pct ?? 0)} size="small" status={g.status === 'met' ? 'success' : 'normal'} aria-label={`Progress ${Math.round(g.progress_pct ?? 0)} percent`} />
                  </li>
                ))}
              </ul>
            </>
          )}
        {renewal.continue
          ? <p className="cs-renew-said"><Tag color={decided ? 'green' : 'default'} variant="filled">{decided ? 'Still needs ECM' : 'Ready to step down'}</Tag> recorded {formatDate(renewal.continue.on)}. {renewal.continue.note}{canEdit && r?.status !== 'pending' && <> <Button type="link" size="small" onClick={() => open('continue')}>Change</Button></>}</p>
          : canEdit && (
            <div className="cs-auth-actions">
              <Button onClick={() => open('continue')}>The member still needs ECM</Button>
              <Button onClick={() => open('step_down')}>The member is ready to step down</Button>
            </div>
          )}
      </section>

      {decided && (
        <section aria-label="Supervisor’s review of the packet">
          <Typography.Text strong>Supervisor’s review of the packet</Typography.Text>
          {!r?.status && <Typography.Paragraph type="secondary" className="cs-auth-detail">A supervisor checks the packet before it goes to the plan. Approving it sends nothing.</Typography.Paragraph>}
          {r?.status === 'pending' && <p className="cs-renew-said"><Tag color="gold" variant="filled">Waiting for the reviewer</Tag>{r.yours ? ' You sent it.' : ''}</p>}
          {r?.status === 'approved' && <p className="cs-renew-said"><Tag color="green" variant="filled">Approved</Tag> The packet can go to the plan. Record it below when it is sent.</p>}
          {r?.status === 'returned' && <Alert type="warning" showIcon title="The reviewer returned the packet" description={r.comment ?? undefined} />}
          <div className="cs-auth-actions">
            {canEdit && (!r?.status || r.status === 'returned') && <Button type={checklistReady ? 'primary' : 'default'} disabled={!checklistReady} title={checklistReady ? undefined : 'Complete the items above first.'} onClick={() => open('review')}>{r?.status === 'returned' ? 'Send it for review again' : 'Send the packet for review'}</Button>}
            {r?.status === 'pending' && renewal.canReview && !r.yours && renewal.draft_id && (
              <>
                <Button type="primary" loading={busy} onClick={() => void run(() => api(`/api/authorizations/${renewal.draft_id}/packet-review`, { json: { decision: 'approved' } }), 'Packet approved')}>Approve the packet</Button>
                <Button onClick={() => open('return')}>Return it for changes</Button>
              </>
            )}
          </div>
          {problem && !dialog && <Alert type="error" showIcon closable onClose={() => setProblem(null)} title={problem} />}
        </section>
      )}

      <Modal open={dialog === 'continue' || dialog === 'step_down'} title={dialog === 'step_down' ? 'The member is ready to step down from ECM' : 'The member still needs ECM'} okText="Record it" confirmLoading={busy} okButtonProps={{ disabled: note.trim().length < 10 }} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void run(() => api(`${base}/continue`, { json: { decision: dialog === 'step_down' ? 'step_down' : 'continue', note } }), dialog === 'step_down' ? 'Recorded. A task to start closing is in the care manager’s list.' : 'Recorded')}>
        {problem && <Alert className="cs-auth-alert" type="error" showIcon title={problem} />}
        {dialog === 'step_down' && <Alert className="cs-auth-alert" type="info" showIcon title="The renewal will not be sent" description="A task is made to start the closing steps on the case. The plan is told through its discontinuation form, not from here. The current authorization stays as it is." />}
        <Form layout="vertical">
          <Form.Item label="Why" required extra="What the goals and the member’s situation show. This is kept with the renewal.">
            <Input.TextArea value={note} onChange={(e) => setNote(e.target.value)} autoSize={{ minRows: 3 }} maxLength={2000} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'review'} title="Send the packet for review" okText="Send for review" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void run(() => api(`${base}/review`, { json: { reviewerId: reviewer } }), 'Sent to the reviewer')}>
        {problem && <Alert className="cs-auth-alert" type="error" showIcon title={problem} />}
        <Form layout="vertical">
          <Form.Item label="Reviewer" extra="Leave empty to send it to your supervisor."><UserInput value={reviewer ?? undefined} onChange={(v) => setReviewer(typeof v === 'string' ? v : null)} /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'return'} title="Return the packet for changes" okText="Return it" confirmLoading={busy} okButtonProps={{ disabled: !note.trim() }} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void run(() => api(`/api/authorizations/${renewal.draft_id}/packet-review`, { json: { decision: 'returned', comment: note } }), 'Returned to the preparer')}>
        {problem && <Alert className="cs-auth-alert" type="error" showIcon title={problem} />}
        <Form layout="vertical"><Form.Item label="What needs to change" required><Input.TextArea value={note} onChange={(e) => setNote(e.target.value)} autoSize={{ minRows: 3 }} maxLength={2000} /></Form.Item></Form>
      </Modal>

      <Modal open={dialog === 'days'} title="Reminders before an authorization ends" okText="Save" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void run(() => api('/api/casework/authorization-alert-days', { method: 'PUT', json: { days: days.map(Number).filter((n) => Number.isInteger(n) && n > 0) } }), 'Saved')}>
        {problem && <Alert className="cs-auth-alert" type="error" showIcon title={problem} />}
        <Typography.Paragraph type="secondary">How many days before the end date the care manager, the supervisors and billing are told. This is your agency’s choice for every authorization; it is not a deadline set by the state or a plan.</Typography.Paragraph>
        <Form layout="vertical"><Form.Item label="Days before the end date"><Select mode="tags" value={days} onChange={(v) => setDays(v.filter((x) => /^\d{1,3}$/.test(x)))} tokenSeparators={[',', ' ']} options={['60', '45', '30', '14', '10', '7', '3'].map((d) => ({ value: d, label: d }))} /></Form.Item></Form>
      </Modal>
    </div>
  );
}
