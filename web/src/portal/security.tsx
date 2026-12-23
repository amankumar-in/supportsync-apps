// Settings: where this person is signed in, signing out everywhere, and asking to stop a service.
// Precedent: MyChart's Security settings.
import { useQuery } from '@tanstack/react-query';
import { App, Button } from 'antd';
import { useNavigate } from 'react-router';
import { papi } from './api';
import { clockTime, longDate, usePortal } from './context';
import { Card } from './parts';
import { say } from './say';

export function SecurityCard() {
  const { t, lang } = usePortal(); const { message, modal } = App.useApp(); const navigate = useNavigate();
  const q = useQuery({ queryKey: ['portal-sign-ins'], queryFn: () => papi<{ sessions: Array<{ device: string; last_active: string; current: boolean }> }>('/api/portal/security') });
  const out = () => modal.confirm({
    title: t.signOutAllSure, okText: t.signOutAll, cancelText: t.cancel,
    onOk: () => papi('/api/portal/security/sign-out-all', { json: {} }).then(() => navigate('/my/sign-in')).catch((e: unknown) => void message.error(say(e, t))),
  });
  if (!q.data) return null;
  return (
    <Card title={t.signedInOn}>
      <ul className="pt-list">
        {q.data.sessions.map((s, i) => <li key={i}><span className="pt-list-main"><strong>{s.device}</strong><span className="pt-meta">{s.current ? t.thisDevice : `${longDate(s.last_active, lang)}, ${clockTime(s.last_active, lang)}`}</span></span></li>)}
      </ul>
      <Button size="large" onClick={out}>{t.signOutAll}</Button>
    </Card>
  );
}

export function StopServiceCard() {
  const { t } = usePortal(); const { message, modal } = App.useApp();
  const ask = () => modal.confirm({
    title: t.stopServiceSure, content: t.stopServiceWhat, okText: t.send, cancelText: t.cancel,
    onOk: () => papi('/api/portal/service/stop', { json: {} }).then(() => void message.success(t.stopServiceSent)).catch((e: unknown) => void message.error(say(e, t))),
  });
  return <Card><Button type="link" className="pt-link" onClick={ask}>{t.stopService}</Button></Card>;
}
