// Tell the agency about somebody who could use help. Precedent: the "refer a friend" form of member portals.
import { useState } from 'react';
import { App, Button, Card, Checkbox, Input } from 'antd';
import { papi } from './api';
import { usePortal } from './context';
import { say } from './say';

const empty = { first_name: '', last_name: '', phone: '', note: '', agreed: false };

export function ReferCard() {
  const { t } = usePortal(); const { message } = App.useApp(); const [f, setF] = useState(empty); const [busy, setBusy] = useState(false); const [sent, setSent] = useState(false);
  const set = (patch: Partial<typeof empty>) => setF((now) => ({ ...now, ...patch }));
  const send = async () => {
    setBusy(true);
    try { await papi('/api/portal/refer', { json: f }); setF(empty); setSent(true); } catch (e) { void message.error(say(e, t)); } finally { setBusy(false); }
  };
  if (sent) return <Card><p role="status">{t.referSent}</p><Button onClick={() => setSent(false)}>{t.referAnother}</Button></Card>;
  return (
    <Card>
      <p>{t.referIntro}</p>
      <label className="pt-label" htmlFor="pt-refer-first">{t.referFirst}</label><Input id="pt-refer-first" size="large" autoComplete="off" value={f.first_name} onChange={(e) => set({ first_name: e.target.value })} />
      <label className="pt-label" htmlFor="pt-refer-last">{t.referLast}</label><Input id="pt-refer-last" size="large" autoComplete="off" value={f.last_name} onChange={(e) => set({ last_name: e.target.value })} />
      <label className="pt-label" htmlFor="pt-refer-phone">{t.referPhone}</label><Input id="pt-refer-phone" size="large" type="tel" autoComplete="off" value={f.phone} onChange={(e) => set({ phone: e.target.value })} />
      <label className="pt-label" htmlFor="pt-refer-note">{t.referNote}</label><Input.TextArea id="pt-refer-note" rows={3} maxLength={500} value={f.note} onChange={(e) => set({ note: e.target.value })} />
      <p><Checkbox checked={f.agreed} onChange={(e) => set({ agreed: e.target.checked })}>{t.referAgreed}</Checkbox></p>
      <Button type="primary" size="large" block loading={busy} disabled={!f.first_name.trim() || !f.phone.trim() || !f.agreed} onClick={() => void send()}>{t.send}</Button>
    </Card>
  );
}
