// The notice that must go with substance use treatment records (42 CFR 2.32): open the page, send it along, confirm it.
import { App, Button, Checkbox } from 'antd';
import { useState } from 'react';
import { download } from '../../../lib/api';
import { errorText } from '../api';

export function Part2Notice({ memberId, recipientName, organizationId, purpose, value, onChange, id }: { memberId: string; recipientName?: string | null; organizationId?: string | null; purpose?: string | null; value?: boolean; onChange?: (v: boolean) => void; id?: string }) {
  const { message } = App.useApp(); const [busy, setBusy] = useState(false);
  const get = async () => {
    setBusy(true); const q = new URLSearchParams(); if (recipientName?.trim()) q.set('recipientName', recipientName.trim()); if (organizationId) q.set('recipientOrganizationId', organizationId); if (purpose) q.set('purpose', purpose);
    try { await download(`/api/clinical/members/${memberId}/part2-notice?${q}`); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="cp-part2">
      <div><b>Notice for substance use treatment records</b><span>Send this page with the records. It holds the federal notice and the scope of the consent.</span></div>
      <Button size="small" loading={busy} onClick={() => void get()}>Download notice page</Button>
      <Checkbox id={id} checked={value === true} onChange={(e) => onChange?.(e.target.checked)}>The notice page goes with the records</Checkbox>
    </div>
  );
}
