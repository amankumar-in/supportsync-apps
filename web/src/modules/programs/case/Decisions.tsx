// Two points where something that happened elsewhere may end a case: a transition, and a denied authorization. A person decides, and the closing starts with that origin and reason.
import { Button, Form, Input } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecord } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { LookupInput } from '../../../platform/FieldInput';
import { Choose } from '../../../ui/Choose';
import { Facts, Lead, Section } from '../../../ui/Page';
import { act } from '../../cards/data';
import { Ask } from '../Ask';

const ENDS = ['plan_change', 'coverage_loss', 'moved_away', 'incarceration', 'provider_change', 'death'];
const why = (label: string) => [{ required: true, min: 10, whitespace: true, message: `${label} is required, in a sentence.` }];

/** On a transition that may end the case: the open question, or what was decided. */
export function CaseDecision({ transition, facts }: { transition: RecordRow; /** What the care team should know about this kind of change. */ facts?: string[] }) {
  const { can, personName } = useMeta(); const go = useNavigate(); const [open, setOpen] = useState(false); const [ends, setEnds] = useState<boolean | null>(null); const [again, setAgain] = useState<string | null>(null); if (!ENDS.includes(String(transition.type))) return null;
  if (transition.case_decision) return <Section title="Decision on the case"><Facts items={[['Decision', transition.case_decision === 'ends' ? 'The case ends' : 'The case goes on'], ['Reason', String(transition.case_decision_reason ?? '')], ['Decided', [transition.case_decided_on && formatDate(String(transition.case_decided_on).slice(0, 10)), transition.case_decided_by && personName(transition.case_decided_by)].filter(Boolean).join(', ')]]} /></Section>;
  if (!can('episode.edit')) return null; const plan = transition.type === 'plan_change'; const death = transition.type === 'death';
  return (
    <>
      <Lead icon="swap" tone="warn" title="Does the case end or go on?" actions={<Button onClick={() => setOpen(true)}>Decide</Button>}>{plan ? 'With a new health plan, services here usually end and a new referral opens with the new plan.' : 'Ending it starts the closing steps. Going on starts a new version of the care plan.'}</Lead>
      {open && (
        <Ask title="Does the case end or go on?" ok="Save decision" done="Decision saved" onClose={() => setOpen(false)} initial={death ? { ends: 'yes' } : {}}
          run={async (v) => { const out = await act<{ path: string }>('decide_after_transition', { transition_id: transition.id, ends: v.ends === 'yes', reason: v.reason, new_payer_id: v.ends === 'yes' && v.again === 'yes' ? v.new_payer_id : null }); void go(out.path); }}>
          {facts?.map((x) => <p key={x} className="pr-quiet">{x}</p>)}
          <Form.Item name="ends" label="Decision" rules={[{ required: true, message: 'Decision is required.' }]} extra={ends === null ? undefined : ends ? 'Next: the closing steps.' : 'Next: a new version of the care plan.'}><Choose options={[{ value: 'yes', label: 'Ends' }, { value: 'no', label: 'Goes on', disabled: death }]} onChange={(x) => setEnds(x === 'yes')} /></Form.Item>
          <Form.Item name="reason" label="Reason" rules={why('Reason')}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>
          {plan && ends && <Form.Item name="again" label="Open a referral with the new health plan?" rules={[{ required: true, message: 'Answer is required.' }]}><Choose options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} onChange={setAgain} /></Form.Item>}
          {plan && ends && again === 'yes' && <Form.Item name="new_payer_id" label="New health plan" rules={[{ required: true, message: 'New health plan is required.' }]} extra="The new plan must authorize ECM on its own when the member had ECM in the last 90 days. Nothing is copied from the old plan’s forms."><LookupInput object="payer" /></Form.Item>}
        </Ask>
      )}
    </>
  );
}

/** On a denied authorization of an open case: the other way forward besides a new request or an appeal. */
export function CloseAfterDenial({ authorization }: { authorization: RecordRow }) {
  const { can } = useMeta(); const go = useNavigate(); const [open, setOpen] = useState(false); const asked = authorization.status === 'denied' && Boolean(authorization.episode_id) && can('episode.edit'); const e = useRecord('episode', asked && can('episode.view') ? String(authorization.episode_id) : undefined).data;
  if (!asked || !e || ['closing', 'closed'].includes(String(e.stage))) return null;
  return (
    <>
      <Button onClick={() => setOpen(true)}>Close the case</Button>
      {open && (
        <Ask title="Close the case" ok="Start closing" done="Closing started" onClose={() => setOpen(false)} run={async (v) => { const out = await act<{ path: string }>('close_after_denial', { authorization_id: authorization.id, reason: v.reason }); void go(out.path); }}>
          <p className="pr-lead">Every care record is kept. The plan sends the member the notice with appeal rights.</p>
          <Form.Item name="reason" label="Why the case closes instead of a new request or an appeal" rules={why('Reason')}><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={1000} /></Form.Item>
        </Ask>
      )}
    </>
  );
}
