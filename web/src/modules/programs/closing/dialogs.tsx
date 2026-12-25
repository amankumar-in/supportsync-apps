// The questions of a closing, one dialog each. Every one shows what is already recorded and names what its button does.
import { useMeta } from '../../../lib/meta';
import { Button, Form, Input, Select, Typography } from 'antd';
import dayjs from 'dayjs';
import { count, formatDate } from '../../../lib/format';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { useSaveRecord } from '../../../lib/records';
import { DateInput, UserInput } from '../../../platform/FieldInput';
import { Choose, searchBox } from '../../../ui/Choose';
import { TextDraft } from '../../ai/Drafts';
import { Ask } from '../Ask';
import { need } from '../FormPanel';
import { coded, enrolledIn, loopLabel, type OutReferral, type Task, type View } from './data';

type P = { d: View; onClose: () => void };
const at = (d: View, path: string, json: Record<string, unknown> = {}) => api(`/api/closings/${d.closing!.id}/${path}`, { json });
const words = (label: string, min = 10) => [{ required: true, whitespace: true, message: `${label} is required.` }, { min, message: `${label} needs a sentence.` }];

export function DecideDialog({ d, onClose }: P) {
  const on = enrolledIn(d); const [ends, setEnds] = useState<boolean | null>(null);
  return (
    <Ask title={on ? 'Record review decision' : 'Decide on the case'} ok="Record decision" done="Decision recorded" onClose={onClose} run={(v) => at(d, 'decide', { decision: v.decision, reason: v.reason })}>
      <Form.Item name="decision" label="Decision" rules={need('Decision')} extra={ends ? 'The case moves to Closing.' : undefined}><Choose options={on ? [{ value: 'continue', label: 'Continue services' }, { value: 'discontinue', label: 'End services' }] : [{ value: 'continue', label: 'Keep case open' }, { value: 'discontinue', label: 'Close case' }]} onChange={(x) => setEnds(x === 'discontinue')} /></Form.Item>
      <Form.Item name="reason" label="Reason" rules={words('Reason')} extra="What the goals, the member’s wishes and the contacts show."><Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} maxLength={2000} /></Form.Item>
    </Ask>
  );
}

function ReasonFields({ d }: { d: View }) {
  const form = Form.useFormInstance(); const code = Form.useWatch('dhcsReason', form); const loop = Form.useWatch('loopReason', form); const r = d.reasons.dhcs.find((x) => x.code === code); const against = code === d.closing?.dhcs_reason ? d.contradictions : []; const other = r?.label === 'Other';
  return (
    <>
      <Form.Item name="dhcsReason" label="Reason services end" rules={need('Reason')} extra={r?.safety ? 'A supervisor reviews a safety closure. Only people who may read restricted notes see the details.' : d.reasons.dhcsSource}><Select placeholder="Select" showSearch={searchBox(d.reasons.dhcs.length)} options={d.reasons.dhcs.map((x) => ({ value: x.code, label: coded(x) }))} /></Form.Item>
      {against.length > 0 && <div className="pr-against"><b>The record does not match this reason.</b>{against.map((x) => <span key={x}>{x}</span>)}</div>}
      <Form.Item name="detail" label={against.length ? 'Explain the difference' : 'Details'} rules={against.length ? words('Explanation') : other ? need('Details') : []}><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={1000} /></Form.Item>
      {d.reasons.loopOpen && <Form.Item name="loopReason" label="Reason for the closed-loop referral" rules={need('Reason for the closed-loop referral')} extra={r?.loop && loop !== r.loop ? <>Usual choice: {loopLabel(d, r.loop)}. <Button type="link" size="small" onClick={() => form.setFieldValue('loopReason', r.loop)}>Use it</Button></> : 'Goes to the health plan with the referral status.'}><Select placeholder="Select" options={d.reasons.loop.map((x) => ({ value: x.code, label: coded(x) }))} /></Form.Item>}
    </>
  );
}
/** The member moved, lost coverage, cannot be reached or died: nothing has to be reviewed first. What happened and the reason start the closing at once. */
export function EndDialog({ d, onClose }: P) {
  return (
    <Ask wide title="Close the case" ok="Start closing" done="Closing started" onClose={onClose} run={async (v) => {
      const made = d.closing?.status === 'review' ? d.closing : await api<{ id: string }>(`/api/episodes/${d.episode.id}/closing`, { json: {} });
      await api(`/api/closings/${made.id}/decide`, { json: { decision: 'discontinue', reason: v.reason } });
      await api(`/api/closings/${made.id}/reasons`, { json: { dhcsReason: v.dhcsReason, detail: v.detail || null, loopReason: v.loopReason ?? null } });
    }}>
      <Form.Item name="reason" label="What happened" rules={words('What happened')}><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={2000} /></Form.Item>
      <ReasonFields d={d} />
    </Ask>
  );
}
/** What the reviewer approved is about to change. */
const Again = ({ d }: { d: View }) => (d.closing!.review_status === 'approved' ? <p className="pr-quiet">After this change the closure needs approval again.</p> : null);
export function ReasonsDialog({ d, onClose }: P) {
  const c = d.closing!;
  return <Ask wide title="Closing reasons" ok="Save reasons" done="Reasons saved" onClose={onClose} initial={{ dhcsReason: c.dhcs_reason ?? undefined, detail: c.dhcs_detail ?? '', loopReason: c.loop_reason ?? undefined }} run={(v) => at(d, 'reasons', { dhcsReason: v.dhcsReason, detail: v.detail || null, loopReason: v.loopReason ?? null })}><ReasonFields d={d} /><Again d={d} /></Ask>;
}

export function DiscussionDialog({ d, onClose }: P) {
  const c = d.closing!; const [talked, setTalked] = useState<boolean | null>(c.discussed ?? (c.no_discussion_reason ? false : null));
  return (
    <Ask title="Discussion with the member" ok="Save discussion" done="Discussion saved" onClose={onClose} initial={{ discussed: talked === null ? undefined : talked ? 'yes' : 'no', on: c.discussed_on ?? undefined, note: c.discussion_note ?? '', whyNot: c.no_discussion_reason ?? '' }}
      run={(v) => at(d, 'discussion', { discussed: v.discussed === 'yes', on: v.discussed === 'yes' ? v.on : null, note: v.discussed === 'yes' ? v.note : null, whyNot: v.discussed === 'no' ? v.whyNot : null })}>
      <Form.Item name="discussed" label="Was the closing discussed with the member?" rules={need('Answer')}><Choose options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} onChange={(x) => setTalked(x === 'yes')} /></Form.Item>
      {talked === true && <><Form.Item name="on" label="Date" rules={need('Date')}><DateInput what="Date" max={d.today} /></Form.Item><Form.Item name="note" label="What was said" rules={words('What was said')}><Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} maxLength={2000} /></Form.Item></>}
      {talked === false && <Form.Item name="whyNot" label="Why not" rules={words('Reason')}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>}
      <Again d={d} />
    </Ask>
  );
}

function HandoffFields({ d }: { d: View }) {
  const form = Form.useFormInstance(); const { picklist } = useMeta(); const end = Form.useWatch('endDate', form) as string | undefined;
  const earliest = dayjs(d.today).add(d.notice.days, 'day').format('YYYY-MM-DD'); const short = Boolean(d.form.required && !d.form.sentOn && end && String(end).slice(0, 10) < earliest);
  return (
    <>
      {!d.closing!.handoff_note && <TextDraft kind="closing" record={{ type: 'case_closing', id: d.episode.id }} useLabel="Use as handoff notes" onUse={(t) => form.setFieldValue('note', t)} />}
      <Form.Item name="endDate" label="Services end" rules={need('Services end')} extra={d.closing!.review_status === 'approved' ? 'The case closes on or after this day. With another date the closure needs approval again.' : 'The case closes on or after this day.'}><DateInput /></Form.Item>
      {/* The plan's notice is counted when the day is typed, with the first day that still fits: further down the page it was read too late. */}
      {short && <Typography.Paragraph type="warning">{d.form.plan ?? 'The plan'} asks for its request {count(d.notice.days, 'day')} before services end. The earliest day that fits is {formatDate(earliest)}. With an earlier day the reason is asked for when the request is sent.</Typography.Paragraph>}
      <Form.Item name="disposition" label="Disposition"><Select allowClear placeholder="Select" options={(picklist('episode_disposition')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
      <div className="pr-pair"><Form.Item name="receivingService" label="Who takes over"><Input maxLength={300} placeholder="Service, program or person" /></Form.Item><Form.Item name="levelOfCare" label="Level of care"><Input maxLength={300} /></Form.Item></div>
      <Form.Item name="note" label="Handoff notes"><Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} maxLength={2000} /></Form.Item>
    </>
  );
}
export function HandoffDialog({ d, onClose }: P) {
  const c = d.closing!;
  return <Ask wide title="Handoff" ok="Save handoff" done="Handoff saved" onClose={onClose} initial={{ disposition: d.episode.disposition ?? undefined, receivingService: c.receiving_service ?? '', levelOfCare: c.level_of_care ?? '', note: c.handoff_note ?? '', endDate: c.end_date ?? undefined }} run={(v) => at(d, 'handoff', { disposition: v.disposition || null, receivingService: v.receivingService || null, levelOfCare: v.levelOfCare || null, note: v.note || null, endDate: v.endDate })}><HandoffFields d={d} /></Ask>;
}

export function TaskDialog({ d, task, action, onClose }: P & { task: Task; action: 'reassign' | 'cancel' | 'done' }) {
  const off = action === 'cancel'; const did = action === 'done'; const title = off ? 'Cancel task' : did ? 'Complete task' : 'Reassign task';
  return (
    <Ask title={title} ok={title} done={off ? 'Task canceled' : did ? 'Task done' : 'Task reassigned'} onClose={onClose} run={(v) => at(d, `tasks/${task.id}`, { action, to: v.to ?? null, reason: v.reason || null })}>
      <p className="pr-lead">{task.subject}</p>
      {action === 'reassign' && <Form.Item name="to" label="Assign to" rules={need('Assign to')}><UserInput /></Form.Item>}
      <Form.Item name="reason" label={off ? 'Reason' : did ? 'What was done' : 'Note'} rules={off ? words('Reason', 5) : did ? words('What was done', 3) : []}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={500} /></Form.Item>
    </Ask>
  );
}
export function ReferralDialog({ d, referral, action, onClose }: P & { referral: OutReferral; action: 'close' | 'hand_over' }) {
  const end = action === 'close'; const { picklist } = useMeta(); const reasons = referral.plan_tracked ? d.reasons.loop.map((r) => ({ value: r.code, label: coded(r) })) : (picklist('referral_out_outcome')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  return (
    <Ask title={end ? `Close ${referral.number}` : `Hand over ${referral.number}`} ok={end ? 'Close referral' : 'Hand over'} done={end ? 'Referral closed' : 'Handed over'} onClose={onClose} run={(v) => at(d, `referrals/${referral.id}`, { action, reason: v.reason ?? null, note: v.note || null })}>
      {end && <Form.Item name="reason" label={referral.plan_tracked ? 'Reason' : 'Outcome'} rules={need(referral.plan_tracked ? 'Reason' : 'Outcome')}><Select placeholder="Select" options={reasons} /></Form.Item>}
      <Form.Item name="note" label={end ? 'Note' : 'Follow-up owner and method'} rules={end ? [] : words('Follow-up owner')}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>
    </Ask>
  );
}

export function SendDialog({ d, onClose }: P) {
  return <Ask title="Send for approval" ok="Send for approval" done="Sent for approval" onClose={onClose} run={(v) => at(d, 'request-approval', { reviewerId: v.to ?? null })}><Form.Item name="to" label="Reviewer" extra={d.approval?.wouldGoTo ? `Leave empty to send it to ${d.approval.wouldGoTo}. You cannot approve your own request.` : 'You cannot approve your own request.'} rules={d.approval?.wouldGoTo ? undefined : [{ required: true, message: 'Reviewer is required.' }]}><UserInput reviewers={{ episode: d.episode.id }} /></Form.Item></Ask>;
}
export function ReturnDialog({ d, onClose }: P) {
  return <Ask title="Return closure" ok="Return closure" done="Closure returned" onClose={onClose} run={(v) => at(d, 'approval', { decision: 'returned', comment: v.comment })}><Form.Item name="comment" label="What has to change" rules={need('Comment')}><Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} maxLength={2000} /></Form.Item></Ask>;
}
export function StopDialog({ d, onClose }: P) {
  return <Ask title="Stop closing" ok="Stop closing" done="Closing stopped" onClose={onClose} run={(v) => at(d, 'cancel', { reason: v.reason })}><p className="pr-lead">The case goes back to {enrolledIn(d) ? 'Enrolled' : 'Outreach'}. What was recorded here stays in the review history.</p><Form.Item name="reason" label="Reason" rules={words('Reason')}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item></Ask>;
}
export function ShortNoticeDialog({ d, onClose }: P) {
  const fact = d.notice.fact; const said = d.closing!.short_notice_reason ?? ''; const was = fact?.known?.find((k) => said.startsWith(`${k}. `)); const [known, setKnown] = useState<string | undefined>(was ?? (said && fact?.known ? 'none' : undefined));
  const ask = !fact ? `Reason for less than ${d.notice.days} days’ notice` : known === 'none' ? fact.none! : fact.ask;
  return (
    <Ask title="Short notice" ok="Save reason" done="Reason saved" onClose={onClose} initial={{ known, why: was ? said.slice(was.length + 2) : said }} run={(v) => at(d, 'handoff', { shortNoticeReason: v.known && v.known !== 'none' ? `${String(v.known)}. ${String(v.why)}` : v.why })}>
      {fact?.known && <Form.Item name="known" label="What is known about the move" rules={need('What is known about the move')}><Select placeholder="Select" onChange={setKnown} options={[...fact.known.map((k) => ({ value: k, label: k })), { value: 'none', label: 'None of these' }]} /></Form.Item>}
      {(!fact?.known || known) && <Form.Item name="why" label={ask} rules={words(ask)} extra={fact?.rule && known !== 'none' ? `Allows the plan a short notice to the member: ${fact.rule}.` : undefined}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={900} /></Form.Item>}
    </Ask>
  );
}
export function ResponseDialog({ d, onClose }: P) {
  const [none, setNone] = useState(false);
  return (
    <Ask title="Record the plan’s response" ok="Save response" done="Response saved" onClose={onClose} initial={{ on: d.today }} run={(v) => (v.response === 'none' ? at(d, 'no-response', { reason: v.why }) : at(d, 'plan-response', { response: v.response, on: v.on, source: v.source, note: v.note || null }))}>
      <Form.Item name="response" label="Response" rules={need('Response')}><Select placeholder="Select" onChange={(x) => setNone(x === 'none')} options={[{ value: 'accepted', label: 'Accepted' }, { value: 'asked_for_more', label: 'More information requested' }, { value: 'not_accepted', label: 'Not accepted' }, { value: 'none', label: 'No response, close without it' }]} /></Form.Item>
      {none ? <Form.Item name="why" label="Reason for closing without it" rules={words('Reason')}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item> : (
        <><Form.Item name="on" label="Response date" rules={need('Response date')}><DateInput what="Response date" max={d.today} /></Form.Item><Form.Item name="source" label="How it came" rules={words('How it came', 3)}><Input maxLength={300} placeholder="Letter, portal message or call, with a name" /></Form.Item><Form.Item name="note" label="Note"><Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} maxLength={2000} /></Form.Item></>
      )}
    </Ask>
  );
}
/** The plan, not the agency, sends the formal notice with appeal rights. Staff only record the day they learn of it. */
export function PlanNoticeDialog({ d, onClose }: P) {
  const save = useSaveRecord('episode');
  return <Ask title="Plan’s notice to the member" ok="Save date" done="Date saved" onClose={onClose} initial={{ on: d.plan_notice.learned_on ?? d.today }} run={(v) => save.mutateAsync({ id: d.episode.id, values: { plan_notice_learned_on: v.on } })}><Form.Item name="on" label="Day you learned that it was sent" rules={need('Date')}><DateInput what="Day you learned that it was sent" max={d.today} /></Form.Item></Ask>;
}
