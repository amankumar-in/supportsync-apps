// A record that waits in a queue: who accepts it becomes its owner (precedent: Salesforce queues as record owners).
import { App, Button } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useInvalidateRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';

export function AcceptFromQueue({ object, record }: { object: 'contact' | 'organization' | 'opportunity' | 'crm_request'; record: RecordRow }) {
  const { message } = App.useApp(); const invalidate = useInvalidateRecords(); const [busy, setBusy] = useState(false);
  const accept = async () => {
    setBusy(true);
    try { await api('/api/actions/accept_from_queue', { json: { object, id: record.id } }); message.success('Accepted'); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not accept it.'); } finally { setBusy(false); invalidate(); }
  };
  return <Button type="primary" loading={busy} onClick={() => void accept()}>Accept</Button>;
}
