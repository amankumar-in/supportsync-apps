// The one sign-in for staff, members and helpers. Where each goes is decided by the server after the password (lib/sign-in.ts).
import { Alert, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../lib/api';
import { passkeyBefore, passkeysWork, signInWithPasskey, useKeyHome } from '../lib/passkey';
import { enter, signIn } from '../lib/sign-in';
import { hasTyped } from '../lib/typed';
import { forgetSso, goToSso, lastSso } from '../lib/sso';
import { Icon } from '../ui/Icon';
import { AuthLayout } from './AuthLayout';
import { useSignInWords } from './auth-words';

export function SignInPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { w } = useSignInWords();
  const known = (useLocation().state as { email?: string } | null)?.email;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Why the person was sent back here; the codes come from the server's automatic sign-out (auth/sessions.ts).
  const notice = params.get('reason') === 'out' ? w.signedOut : params.get('reason') === 'session_idle' ? w.idle : params.get('reason') === 'session_expired' ? w.ended : params.get('reason') === 'sso' ? w.ssoNeeded : params.get('reason') === 'agency' ? w.ssoElsewhere : null;
  // The work account this browser used last has a button of its own; everybody else finds theirs by email.
  const [work] = useState(lastSso); const next = params.get('next'); const ssoPage = `/sign-in/sso${next ? `?next=${encodeURIComponent(next)}` : ''}`;
  const withWork = async () => { if (!work) return; setBusy(true); setError(null); try { await goToSso(work, 'sign_in', { next }); } catch (e) { setBusy(false); if (e instanceof ApiError && e.code === 'SSO_OFF') { forgetSso(); navigate(ssoPage); } else say(e); } };
  const kept = hasTyped() ? w.kept : null;
  // The server's own sentence where it knows more: this way in stopped working, or the agency allows no sign-in from here.
  const refused = (e: unknown) => e instanceof ApiError && ['METHOD_OFF', 'OUTSIDE_US', 'PROVIDER_UNREACHABLE'].includes(e.code);
  const say = (e: unknown) => setError(!(e instanceof ApiError) ? w.failed : refused(e) ? e.message : e.status === 401 ? w.wrong : e.status === 429 ? w.tooMany : e.code === 'LOCKED_OUT' ? w.locked : e.status === 0 ? w.offline : w.failed);

  const submit = async (values: { email: string; password: string }) => {
    setBusy(true); setError(null);
    try { navigate(await signIn(client, values.email, values.password, params.get('next')), { replace: true }); }
    catch (e) { say(e); }
    finally { setBusy(false); }
  };
  // Staff, members and helpers who added a passkey to their account.
  const withPasskey = async () => {
    setBusy(true); setError(null);
    try { if (await signInWithPasskey()) navigate(await enter(client, params.get('next')), { replace: true }); }
    catch (e) { if (refused(e)) say(e); else setError(w.passkeyFailed); }
    finally { setBusy(false); }
  };

  // A browser that signed in with a passkey before is offered it first; the email stays under it (Shop and Gemini offer both ways on one page).
  const home = useKeyHome(); const [before] = useState(passkeyBefore); const works = passkeysWork() && !home; const first = works && before;
  const key = works && <Button size="large" block type={first ? 'primary' : 'default'} className={first ? undefined : 'ss-auth-other'} icon={<Icon name="face" size={20} />} disabled={busy} onClick={() => void withPasskey()}>{w.signInPasskey}</Button>;

  return (
    <AuthLayout title={w.signIn}>
      <h1 className="ss-auth-title">{w.signIn}</h1>
      {(notice || kept) && !error && <Alert type="info" showIcon title={[notice, kept].filter(Boolean).join(' ')} className="ss-gap-bottom" />}
      {error && <Alert type="error" showIcon title={error} className="ss-gap-bottom" />}
      {first && <>{key}<p className="ss-auth-or">{w.or}</p></>}
      <Form layout="vertical" size="large" onFinish={submit} initialValues={{ email: known }} requiredMark={false} autoComplete="on" className="ss-auth-form">
        <Form.Item label={w.email} name="email" rules={[{ required: true, message: w.emailNeeded }, { type: 'email', message: w.emailBad }]}>
          <Input autoComplete="username" inputMode="email" autoFocus />
        </Form.Item>
        <div className="ss-auth-password">
          <Form.Item label={w.password} name="password" rules={[{ required: true, message: w.passwordNeeded }]}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Link to="/forgot-password" className="ss-auth-forgot">{w.forgot}</Link>
        </div>
        <Button type={first ? 'default' : 'primary'} htmlType="submit" block loading={busy}>{w.signIn}</Button>
      </Form>
      {!first && key}
      {home && <p className="ss-auth-elsewhere">{w.passkeyElsewhere(new URL(home).host)} <a href={`${home}/sign-in${next ? `?next=${encodeURIComponent(next)}` : ''}`}>{w.openThere}</a></p>}
      {work && <Button size="large" block className="ss-auth-other" disabled={busy} onClick={() => void withWork()}>{w.signInWith(work.name)}</Button>}
      <div className="ss-auth-ways">
        {!work && <Link to={ssoPage}>{w.sso}</Link>}
        <Link to="/my/cant-sign-in">{w.cantSignIn}</Link>
      </div>
    </AuthLayout>
  );
}
