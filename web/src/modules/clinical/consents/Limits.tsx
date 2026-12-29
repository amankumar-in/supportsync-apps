// Whom the member asked us not to share with. It stands first on the member's documents, because it wins over all of it (api/src/modules/compliance/limits.ts).
// Precedent: the restriction banner in Epic's release of information; the words are those of the model privacy notice of HHS.
import { useQueryClient } from '@tanstack/react-query';
import { App, Form, Input } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { agencyToday, formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { RecordForm } from '../../../platform/RecordForm';
import { Rows, type RowItem } from '../../../ui/Cards';
import { MoreActions, Panel, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { Ask } from '../../programs/Ask';
import { usePickLabel } from '../shared';
import type { ConsentPanel, SharingLimit } from './data';

const caseOf = (id: string) => `/compliance/records/${id}`;
function useWhat() {
  const label = usePickLabel();
  return (l: SharingLimit): string => {
    if (l.who === 'health_plan') return l.care_from || l.care_to ? `Care ${[l.care_from && `from ${formatDate(l.care_from)}`, l.care_to && `to ${formatDate(l.care_to)}`].filter(Boolean).join(' ')}` : 'All care';
    return l.kinds.length ? l.kinds.map((k) => label('disclosure_category', k)).join(', ') : 'Everything';
  };
}

export function Limits({ limits }: { limits: ConsentPanel['limits'] }) {
  const { can } = useMeta(); const what = useWhat(); const navigate = useNavigate(); const [aside, setAside] = useState<SharingLimit | null>(null);
  if (!limits.list.length) return null;
  const row = (l: SharingLimit): RowItem => {
    const agreed = l.state === 'agreed'; const title = agreed ? `Do not share with ${l.name ?? 'this recipient'}` : l.name ? `Asked us not to share with ${l.name}` : 'Asked us to limit sharing'; const treats = l.who === 'organization' || l.who === 'person';
    const items = [...(l.open ? [{ key: 'open', label: 'Open request', onClick: () => navigate(caseOf(l.id)) }] : []), ...(agreed && treats && !l.aside_until && can('disclosure.create') ? [{ key: 'aside', label: 'Allow in an emergency', onClick: () => setAside(l) }] : [])];
    return {
      key: l.id, icon: agreed ? 'hand' : 'clock', tone: agreed ? 'warn' : 'none', title, ...(l.open ? { to: caseOf(l.id) } : {}),
      note: <>{agreed || l.name ? `${what(l)}. ` : l.asked ? `“${l.asked}” ` : ''}{l.aside_until ? <strong className="mpp-warn">Allowed for an emergency until {formatDateTime(l.aside_until)}</strong> : agreed ? `Since ${formatDate(l.since)}` : `Asked ${formatDate(l.since)}`}</>,
      end: agreed ? undefined : <Status tone="warn">Not answered yet</Status>, actions: items.length ? <MoreActions label={`More actions for ${title}`} items={items} /> : undefined,
    };
  };
  return (
    <Panel className="mpp-rows" title="Limits on sharing" count={limits.list.length}>
      <Rows label="Limits on sharing" items={limits.list.map(row)} />
      {aside && <Ask title={`Allow ${aside.name ?? 'this recipient'} for 24 hours`} ok="Allow for 24 hours" done="Allowed for 24 hours. The privacy officer was told." onClose={() => setAside(null)} run={(v) => act('set_limit_aside', { limit_id: aside.id, reason: v.reason })}>
        <p className="mpp-intro">Only for emergency treatment. Ask them not to share it further.</p>
        <Form.Item name="reason" label="What is the emergency, and who treats the member?" rules={[{ required: true, whitespace: true, message: 'Say what the emergency is.' }, { min: 5, message: 'Say a little more.' }]}><Input.TextArea rows={3} maxLength={500} /></Form.Item>
      </Ask>}
    </Panel>
  );
}

/** The member asked: whoever hears it writes it down, and the privacy officer answers. */
export function NewLimit({ memberId, memberName, onClose }: { memberId: string; memberName: string; onClose: () => void }) {
  const { can } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const client = useQueryClient();
  return <RecordForm object="records_request" open title="Record a request to limit sharing" ok="Save" notice={<p className="mpp-intro">Choose who not to share with, or write under Request details what the person said.</p>} defaults={{ member_id: memberId, kind: 'limit', requester: 'member', received_on: agencyToday() }} defaultLabels={{ member_id: memberName }} onClose={onClose}
    onSaved={(saved) => { void client.invalidateQueries({ queryKey: ['clinical'] }); if (can('records_request.view')) navigate(caseOf(saved.id)); else { onClose(); void message.success('Recorded. The privacy officer will answer it.'); } }} />;
}
