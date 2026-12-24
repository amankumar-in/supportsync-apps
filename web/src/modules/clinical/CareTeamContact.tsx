// A call to somebody on the care team who works elsewhere: the may-share check answers before anything is told, and the call is logged with it.
import { useQuery } from '@tanstack/react-query';
import { Checkbox, Form, Input } from 'antd';
import { useState } from 'react';
import { formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { Choose } from '../../ui/Choose';
import { Notice } from '../../ui/Page';
import { act } from '../cards/data';
import { Ask } from '../programs/Ask';
import { checkSharing } from './consents/data';
import { Part2Notice } from './consents/Part2Notice';
import { ShareDecisions } from './consents/ShareCheck';

export interface TeamContact { id: string; name: string; member_id?: string | null; organization_id?: string | null; phone?: string | null }
type Outcome = 'reached' | 'voicemail' | 'no_answer';

export function CallCareTeam({ person, memberId, onClose }: { person: TeamContact; memberId: string; onClose: () => void }) {
  const { picklist } = useMeta(); const [outcome, setOutcome] = useState<Outcome>('reached'); const [kinds, setKinds] = useState<string[]>([]);
  // General medical information is checked as soon as the dialog opens: the answer is there before the number is dialed.
  const asked = kinds.length ? kinds : ['general_medical'];
  const check = useQuery({ queryKey: ['share-check', memberId, person.id, asked], queryFn: () => checkSharing({ memberId, categories: asked, recipientName: person.name, recipientOrganizationId: person.organization_id ?? null, purpose: 'care_coordination' }) });
  const basis = useQuery({ queryKey: ['care-team-sharing', person.id], queryFn: () => act<{ call: string | null }>('show_care_team_sharing', { care_team_member_id: person.id }) });
  const refused = check.data && !check.data.allowed; const told = outcome === 'reached';
  return (
    <Ask title={`Call ${person.name}`} ok="Log call" done="Call logged" wide onClose={onClose} initial={{ outcome: 'reached', categories: [] }}
      run={(v) => act('log_care_team_call', { care_team_member_id: person.id, outcome: v.outcome, categories: told ? v.categories ?? [] : [], description: told ? v.description ?? '' : '', part2_notice: v.part2_notice === true })}>
      <p>{person.phone ? <a href={`tel:${person.phone}`}>{formatPhone(person.phone)}</a> : 'No phone number'}</p>
      {basis.data?.call && <Notice of={[{ tone: 'warn', title: 'Share nothing about the member', why: basis.data.call }]} />}
      {(check.isError || basis.isError) && <Notice of={[{ tone: 'bad', title: 'Sharing could not be checked', why: 'Share nothing about the member until it works.' }]} />}
      {check.data && !basis.data?.call && <div className="ss-gap-bottom"><ShareDecisions check={check.data} /></div>}
      <Form.Item name="outcome" label="Outcome" rules={[{ required: true, message: 'Outcome is required.' }]}><Choose<Outcome> onChange={setOutcome} options={[{ value: 'reached', label: 'Reached' }, { value: 'voicemail', label: 'Voicemail left' }, { value: 'no_answer', label: 'No answer' }]} /></Form.Item>
      {told && !basis.data?.call && <Form.Item name="categories" label="Information shared" extra={refused ? 'Leave out what is not allowed.' : 'Leave empty if nothing about the member was shared.'}><Checkbox.Group className="cp-kinds" onChange={(v) => setKinds(v as string[])} options={(picklist('disclosure_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>}
      {told && kinds.includes('sud_part2') && <Form.Item name="part2_notice" valuePropName="value" rules={[{ validator: (_, x) => (x ? Promise.resolve() : Promise.reject(new Error('Confirm that the notice was given.'))) }]}><Part2Notice memberId={memberId} recipientName={person.name} organizationId={person.organization_id} purpose="care_coordination" /></Form.Item>}
      {told && kinds.length > 0 && <Form.Item name="description" label="What was discussed" extra="Without clinical detail" rules={[{ required: true, whitespace: true, message: 'What was discussed is required.' }]}><Input.TextArea maxLength={2000} autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>}
    </Ask>
  );
}
