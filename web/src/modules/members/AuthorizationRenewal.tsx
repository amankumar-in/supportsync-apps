// What a renewal adds to the authorization card (flow phase 12): whether the period has lapsed, the question "does the
// member still need the service?" answered by a person beside the goals, and the supervisor's approval of the packet
// before anything goes to the plan. Nothing here contacts the plan.
import { App, Button, Form, Input, InputNumber, Modal, Progress, Select, Typography } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { UserInput } from '../../platform/FieldInput';
import { Notice, Status, type Tone } from '../../ui/Page';

const GOAL: Record<string, Tone> = { met: 'good', partially_met: 'warn', in_progress: 'info', not_met: 'bad' };

export interface Renewal {
  due: boolean; ends_on: string | null; alert_days: number[]; unit_percent?: number; draft_id: string | null;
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
  const open = (next: Dialog) => { setProblem(null); setNote(''); setDialog(next); };
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setProblem(null);
    try { await work(); void message.success(done); setDialog(null); await Promise.all([client.invalidateQueries({ queryKey: ['member-authorization', memberId] }), client.invalidateQueries({ queryKey: ['case', memberId] })]); onChanged(); }
    catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); }
    finally { setBusy(false); }
  };
  const base = `/api/members/${memberId}/authorization/renewal`;
  const r = renewal.review;
  const decided = renewal.continue?.decision === 'continue';

  return (
    <div className="cs-renew">
      <Notice of={[problem && !dialog && { tone: 'bad', title: problem }, r?.status === 'returned' && { tone: 'warn', title: 'Packet returned', why: r.comment ?? undefined }]} />
      {renewal.ends_on && !renewal.lapse && (
        <p className="l-m0">
          Ends <strong>{formatDate(renewal.ends_on)}</strong>. Reminders: {renewal.alert_days.join(', ')} days before.
          {can('setup.agency') && <> <Button type="link" size="small" onClick={() => { open('days'); }}>Change</Button></>}
        </p>
      )}

      <section aria-label="ECM need">
        <Typography.Text strong>ECM need</Typography.Text>
        {renewal.goals.total === 0
          ? <Typography.Paragraph type="secondary">No approved care plan goals. <Link to={`/o/episode/${episodeId}`}>Open the case</Link></Typography.Paragraph>
          : (
            <>
              <Typography.Paragraph className="cs-auth-detail">{renewal.goals.met} of {renewal.goals.total} {renewal.goals.total === 1 ? 'goal' : 'goals'} met</Typography.Paragraph>
              <ul className="cs-renew-goals l-list l-grid l-g6">
                {renewal.goals.list.map((g) => (
                  <li key={g.id}>
                    <span className="cs-renew-goal l-cut l-min0">{g.goal}</span>
                    <Status tone={GOAL[g.status] ?? 'none'}>{option('goal_status', g.status)?.label ?? g.status}</Status>
                    <Progress className="l-m0" percent={Math.round(g.progress_pct ?? 0)} size="small" status={g.status === 'met' ? 'success' : 'normal'} aria-label={`Progress ${Math.round(g.progress_pct ?? 0)} percent`} />
                  </li>
                ))}
              </ul>
            </>
          )}
        {renewal.continue
          ? <p className="l-m0"><Status tone={decided ? 'good' : 'none'}>{decided ? 'Continue ECM' : 'Step down'}</Status> Recorded {formatDate(renewal.continue.on)}. {renewal.continue.note}{canEdit && r?.status !== 'pending' && <> <Button type="link" size="small" onClick={() => open('continue')}>Change</Button></>}</p>
          : canEdit && (
            <div className="l-mid l-flex l-wrap l-g8">
              <Button onClick={() => open('continue')}>Continue ECM</Button>
              <Button onClick={() => open('step_down')}>Step down</Button>
            </div>
          )}
      </section>

      {decided && (
        <section aria-label="Packet review">
          <Typography.Text strong>Packet review</Typography.Text>
          {r?.status === 'pending' && <p className="l-m0"><Status tone="info">Pending review</Status>{r.yours ? ' Sent by you.' : ''}</p>}
          {r?.status === 'approved' && <p className="l-m0"><Status tone="good">Approved</Status></p>}
          <div className="l-mid l-flex l-wrap l-g8">
            {canEdit && (!r?.status || r.status === 'returned') && <><Button disabled={!checklistReady} onClick={() => open('review')}>{r?.status === 'returned' ? 'Resend for review' : 'Send for review'}</Button>{!checklistReady && <Typography.Text type="secondary">Complete the checklist first.</Typography.Text>}</>}
            {r?.status === 'pending' && renewal.canReview && !r.yours && renewal.draft_id && (
              <>
                <Button data-saves loading={busy} onClick={() => void run(() => api(`/api/authorizations/${renewal.draft_id}/packet-review`, { json: { decision: 'approved' } }), 'Packet approved')}>Approve</Button>
                <Button onClick={() => open('return')}>Return</Button>
              </>
            )}
          </div>
        </section>
      )}

      <Modal open={dialog === 'continue' || dialog === 'step_down'} title={dialog === 'step_down' ? 'Step down from ECM' : 'Continue ECM'} okText="Record" confirmLoading={busy} okButtonProps={{ disabled: note.trim().length < 10 }} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void run(() => api(`${base}/continue`, { json: { decision: dialog === 'step_down' ? 'step_down' : 'continue', note } }), dialog === 'step_down' ? 'Recorded. A closing task is on the care manager’s list.' : 'Recorded')}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        {dialog === 'step_down' && <p>The renewal is not sent. A closing task is created. The discontinuation form goes to the plan separately.</p>}
        <Form layout="vertical">
          <Form.Item label="Reason" required>
            <Input.TextArea value={note} onChange={(e) => setNote(e.target.value)} autoSize={{ minRows: 3 }} maxLength={2000} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'review'} title="Send for review" okText="Send" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void run(() => api(`${base}/review`, { json: { reviewerId: reviewer } }), 'Sent for review')}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form layout="vertical">
          <Form.Item label="Reviewer" extra="If blank, it’s sent to your supervisor."><UserInput reviewers={{ episode: episodeId }} value={reviewer ?? undefined} onChange={(v) => setReviewer(typeof v === 'string' ? v : null)} /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'return'} title="Return packet" okText="Return" confirmLoading={busy} okButtonProps={{ disabled: !note.trim() }} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void run(() => api(`/api/authorizations/${renewal.draft_id}/packet-review`, { json: { decision: 'returned', comment: note } }), 'Returned')}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form layout="vertical"><Form.Item label="Comments" required><Input.TextArea value={note} onChange={(e) => setNote(e.target.value)} autoSize={{ minRows: 3 }} maxLength={2000} /></Form.Item></Form>
      </Modal>

      {dialog === 'days' && <AuthorizationReminders days={renewal.alert_days} percent={renewal.unit_percent ?? 80} onClose={() => { setDialog(null); onChanged(); }} />}
    </div>
  );
}

/** When people hear that an authorization ends or runs out of units. The agency's own choice, said so. */
export function AuthorizationReminders({ days, percent, onClose }: { days: number[]; percent: number; onClose: () => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const save = async (v: { days: string[]; percent: number }) => { setBusy(true); setProblem(null); try { await api('/api/casework/authorization-alert-days', { method: 'PUT', json: { days: v.days.map(Number).filter((n) => Number.isInteger(n) && n > 0), unitPercent: v.percent } }); void message.success('Reminders saved'); void client.invalidateQueries(); onClose(); } catch (e) { setProblem(e instanceof Error ? e.message : 'The reminders were not saved.'); } finally { setBusy(false); } };
  return (
    <Modal open title="Reminders" okText="Save reminders" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form form={form} layout="vertical" initialValues={{ days: days.map(String), percent }} onFinish={(v) => void save(v as { days: string[]; percent: number })}>
        <Form.Item name="days" label="Days before an authorization ends" extra="Your agency’s own reminders. They are not deadlines of the plan or DHCS." rules={[{ required: true, message: 'Enter at least one number of days.' }]}><Select mode="tags" tokenSeparators={[',', ' ']} open={false} suffix={null} /></Form.Item>
        <Form.Item name="percent" label="Warn when units used reach" rules={[{ required: true, message: 'Percent is required.' }]}><InputNumber min={50} max={100} precision={0} suffix="%" className="ss-full" /></Form.Item>
      </Form>
    </Modal>
  );
}
