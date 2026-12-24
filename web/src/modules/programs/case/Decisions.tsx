// Two points where something that happened elsewhere may end a case: a transition, and a denied authorization. A person decides, and the closing starts with that origin and reason.
import { Button, Form, Input } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecord } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { LookupInput, UserInput } from '../../../platform/FieldInput';
import { Choose } from '../../../ui/Choose';
import { Facts, Lead, Section } from '../../../ui/Page';
import { act } from '../../cards/data';
import { Ask } from '../Ask';

const ENDS = ['plan_change', 'coverage_loss', 'moved_away', 'incarceration', 'provider_change', 'death'];
const SUPERVISES = ['supervisor', 'agency_admin'];
const why = (label: string) => [{ required: true, min: 10, whitespace: true, message: `Enter at least a sentence for ${label}.` }];

/** On a transition that may end the case: the open question, or what was decided. */
export function CaseDecision({ transition, facts }: { transition: RecordRow; /** The rule behind the decision with its source: the first one stands in the question. */ facts?: string[] }) {
  const { can, personName, meta } = useMeta(); const go = useNavigate(); const [open, setOpen] = useState(false); const [ends, setEnds] = useState<boolean | null>(null); const [again, setAgain] = useState<string | null>(null); if (!ENDS.includes(String(transition.type))) return null;
  if (transition.case_decision) return <Section title="Decision on the case"><Facts items={[['Decision', transition.case_decision === 'ends' ? 'Close the case' : 'Keep the case open'], ['Reason', String(transition.case_decision_reason ?? '')], ['Decided', [transition.case_decided_on && formatDate(String(transition.case_decided_on).slice(0, 10)), transition.case_decided_by && personName(transition.case_decided_by), transition.case_decided_with && `with ${personName(transition.case_decided_with)}`].filter(Boolean).join(', ')]]} /></Section>;
  if (!can('episode.edit')) return null; const plan = transition.type === 'plan_change'; const death = transition.type === 'death'; const together = !death && !SUPERVISES.includes(meta.role.key);
  return (
    <>
      <Lead icon="swap" tone="warn" title="Should this case close?" actions={<Button onClick={() => setOpen(true)}>Decide</Button>}>{plan ? 'With a new health plan, services here usually end and a new referral opens with the new plan.' : 'Closing starts the closing steps. Keeping it open starts a new version of the care plan.'}</Lead>
      {open && (
        <Ask title="Should this case close?" ok="Save decision" done="Decision saved" onClose={() => setOpen(false)} initial={death ? { ends: 'yes' } : {}}
          run={async (v) => { const out = await act<{ path: string }>('decide_after_transition', { transition_id: transition.id, ends: v.ends === 'yes', reason: v.reason, supervisor_id: v.supervisor_id ?? null, new_payer_id: v.ends === 'yes' && v.again === 'yes' ? v.new_payer_id : null }); void go(out.path); }}>
          {facts?.[0] && <p className="pr-quiet">{facts[0]}</p>}
          <Form.Item name="ends" label="Decision" rules={[{ required: true, message: 'Decision is required.' }]} extra={ends === null ? undefined : ends ? 'Next: the closing steps.' : 'Next: a new version of the care plan.'}><Choose options={[{ value: 'yes', label: 'Close case' }, { value: 'no', label: 'Keep open', disabled: death }]} onChange={(x) => setEnds(x === 'yes')} /></Form.Item>
          <Form.Item name="reason" label="Reason" rules={why('Reason')}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>
          {together && <Form.Item name="supervisor_id" label="Supervisor who decided with you" rules={[{ required: true, message: 'Supervisor is required.' }]}><UserInput roles={SUPERVISES} /></Form.Item>}
          {plan && ends && <Form.Item name="again" label="Open a referral with the new health plan?" rules={[{ required: true, message: 'Answer is required.' }]}><Choose options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} onChange={setAgain} /></Form.Item>}
          {plan && ends && again === 'yes' && <Form.Item name="new_payer_id" label="New health plan" rules={[{ required: true, message: 'New health plan is required.' }]} extra="Nothing is copied from the old plan’s forms."><LookupInput object="payer" /></Form.Item>}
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
          <Form.Item name="reason" label="Reason for closing instead of a new request or an appeal" rules={why('Reason')}><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={1000} /></Form.Item>
        </Ask>
      )}
    </>
  );
}
