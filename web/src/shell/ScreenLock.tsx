// The locked screen of staff: who is signed in, and unlocking with a passkey or the password. See lib/lock.ts.
import { useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Form, Input } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { API_URL } from '../config';
import { activeAgency, api, ApiError } from '../lib/api';
import { lastActivity, markActivity, signInUrl, watchActivity } from '../lib/activity';
import { isLocked, lockScreen, screenUnlocked, useLocked } from '../lib/lock';
import { askPasskey, passkeysWork, type PasskeyRequest } from '../lib/passkey';
import { leave, people, useAlone } from '../lib/offline';
import { dropTyped, holdTyped, keepTyped } from '../lib/typed';
import { useOnline } from '../lib/connection';
import '../styles/lock.css';

export function ScreenLock() {
  const locked = useLocked(); const alone = useAlone(); const minutes = useRef(15);
  useEffect(() => {
    watchActivity(); if (!isLocked()) markActivity();
    void api<{ idle_minutes: number; typed_key: string }>('/api/session').then((s) => { void holdTyped(s.typed_key, activeAgency.get() ?? '').catch(() => undefined); minutes.current = s.idle_minutes; localStorage.setItem('supportsync.idle', String(s.idle_minutes)); }).catch(() => undefined);
    const timer = window.setInterval(() => { if (!isLocked() && Date.now() - lastActivity() > minutes.current * 60_000) lockScreen(); }, 1000);
    return () => window.clearInterval(timer);
  }, []);
  // The page for offline work has a lock of its own: this one needs the server.
  return locked && !alone ? <Locked /> : null;
}

interface Ways { name: string; passkey: PasskeyRequest | null; password: boolean }
function Locked() {
  const client = useQueryClient(); const [ways, setWays] = useState<Ways | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [form] = Form.useForm<{ password: string }>();
  const gone = () => { const to = signInUrl('session_expired'); void keepTyped().finally(() => { screenUnlocked(); location.assign(to); }); };
  const load = () => api<Ways>('/api/session/unlock').then((w) => { setProblem(null); setWays(w); }).catch((e: unknown) => { if (e instanceof ApiError && e.status === 401) gone(); else setProblem(e instanceof Error ? e.message : 'Could not reach the server.'); });
  useEffect(() => {
    // Everything else on the page is out of sight and out of reach, also for a screen reader and for printing.
    const root = document.documentElement; const title = document.title; root.classList.add('ss-is-locked'); document.title = 'Locked';
    const others = () => [...document.body.children].filter((x) => !x.classList.contains('ss-lock')).forEach((x) => x.setAttribute('inert', ''));
    others(); const watch = new MutationObserver(others); watch.observe(document.body, { childList: true });
    return () => { watch.disconnect(); root.classList.remove('ss-is-locked'); document.title = title; [...document.body.children].forEach((x) => x.removeAttribute('inert')); };
  }, []);
  const open = async (proof: { password: string } | { passkey: object }) => {
    setBusy(true); setProblem(null);
    try { await api('/api/session/unlock', { json: proof }); markActivity(); screenUnlocked(); void client.invalidateQueries(); }
    catch (e) { if (e instanceof ApiError && e.status === 401) return gone(); setProblem('password' in proof && e instanceof ApiError && e.status === 400 ? 'The password is incorrect.' : e instanceof Error ? e.message : 'Could not unlock.'); form.resetFields(); void load(); }
    finally { setBusy(false); }
  };
  const touch = async () => { try { const answer = await askPasskey(ways!.passkey!); if (answer) await open({ passkey: answer }); } catch (e) { setProblem((e as Error).message); } };
  const other = async () => { dropTyped(); await leave(false); await fetch(`${API_URL}/api/auth/sign-out`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => undefined); activeAgency.clear(); screenUnlocked(); location.assign('/sign-in'); };
  // Without a connection nobody can unlock the app. The offline work of this device opens alone, with its own password, and the app behind it stays locked.
  const online = useOnline(); const [kept, setKept] = useState(false); useEffect(() => { if (!online) void people().then((list) => setKept(list.length > 0), () => undefined); else void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps -- asked again when the connection is back */ }, [online]);
  const byKey = Boolean(ways?.passkey) && passkeysWork();
  return createPortal(
    <div className="ss-lock" role="dialog" aria-modal="true" aria-labelledby="ss-lock-title">
      <div className="ss-lock-box">
        <h1 id="ss-lock-title">Screen locked</h1>
        {ways && <p className="ss-lock-who">Signed in as <strong>{ways.name}</strong></p>}
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        {!online && kept && <Button type="primary" size="large" block onClick={() => location.assign('/offline')} className="ss-gap-bottom">Open offline work</Button>}
        {byKey && <Button type="primary" size="large" block autoFocus loading={busy} onClick={() => void touch()} className="ss-gap-bottom">Unlock with passkey</Button>}
        {ways && !ways.password && !passkeysWork() && <Alert type="info" showIcon title="This browser cannot use your passkey. Sign out, or open SupportSync in a current version of Chrome, Edge, Safari or Firefox." />}
        {ways?.password && <Form form={form} layout="vertical" requiredMark={false} onFinish={(v) => void open(v)}>
          <Form.Item name="password" label="Password" rules={[{ required: true, message: 'Password is required.' }]}><Input.Password size="large" autoComplete="current-password" autoFocus={!byKey} maxLength={200} /></Form.Item>
          <Button type={byKey ? 'default' : 'primary'} size="large" block htmlType="submit" loading={busy}>Unlock</Button>
        </Form>}
        <Button type="link" className="ss-lock-other" onClick={() => void other()}>Sign out</Button>
      </div>
    </div>, document.body);
}
