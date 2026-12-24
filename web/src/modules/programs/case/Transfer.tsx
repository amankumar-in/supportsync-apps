// Moving a member between Enhanced Care Management and Complex Care Management. The first program goes on until the plan's written acceptance is recorded with its date.
import { AiTextItem } from '../../ai/AiTextItem';
import { Form, Input } from 'antd';
import { useState } from 'react';
import { DateInput, UserInput } from '../../../platform/FieldInput';
import { Choose } from '../../../ui/Choose';
import { act } from '../../cards/data';
import { Ask } from '../Ask';
import { need } from '../FormPanel';
import type { CaseProgram, CaseWorkView } from './data';

export function RequestTransfer({ d, onClose }: { d: CaseWorkView; onClose: () => void }) {
  const to = d.transfer_to;
  return (
    <Ask title="Request transfer" ok="Save request" done="Transfer request saved" onClose={onClose} initial={{ to_program_id: to.length === 1 ? to[0]!.id : undefined, owner_user_id: d.episode.care_manager_id ?? undefined }}
      run={(v) => act('request_program_transfer', { episode_id: d.episode.id, to_program_id: v.to_program_id, reason: v.reason, owner_user_id: v.owner_user_id })}>
      <p className="pr-lead">{d.program!.name} stays open until the plan accepts in writing. Send the request to the plan yourself.</p>
      <Form.Item name="to_program_id" label="Transfer to" rules={need('Transfer to')}><Choose options={to.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
      <AiTextItem name="reason" label="Reason" memberId={d.episode.member_id} rules={need('Reason')} rows={3} maxRows={8} maxLength={2000} />
      <Form.Item name="owner_user_id" label="Responsible until the plan answers" rules={need('Responsible person')}><UserInput /></Form.Item>
    </Ask>
  );
}

export function TransferAnswer({ t, from, today, onClose }: { t: NonNullable<CaseProgram['transfer']>; from: string; today: string; onClose: () => void }) {
  const [accepted, setAccepted] = useState<boolean | null>(null);
  return (
    <Ask title="Record the plan’s answer" ok="Save answer" done="Answer saved" onClose={onClose} run={(v) => act('decide_program_transfer', { transfer_id: t.id, accepted: v.accepted === 'yes', reference: v.reference, effective_on: v.accepted === 'yes' ? v.effective_on : null, reason: v.accepted === 'yes' ? null : v.reason })}>
      <Form.Item name="accepted" label={`Did the plan accept the transfer to ${t.to}?`} rules={need('Answer')}><Choose options={[{ value: 'yes', label: 'Accepted' }, { value: 'no', label: 'Not accepted' }]} onChange={(x) => setAccepted(x === 'yes')} /></Form.Item>
      <Form.Item name="reference" label="Plan’s written answer" rules={need('Plan’s written answer')}><Input maxLength={250} placeholder="Letter of Jan 5, 2027, or a reference number" /></Form.Item>
      {accepted === true && <Form.Item name="effective_on" label="Effective date" rules={need('Effective date')} extra={`On this day the case in ${from} closes and one in ${t.to} opens.`}><DateInput disabledDate={(x) => x.format('YYYY-MM-DD') < today} /></Form.Item>}
      {accepted === false && <Form.Item name="reason" label="Reason the plan gave" rules={need('Reason')} extra={`The member stays in ${from}, and a supervisor reviews what comes next.`}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={500} /></Form.Item>}
    </Ask>
  );
}
