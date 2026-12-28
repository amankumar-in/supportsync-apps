// What a renewal adds to the Authorization place (flow phase 12): its steps in their order, the question "does the member still need the service?" answered by a person beside the goals, and the
// supervisor's approval of the packet before anything goes to the plan. The next of these steps is the band of the place. Nothing here contacts the plan.
import { App, Button, Form, Input, InputNumber, Modal, Select } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { UserInput } from '../../platform/FieldInput';
import { Band, Path, Ring, Rows } from '../../ui/Cards';
import { Icon, type IconName } from '../../ui/Icon';
import { Notice, Panel, Status, type Tone } from '../../ui/Page';
import type { AuthPanel, NeedItem, Renewal } from './authorization-data';

const GOAL: Record<string, Tone> = { met: 'good', partially_met: 'warn', in_progress: 'info', not_met: 'bad' };
type Ask = null | 'continue' | 'step_down' | 'review' | 'return'; type Run = (work: () => Promise<unknown>, done: string) => Promise<void>;
export interface Renewing { on: boolean; problem: string | null; open: (ask: Ask) => void; windows: ReactNode; /** The next step as the band of the place; undefined when no renewal is under way. */ band: (x: { called: string; plan: string; lapsed: string; onAsk: () => void; portal: ReactNode; fix: NeedItem | undefined; fixOf: (i: NeedItem, solid?: boolean) => ReactNode; todo: (i: NeedItem) => string; busy: boolean }) => ReactNode | undefined }

/** The renewal of the open case, once its end is near: what comes next and the windows for it. */
export function useRenewal(d: AuthPanel | undefined, memberId: string, refresh: () => Promise<void>): Renewing {
  const { message } = App.useApp(); const { can } = useMeta(); const [ask, setAsk] = useState<Ask>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [note, setNote] = useState(''); const [reviewer, setReviewer] = useState<string | null>(null);
  const r = d?.renewal ?? null; const out = d?.current && ['submitted', 'pended'].includes(d.current.status); const on = Boolean(d?.kind === 'reauthorization' && r && !out && d.checklist); const base = `/api/members/${memberId}/authorization/renewal`;
  const open = (next: Ask) => { setProblem(null); setNote(''); setAsk(next); };
  const run: Run = async (work, done) => { setBusy(true); setProblem(null); try { await work(); void message.success(done); setAsk(null); await refresh(); } catch (e) { setProblem(e instanceof Error ? e.message : 'This was not saved.'); } finally { setBusy(false); } };
  const decide = (decision: 'approved' | 'returned', comment?: string) => run(() => api(`/api/authorizations/${r!.draft_id}/packet-review`, { json: { decision, ...(comment ? { comment } : {}) } }), decision === 'approved' ? 'Packet approved' : 'Packet returned');
  const band: Renewing['band'] = ({ called, plan, lapsed, onAsk, portal, fix, fixOf, todo, busy: other }) => {
    if (!on || !r || !d) return undefined; const mark = (name: IconName) => <Icon name={name} size={24} />; const edit = d.canEdit; const review = r.review?.status; const ends = r.ends_on ? formatDate(r.ends_on) : null; const items = d.checklist!.items.filter((i) => i.done || !i.optional);
    if (!r.draft_id) return <Band mark={mark(r.lapse ? 'late' : 'repeat')} title={r.lapse ? 'The authorization has ended' : `Renew it before ${ends}`} actions={edit && <Button type="primary" loading={busy || other} onClick={() => void run(() => api(base, { json: {} }), 'Renewal started')}>Start the renewal</Button>}>{lapsed || `Without a new one, services after ${ends} are not paid.`}</Band>;
    if (review === 'pending' && r.canReview && !r.review?.yours) return <Band mark={mark('assessment')} title="The renewal packet waits for you" actions={<><Button onClick={() => open('return')}>Return it</Button><Button type="primary" loading={busy} onClick={() => void decide('approved')}>Approve</Button></>}>Read the goals and the list below. After you approve it, it goes to {plan}.</Band>;
    if (review === 'pending') return <Band calm mark={mark('clock')} title="A supervisor has the packet">{lapsed}{r.review?.yours ? 'You sent it. ' : ''}When it is approved, it goes to {plan}.</Band>;
    if (review === 'approved') return <Band mark={mark('send')} title={`Send the renewal to ${plan}`} actions={edit && <>{portal}<Button type="primary" onClick={onAsk}>Record the request</Button></>}>{lapsed}The packet is approved. Send it to the plan, then record it here.</Band>;
    if (r.continue?.decision === 'step_down') return <Band calm mark={mark('flag')} title={`ECM ends for ${called}`} actions={d.episode && can('episode.edit') && <Link to={`/closing/${d.episode.id}`}><Button type="primary">Prepare the closing</Button></Link>}>The renewal is not sent. Decided {formatDate(r.continue.on)}. {r.continue.note}</Band>;
    if (!r.continue) return <Band mark={mark('target')} title={`Does ${called} still need ECM?`} actions={edit && <><Button onClick={() => open('step_down')}>Step down</Button><Button type="primary" onClick={() => open('continue')}>Continue ECM</Button></>}>{lapsed}{r.goals.total ? `${r.goals.met} of ${r.goals.total} goals of the care plan are met.` : 'The care plan has no approved goals yet.'}</Band>;
    if (fix) return <Band mark={<Ring on="band" done={items.filter((i) => i.done).length} total={items.length} label="Ready for the renewal" />} title="Get the renewal ready" actions={fixOf(fix, true)}>{lapsed}{review === 'returned' && r.review?.comment ? `Returned: ${r.review.comment} ` : ''}{todo(fix)}.</Band>;
    return <Band mark={mark('send')} title={review === 'returned' ? 'The packet came back' : 'Ask a supervisor to approve the packet'} actions={edit && <Button type="primary" onClick={() => open('review')}>{review === 'returned' ? 'Send it again' : 'Send for review'}</Button>}>{lapsed}{review === 'returned' ? r.review?.comment : `Then it goes to ${plan}.`}</Band>;
  };
  const windows = (
    <>
      <Modal open={ask === 'continue' || ask === 'step_down'} title={ask === 'step_down' ? 'Step down from ECM' : 'Continue ECM'} okText={ask === 'step_down' ? 'Step down' : 'Continue ECM'} confirmLoading={busy} okButtonProps={{ disabled: note.trim().length < 10 }} onCancel={() => setAsk(null)} destroyOnHidden
        onOk={() => void run(() => api(`${base}/continue`, { json: { decision: ask === 'step_down' ? 'step_down' : 'continue', note } }), ask === 'step_down' ? 'Recorded. A closing task is on the care manager’s list.' : 'Recorded')}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        {ask === 'step_down' && <p>The renewal is not sent. A closing task is created. The discontinuation form goes to the plan separately.</p>}
        <Form layout="vertical"><Form.Item label="Reason" required extra={note.trim().length < 10 ? 'A short sentence, at least 10 letters.' : undefined}><Input.TextArea value={note} onChange={(e) => setNote(e.target.value)} autoSize={{ minRows: 3 }} maxLength={2000} /></Form.Item></Form>
      </Modal>
      <Modal open={ask === 'review'} title="Send for review" okText="Send for review" confirmLoading={busy} onCancel={() => setAsk(null)} destroyOnHidden onOk={() => void run(() => api(`${base}/review`, { json: { reviewerId: reviewer } }), 'Sent for review')}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form layout="vertical"><Form.Item label="Reviewer" extra="If blank, it’s sent to your supervisor."><UserInput reviewers={{ episode: d?.episode?.id }} value={reviewer ?? undefined} onChange={(v) => setReviewer(typeof v === 'string' ? v : null)} /></Form.Item></Form>
      </Modal>
      <Modal open={ask === 'return'} title="Return the packet" okText="Return packet" confirmLoading={busy} okButtonProps={{ disabled: !note.trim() }} onCancel={() => setAsk(null)} destroyOnHidden onOk={() => void decide('returned', note)}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form layout="vertical"><Form.Item label="What needs to change" required><Input.TextArea value={note} onChange={(e) => setNote(e.target.value)} autoSize={{ minRows: 3 }} maxLength={2000} /></Form.Item></Form>
      </Modal>
    </>
  );
  return { on, problem: ask ? null : problem, open, windows, band };
}

/** The renewal from its start to the plan, with the step that is next on the tint. */
export function RenewalPath({ r, ready }: { r: Renewal; /** Everything the plan needs is there. */ ready: boolean }) {
  if (r.continue?.decision === 'step_down') return null; const review = r.review?.status; const steps = [
    { key: 'start', title: 'Start the renewal', done: Boolean(r.draft_id), note: r.ends_on ? `The authorization ends ${formatDate(r.ends_on)}` : undefined }, { key: 'need', title: 'Decide whether the service goes on', done: Boolean(r.continue), note: r.continue ? `Continue, ${formatDate(r.continue.on)}` : undefined },
    { key: 'list', title: 'Get everything the plan needs', done: Boolean(r.draft_id) && ready }, { key: 'review', title: 'A supervisor approves the packet', done: review === 'approved', note: review === 'pending' ? 'Waiting for the supervisor' : review === 'returned' ? 'Returned' : undefined }, { key: 'send', title: 'Send it to the plan and record it', done: false },
  ]; const at = steps.findIndex((s) => !s.done);
  return <Panel title="The way to a new period" extra={<Status tone="none">{steps.filter((s) => s.done).length} of {steps.length} done</Status>}><Path label="Steps of the renewal" items={steps.map((s, i) => ({ key: s.key, title: s.title, note: s.note, state: s.done ? 'done' : i === at ? 'now' : 'todo' }))} /></Panel>;
}

/** Whether the member still needs the service: how the goals stand, and what was decided. */
export function RenewalNeed({ called, memberId, r, canEdit, renewing }: { called: string; memberId: string; r: Renewal; canEdit: boolean; renewing: Renewing }) {
  const { option } = useMeta(); if (!r.draft_id) return null; const decided = r.continue;
  return (
    <Panel title={`Does ${called} still need ECM?`} extra={decided ? <Status tone={decided.decision === 'continue' ? 'good' : 'none'}>{decided.decision === 'continue' ? 'Continue ECM' : 'Step down'}</Status> : undefined}>
      {r.goals.total === 0 ? <p className="mm-line">No approved care plan goals. <Link to={memberAddress(memberId, 'care-plan')}>Go to the care plan</Link></p>
        : <Rows label="Goals" items={r.goals.list.map((g) => ({ key: g.id, icon: 'target', tone: g.status === 'met' ? 'good' : 'none', title: g.goal, note: [`${Math.round(g.progress_pct ?? 0)}% reached`, g.target_date && `Target ${formatDate(g.target_date)}`].filter(Boolean).join(' · '), end: <Status tone={GOAL[g.status] ?? 'none'}>{option('goal_status', g.status)?.label ?? g.status}</Status> }))} />}
      {decided && <p className="mm-line mm-after">Decided {formatDate(decided.on)}. {decided.note}{canEdit && r.review?.status !== 'pending' && <> <button type="button" className="mm-link" onClick={() => renewing.open(decided.decision === 'continue' ? 'step_down' : 'continue')}>Change to {decided.decision === 'continue' ? 'step down' : 'continue'}</button></>}</p>}
    </Panel>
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
