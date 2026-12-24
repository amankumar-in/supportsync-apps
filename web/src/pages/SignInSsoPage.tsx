// Single sign-on: the work email leads to the agency's own identity provider, and its answer comes back here. Precedent: the single sign-on page of Slack and of Google Workspace.
import { useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Form, Input, Spin } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { activeAgency, ApiError } from '../lib/api';
import { enter } from '../lib/sign-in';
import { findSso, finishSso, goToSso, ssoWay, tellOpener, type SsoProvider, type SsoPurpose } from '../lib/sso';
import { AuthLayout } from './AuthLayout';
import { useSignInWords } from './auth-words';

export function SignInSsoPage() {
  const [params] = useSearchParams(); const navigate = useNavigate(); const client = useQueryClient(); const { w } = useSignInWords(); const begun = useRef(false);
  const ticket = params.get('ticket'); const provider = params.get('provider'); const purpose = (params.get('purpose') ?? 'sign_in') as SsoPurpose; const small = purpose !== 'sign_in' || (Boolean(ticket || params.get('problem')) && ssoWay().purpose !== 'sign_in');
  const [error, setError] = useState<string | null>(params.get('problem') ? w.codeExpired : null); const [busy, setBusy] = useState(Boolean(ticket || provider)); const [choice, setChoice] = useState<SsoProvider[]>([]); const [email, setEmail] = useState('');
  // The server's sentence says what to do; only a lost connection has words of our own.
  const say = (e: unknown) => { const text = e instanceof ApiError ? (e.status === 0 ? w.offline : e.status === 429 ? w.tooMany : e.message) : w.failed; setBusy(false); setError(text); if (small) { tellOpener({ purpose: ssoWay().purpose, ok: false, message: text }); window.close(); } };
  useEffect(() => {
    if (begun.current) return; begun.current = true;
    if (ticket) void finishSso(ticket).then(async (a) => {
      if (a.purpose !== 'sign_in') { tellOpener(a); window.close(); setBusy(false); return; }
      if (a.agency_id) activeAgency.set(a.agency_id); navigate(await enter(client, ssoWay().next), { replace: true });
    }).catch(say);
    else if (provider) void goToSso({ id: provider }, purpose, { next: params.get('next') }).catch(say);
  // Runs once, when the page opens.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const go = async (p: SsoProvider, as: string) => { setBusy(true); setError(null); try { await goToSso(p, 'sign_in', { next: params.get('next'), email: as }); } catch (e) { say(e); } };
  const find = async (v: { email: string }) => {
    setBusy(true); setError(null); setChoice([]); setEmail(v.email);
    try { const found = await findSso(v.email); if (!found.length) { setBusy(false); setError(w.ssoNone); } else if (found.length === 1) await go(found[0]!, v.email); else { setChoice(found); setBusy(false); } } catch (e) { say(e); }
  };
  if (busy && (ticket || provider)) return <AuthLayout title={w.sso}><h1 className="ss-auth-title">{w.sso}</h1><p className="ss-auth-lede" role="status"><Spin size="small" /> {w.ssoWait}</p></AuthLayout>;
  if (small) return <AuthLayout title={w.sso}><h1 className="ss-auth-title">{w.sso}</h1>{error ? <Alert type="error" showIcon title={error} /> : <p className="ss-auth-lede">{w.ssoClose}</p>}</AuthLayout>;
  return (
    <AuthLayout title={w.sso} greet>
      <h1 className="ss-auth-title">{w.sso}</h1>
      <p className="ss-auth-lede">{w.ssoWhy}</p>
      {error && <Alert type="error" showIcon title={error} className="ss-gap-bottom" />}
      {choice.length > 1 ? choice.map((p) => <Button key={p.id} size="large" block className="ss-gap-bottom" onClick={() => void go(p, email)}>{p.agency ? `${p.agency}: ${p.name}` : p.name}</Button>)
        : <Form layout="vertical" size="large" onFinish={(v: { email: string }) => void find(v)} requiredMark={false} className="ss-auth-form">
          <Form.Item label={w.workEmail} name="email" rules={[{ required: true, message: w.emailNeeded }, { type: 'email', message: w.emailBad }]}><Input autoComplete="username" inputMode="email" autoFocus /></Form.Item>
          <Button type="primary" htmlType="submit" block loading={busy}>{w.verify}</Button>
        </Form>}
      <p className="ss-auth-note"><Link to="/sign-in">{w.otherWay}</Link></p>
    </AuthLayout>
  );
}
