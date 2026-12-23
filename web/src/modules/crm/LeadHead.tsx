// The next step on a lead: accept it while nobody owns it, then turn it into a member or a partner.
import { App, Button } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { useInvalidateRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import type { RecordHead } from '../registry';
import { ConvertLeadButton } from './ConvertLead';

const over = (lead: RecordRow) => lead.result === 'won' || lead.result === 'lost';
const waits = (lead: RecordRow) => !lead.owner_id && !over(lead);

function AcceptLead({ lead }: { lead: RecordRow }) {
  const { message } = App.useApp(); const invalidate = useInvalidateRecords(); const [busy, setBusy] = useState(false);
  const accept = async () => {
    setBusy(true);
    try { await api('/api/actions/accept_lead', { json: { lead_id: lead.id } }); message.success('Lead accepted'); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not accept the lead.'); } finally { setBusy(false); invalidate(); }
  };
  return <Button type="primary" loading={busy} onClick={() => void accept()}>Accept lead</Button>;
}

function About({ lead }: { lead: RecordRow }) {
  const { option } = useMeta(); const labels = lead._labels as Record<string, string | null> | undefined;
  return <>{[`Lead ${String(lead.number ?? '')}`, option('lead_type', lead.type)?.label, lead.type === 'member' ? 'Contains health information' : null, lead.queue_id && !lead.owner_id ? `Waiting in ${labels?.queue_id ?? 'a queue'}` : null].filter(Boolean).join(' · ')}</>;
}

export const leadHead = (lead: RecordRow, can: (permission: string) => boolean): RecordHead => ({
  about: <About lead={lead} />,
  buttons: !can('lead.edit') || over(lead) ? null : waits(lead) ? <AcceptLead lead={lead} /> : <ConvertLeadButton lead={lead} main />,
  folded: can('lead.edit') && waits(lead) ? <ConvertLeadButton lead={lead} /> : null,
});
