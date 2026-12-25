// “Check eligibility” for the members picked on the list (ELIG-097): one batch, shown with its totals on the Eligibility page.
import { SafetyCertificateOutlined } from '@ant-design/icons';
import { App, Button } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { count } from '../../lib/format';
import { useMeta } from '../../lib/meta';

export function CheckChosen({ ids, done }: { ids: string[]; done: () => void }) {
  const { can } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const [busy, setBusy] = useState(false);
  if (!can('eligibility.run')) return null;
  const run = async () => {
    setBusy(true);
    try {
      const { batch } = await api<{ batch: { id: string; number: string } }>('/api/eligibility/batches', { json: { kind: 'members', memberIds: ids } });
      void message.success(`Checking ${count(ids.length, 'member')}: batch ${batch.number}`); done(); navigate(`/eligibility?batch=${batch.id}`);
    } catch (e) { void message.error(e instanceof ApiError ? e.message : 'The check could not be started.'); } finally { setBusy(false); }
  };
  return <Button size="small" icon={<SafetyCertificateOutlined />} loading={busy} onClick={() => void run()}>Check eligibility</Button>;
}
