// After single sign-on without a second step at the provider: the person's own passkey is the second step.
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { Alert, Button, Spin } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { API_URL } from '../config';
import { api } from '../lib/api';
import { addPasskey, askPasskey, passkeysWork, type PasskeyRequest } from '../lib/passkey';
import { enter } from '../lib/sign-in';
import { AuthLayout } from './AuthLayout';
import { useSignInWords } from './auth-words';

export function SignInConfirmPage() {
  const [params] = useSearchParams(); const navigate = useNavigate(); const client = useQueryClient(); const { w } = useSignInWords(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['sign-in-confirm'], gcTime: 0, retry: false, queryFn: () => api<{ name: string; needed: boolean; passkey: PasskeyRequest | null; may_add: boolean }>('/api/session/confirm') }); const d = q.data;
  const run = async (work: () => Promise<boolean>) => { setBusy(true); setError(null); try { if (await work()) navigate(await enter(client, params.get('next')), { replace: true }); } catch (e) { setError(e instanceof Error ? e.message : w.failed); void q.refetch(); } finally { setBusy(false); } };
  const confirm = () => run(async () => { const answer = await askPasskey(d!.passkey!); if (!answer) return false; await api('/api/session/confirm', { json: { passkey: answer } }); return true; });
  const out = async () => { await fetch(`${API_URL}/api/auth/sign-out`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => undefined); navigate('/sign-in', { replace: true }); };
  return (
    <AuthLayout title={w.twoStep}>
      <h1 className="ss-auth-title">{w.twoStep}</h1>
      {(error || q.error) && <Alert type="error" showIcon title={error ?? w.failed} className="ss-gap-bottom" />}
      {q.isPending ? <Spin /> : d && (!passkeysWork() ? <Alert type="info" showIcon title={w.noPasskeys} /> : d.passkey ? <>
        <p className="ss-auth-lede">{w.confirmKey}</p><Button type="primary" size="large" block autoFocus loading={busy} onClick={() => void confirm()}>{w.passkey}</Button>
      </> : d.may_add ? <>
        <p className="ss-auth-lede">{w.firstKey}</p><Button type="primary" size="large" block autoFocus loading={busy} onClick={() => void run(() => addPasskey('Passkey'))}>{w.addKey}</Button>
      </> : <Alert type="info" showIcon title={w.askAdmin} />)}
      <p className="ss-auth-note"><Button type="link" className="ss-auth-link-button" onClick={() => void out()}>{w.signOut}</Button></p>
    </AuthLayout>
  );
}
