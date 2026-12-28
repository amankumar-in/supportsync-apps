// SupportSync locked for staff: the page stays behind it, blurred past reading, with the logo, who is signed in, and unlocking with a passkey or the password. See lib/lock.ts.
// Precedent: the lock of a password manager's web app (the app stays, its content cannot be read).
import { useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Form, Input, Modal } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { API_URL } from '../config';
import { activeAgency, api, ApiError } from '../lib/api';
import { lastActivity, markActivity, signInUrl, watchActivity } from '../lib/activity';
import { isLocked, lockedByHand, lockScreen, screenUnlocked, useLocked } from '../lib/lock';
import { askPasskey, passkeysWork, useKeyHome, type PasskeyRequest } from '../lib/passkey';
import { leave, people, useAlone } from '../lib/offline';
import { dropTyped, holdTyped, keepTyped } from '../lib/typed';
import { useOnline } from '../lib/connection';
import { BrandLogo } from './Brand';
import { Face } from '../ui/Face';
import { Icon } from '../ui/Icon';
import { askSso } from '../lib/sso';
import '../styles/lock.css';

export function ScreenLock() {
  const locked = useLocked(); const alone = useAlone(); const minutes = useRef(15); const warn = useRef(60); const [left, setLeft] = useState<number | null>(null); const ends = useRef<number | null>(null); const told = useRef(0); const [ending, setEnding] = useState<number | null>(null);
  useEffect(() => {
    watchActivity(); if (!isLocked()) markActivity();
    void api<{ idle_minutes: number; warn_seconds?: number; typed_key: string; ends_at?: string | null }>('/api/session').then((s) => { void holdTyped(s.typed_key, activeAgency.get() ?? '').catch(() => undefined); minutes.current = s.idle_minutes; warn.current = s.warn_seconds ?? 60; ends.current = s.ends_at ? new Date(s.ends_at).getTime() : null; localStorage.setItem('supportsync.idle', String(s.idle_minutes)); }).catch(() => undefined);
    const timer = window.setInterval(() => {
      // The end after the longest time comes whatever the person does: told 10 minutes before, and once more at 2.
      const until = ends.current === null ? null : Math.ceil((ends.current - Date.now()) / 60_000); const step = until === null || until > 10 ? 0 : until > 2 ? 1 : 2;
      if (step > told.current) { told.current = step; setEnding(until); } else if (step) setEnding((was) => (was === null ? null : Math.max(until!, 0)));
      if (isLocked()) { setLeft(null); return; } const rest = Math.ceil((lastActivity() + minutes.current * 60_000 - Date.now()) / 1000);
      if (rest <= 0) { setLeft(null); lockScreen(); } else setLeft(rest <= warn.current ? rest : null);
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);
  const stay = () => { markActivity(); setLeft(null); void api('/api/session').catch(() => undefined); };
  // The page for offline work has a lock of its own: this one needs the server.
  if (alone) return null;
  if (locked) return <Locked />;
  const again = async () => { await fetch(`${API_URL}/api/auth/sign-out`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => undefined); location.assign(signInUrl('session_expired')); };
  if (ending !== null && left === null) return <Modal open title="Your sign-in ends soon" closable={false} mask={{ closable: false }} onCancel={() => setEnding(null)} footer={<><Button data-saves onClick={() => void again()}>Sign in again now</Button><Button type="primary" autoFocus onClick={() => setEnding(null)}>Keep working</Button></>}>
    <p role="status">{ending > 0 ? `For security, it ends in ${ending} ${ending === 1 ? 'minute' : 'minutes'}. Save your work, and then sign in again.` : 'For security, it ends now. Save your work, and then sign in again.'}</p>
  </Modal>;
  return <Modal open={left !== null} title="SupportSync is about to lock" closable={false} mask={{ closable: false }} onCancel={stay} footer={<><Button onClick={() => { setLeft(null); lockScreen(true, true); }}>Lock now</Button><Button type="primary" autoFocus onClick={stay}>Stay signed in</Button></>} destroyOnHidden>
    <p aria-hidden>{`It locks in ${left ?? 0} seconds. What you typed stays on the page.`}</p>
    {/* Screen readers hear it when it opens and near the end, not every second. */}
    <span className="ss-sr-only" role="status" aria-live="assertive">{left === null ? '' : left > 15 ? 'SupportSync is about to lock. Press Stay signed in to go on.' : 'SupportSync locks in 15 seconds.'}</span>
  </Modal>;
}

interface Ways { name: string; /** How this sign-in was made: the lock asks for the same. */ method?: 'password' | 'passkey' | 'sso'; passkey: PasskeyRequest | null; password: boolean; sso: { id: string; name: string } | null }
function Locked() {
  const client = useQueryClient(); const [ways, setWays] = useState<Ways | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [unreached, setUnreached] = useState<string | null>(null); const [form] = Form.useForm<{ password: string }>();
  const gone = () => { const to = signInUrl('session_expired'); void keepTyped().finally(() => { screenUnlocked(); location.assign(to); }); };
  // Asked again after a wrong password, so it has a message of its own: what was said about the password stays on the page.
  const load = () => api<Ways>('/api/session/unlock').then((w) => { setUnreached(null); setWays(w); }).catch((e: unknown) => { if (e instanceof ApiError && e.status === 401) gone(); else setUnreached(e instanceof Error ? e.message : 'Could not reach the server.'); });
  useEffect(() => {
    // Everything else on the page is blurred past reading and out of reach, also for a screen reader (inert) and for printing (lock.css).
    const root = document.documentElement; const title = document.title; root.classList.add('ss-is-locked'); document.title = 'SupportSync is locked';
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
  const work = async () => { setBusy(true); setProblem(null); try { const a = await askSso(ways!.sso!, 'unlock'); if (a?.ok) { markActivity(); screenUnlocked(); void client.invalidateQueries(); } else if (a) setProblem(a.message); } catch (e) { setProblem((e as Error).message); } finally { setBusy(false); } };
  const other = async (to = '/sign-in?reason=out') => { dropTyped(); await leave(false); await fetch(`${API_URL}/api/auth/sign-out`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => undefined); activeAgency.clear(); screenUnlocked(); location.assign(to); };
  // Without a connection nobody can unlock the app. The offline work of this device opens alone, with its own password, and the app behind it stays locked.
  const online = useOnline(); const [kept, setKept] = useState(false); useEffect(() => { if (!online) void people().then((list) => setKept(list.length > 0), () => undefined); else void load(); }, [online]); // eslint-disable-line react-hooks/exhaustive-deps -- asked again when the connection is back
  const second = ways?.password === true; const home = useKeyHome(); const byKey = Boolean(ways?.passkey) && passkeysWork() && !home;
  return createPortal(
    <div className="ss-lock" role="dialog" aria-modal="true" aria-labelledby="ss-lock-title">
      <div className="ss-lock-box">
        {ways ? <Face name={ways.name} size="head" /> : <BrandLogo tone="auto" className="ss-lock-logo" />}
        <h1 id="ss-lock-title">{ways?.name ?? 'SupportSync is locked'}</h1>
        <p className="ss-lock-why">{lockedByHand() ? 'You locked SupportSync.' : `Locked after ${localStorage.getItem('supportsync.idle') ?? 15} minutes without use.`} Your page is as you left it.</p>
        {(problem ?? unreached) && <Alert type="error" showIcon title={problem ?? unreached} className="ss-gap-bottom" />}
        {!online && kept && <Button type="primary" size="large" block onClick={() => location.assign('/offline')} className="ss-gap-bottom">Open offline work</Button>}
        {ways && !ways.password && !ways.sso && !passkeysWork() && <Alert type="info" showIcon title="This browser cannot use your passkey. Sign out, or open SupportSync in a current version of Chrome, Edge, Safari or Firefox." />}
        {ways && !ways.password && !ways.sso && home && passkeysWork() && <Alert type="info" showIcon title={<>{`Your passkey works only at ${new URL(home).host}.`} <a href={home}>Open it there</a></>} />}
        {ways?.password && <Form form={form} layout="vertical" requiredMark={false} onFinish={(v) => void open(v)}>
          <Form.Item name="password" label="Password" rules={[{ required: true, message: 'Password is required.' }]}><Input.Password size="large" autoComplete="current-password" autoFocus maxLength={200} /></Form.Item>
          <Button type="primary" size="large" block htmlType="submit" loading={busy}>Unlock</Button>
        </Form>}
        {byKey && <Button type={second ? 'default' : 'primary'} size="large" block autoFocus={!second} loading={busy} onClick={() => void touch()} icon={<Icon name="face" size={20} />} className={second ? 'ss-gap-top' : undefined}>Use passkey</Button>}
        {ways?.sso && <Button type={byKey || ways.password ? 'default' : 'primary'} size="large" block className="ss-gap-top" loading={busy} onClick={() => void work()}>{`Unlock with ${ways.sso.name}`}</Button>}
        {ways && (ways.password || ways.sso || byKey) && <p className="ss-lock-rule">{ways.method === 'passkey' ? 'You signed in with your passkey, so your passkey unlocks it.' : ways.method === 'sso' ? `You signed in with ${ways.sso?.name ?? 'your work account'}, so that unlocks it.` : 'You signed in with your password, so your password unlocks it.'}</p>}
        <div className="ss-lock-foot"><Button type="link" onClick={() => void other()}>Sign out</Button>{ways?.password && <Button type="link" onClick={() => void other('/forgot-password')}>Forgot password?</Button>}</div>
      </div>
    </div>, document.body);
}
