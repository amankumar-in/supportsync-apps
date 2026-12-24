// Settings: where this person is signed in, signing out everywhere, and asking to stop a service.
// Precedent: MyChart's Security settings.
import { startRegistration, type PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/browser';
import { useQuery } from '@tanstack/react-query';
import { App, Button } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { papi } from './api';
import { forgetPasskey, notePasskey, passkeysHere } from './passkeys-here';
import { clockTime, longDate, usePortal } from './context';
import { Card } from './parts';
import { say } from './say';

export function SecurityCard() {
  const [all, setAll] = useState(false); const { t, lang } = usePortal(); const { message, modal } = App.useApp(); const navigate = useNavigate();
  const q = useQuery({ queryKey: ['portal-sign-ins'], queryFn: () => papi<{ sessions: Array<{ device: string; last_active: string; current: boolean }> }>('/api/portal/security') });
  const out = () => modal.confirm({
    title: t.signOutAllSure, okText: t.signOutAll, cancelText: t.cancel,
    onOk: () => papi('/api/portal/security/sign-out-all', { json: {} }).then(() => navigate('/my/sign-in')).catch((e: unknown) => void message.error(say(e, t))),
  });
  if (!q.data) return null;
  return (
    <Card title={t.signedInOn}>
      <ul className="pt-list">
        {[...q.data.sessions].sort((a, b) => Number(b.current) - Number(a.current) || b.last_active.localeCompare(a.last_active)).slice(0, all ? undefined : 3).map((s, i) => <li key={i}><span className="pt-list-main"><strong>{s.device}</strong><span className="pt-meta">{s.current ? t.thisDevice : `${longDate(s.last_active, lang)}, ${clockTime(s.last_active, lang)}`}</span></span></li>)}
      </ul>
      {!all && q.data.sessions.length > 3 && <Button type="link" size="large" onClick={() => setAll(true)}>{t.showAllSignIns(q.data.sessions.length)}</Button>}
      <Button size="large" onClick={out}>{t.signOutAll}</Button>
      <p className="pt-quiet">{t.quickExitNote}</p>
    </Card>
  );
}

/** Sign-in with face, fingerprint or screen lock: more than one device, each listed and removable, so a lost phone locks nobody out. */
/** Makes a passkey on this device. False when the person closed their device's own prompt. */
export async function addPasskey(otherName: string): Promise<boolean> {
  const name = /iPhone|iPad/.exec(navigator.userAgent)?.[0] ?? (/Android/.test(navigator.userAgent) ? 'Android' : /Windows/.test(navigator.userAgent) ? 'Windows' : /Mac OS/.test(navigator.userAgent) ? 'Mac' : otherName);
  try {
    const optionsJSON = await papi<PublicKeyCredentialCreationOptionsJSON>('/api/auth/passkey/generate-register-options');
    await papi('/api/auth/passkey/verify-registration', { json: { response: await startRegistration({ optionsJSON }), name } });
  } catch (e) { if ((e as Error).name === 'NotAllowedError' || (e as Error).name === 'AbortError') return false; throw e; }
  notePasskey('held'); return true;
}

export function PasskeyCard() {
  const { t, lang } = usePortal(); const { message, modal } = App.useApp(); const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['portal-passkeys'], queryFn: () => papi<Array<{ id: string; name: string | null; createdAt: string | null }>>('/api/auth/passkey/list-user-passkeys') });
  const add = async () => {
    setBusy(true);
    try {
      // Closing the phone's own prompt is not a failure to report.
      if (await addPasskey(t.passkeyOther)) { void message.success(t.passkeyAdded); await q.refetch(); }
    } catch { void message.error(t.passkeyFailed); }
    finally { setBusy(false); }
  };
  const remove = (id: string) => modal.confirm({
    title: t.passkeyRemoveSure, okText: t.passkeyRemove, cancelText: t.cancel, okButtonProps: { danger: true },
    onOk: () => papi('/api/auth/passkey/delete-passkey', { json: { id } }).then(async () => { if (!(await q.refetch()).data?.length) forgetPasskey(); }).catch((e: unknown) => void message.error(say(e, t))),
  });
  if (!q.data || !passkeysHere()) return null;
  return (
    <Card title={t.passkeys}>
      <p className="pt-quiet">{t.passkeysWhat}</p>
      {q.data.length > 0 && (
        <ul className="pt-list">
          {q.data.map((k) => (
            <li key={k.id}>
              <span className="pt-list-main"><strong>{k.name ?? t.passkeyOther}</strong>{k.createdAt && <span className="pt-meta">{longDate(k.createdAt, lang)}</span>}</span>
              <Button size="large" onClick={() => remove(k.id)}>{t.passkeyRemove}</Button>
            </li>
          ))}
        </ul>
      )}
      <Button size="large" loading={busy} onClick={() => void add()}>{t.passkeyAdd}</Button>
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
