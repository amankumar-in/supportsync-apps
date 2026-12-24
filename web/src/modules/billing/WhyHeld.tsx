// "Why?" on a hold (TELE-186, 187): the rule that holds the charge, who fixes it, what to do, and a task for it. Nothing here uses AI.
// Precedents: the edit explanations of Waystar and the "Why is this on hold" panel of Tebra.
import { App, Button, Popover } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { agencyToday } from '../../lib/format';
import type { Charge, Finding } from './types';
import { correctionFor } from './corrections';

export function WhyHeld({ charge, finding, next }: { charge: Charge; finding: Finding; /** The words of the button that fixes it, when there is one. */ next: string | null }) {
  const { meta, can } = useMeta(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [made, setMade] = useState(false);
  const create = async () => {
    setBusy(true);
    try { await api('/api/o/task', { json: { subject: `Clear the hold on charge ${charge.number}: ${finding.code.replace(/_/g, ' ').replace(':', ', ')}`.slice(0, 200), member_id: charge.member_id, assignee_id: meta.user.id, due_date: agencyToday() } }); setMade(true); void message.success('Task created'); }
    catch (e) { void message.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Popover trigger="click" title="Why this is held" content={
      <div className="bl-why">
        <p><b>Rule</b> {finding.code.replace(/_/g, ' ').replace(':', ', ')}</p>
        <p>{finding.message}</p>
        {finding.owner && <p><b>Who fixes it</b> {finding.owner}</p>}
        <p><b>What to do next</b> {next ? `Use “${next}”, then the charge is checked again.` : `${correctionFor(finding.code).correction} The charge is then checked again.`}</p>
        <p><b>Source</b> {correctionFor(finding.code).source}</p>
        {can('task.create') && <Button size="small" loading={busy} disabled={made} onClick={() => void create()}>{made ? 'Task created' : 'Create task'}</Button>}
      </div>}>
      <Button size="small" type="link">Why?</Button>
    </Popover>
  );
}
