// The second sign-in step. Staff give the six-digit code of their authenticator app, or a backup code; a member or a helper, where
// their agency asks for it, gives the code we texted (modules/portal/second-step.ts). Which one is said by the server after the password.
import { Alert, Button, Checkbox, Form, Input } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, ApiError } from '../lib/api';
import { enter, textedCode } from '../lib/sign-in';
import { AuthLayout } from './AuthLayout';
import { useSignInWords } from './auth-words';
import '../styles/security.css';

export function SignInVerifyPage() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [params] = useSearchParams();
  const { w } = useSignInWords();
  const [days] = useState(textedCode); const texted = days !== null;
  const [backup, setBackup] = useState(false);
  const [busy, setBusy] = useState(false); const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const say = (e: unknown) => setError(e instanceof ApiError && e.status === 429 ? w.tooMany : e instanceof ApiError && ['METHOD_OFF', 'OUTSIDE_US'].includes(e.code) ? e.message : e instanceof ApiError && e.status === 401 && /cookie|session/i.test(e.message) ? w.codeExpired : w.codeWrong);
  const submit = async (values: { code: string; trust?: boolean }) => {
    setBusy(true); setError(null); setSent(false);
    try {
      const code = values.code.replace(/\s+/g, '');
      if (texted) await api('/api/auth/two-factor/verify-otp', { json: { code }, headers: values.trust ? { 'x-remember-device': '1' } : undefined });
      else await api(`/api/auth/two-factor/${backup ? 'verify-backup-code' : 'verify-totp'}`, { json: { code } });
      const to = await enter(client, params.get('next')); navigate(backup ? '/settings/security?backup=1' : to, { replace: true });
    } catch (e) { say(e); } finally { setBusy(false); }
  };
  const again = () => void api('/api/auth/two-factor/send-otp', { json: {} }).then(() => { setError(null); setSent(true); }).catch(say);
  // No device of staff is remembered in place of the second step (PLAT-108).
  const trust = days ? w.remember(days) : null;
  return (
    <AuthLayout title={w.twoStep} greet>
      <h1 className="ss-auth-title">{w.twoStep}</h1>
      <p className="ss-auth-lede">{texted ? w.textCode : backup ? w.backupOnce : w.appCode}</p>
      {error && <Alert type="error" showIcon title={error} className="ss-gap-bottom" />}
      {sent && <Alert type="success" showIcon title={w.sent} className="ss-gap-bottom" />}
      <Form layout="vertical" size="large" onFinish={(v) => void submit(v)} requiredMark={false} className="ss-auth-form" key={backup ? 'backup' : 'code'}>
        <Form.Item label={backup ? w.backupCode : w.code} name="code" rules={[{ required: true, message: w.codeNeeded }, ...(backup ? [] : [{ pattern: /^\s*\d{3}\s?\d{3}\s*$/, message: w.codeShort }])]}>
          <Input autoComplete="one-time-code" inputMode={backup ? 'text' : 'numeric'} autoFocus maxLength={backup ? 20 : 7} placeholder={backup ? 'xxxxx-xxxxx' : '123 456'} />
        </Form.Item>
        {trust && <Form.Item name="trust" valuePropName="checked"><Checkbox>{trust}</Checkbox></Form.Item>}
        <Button type="primary" htmlType="submit" block loading={busy}>{w.verify}</Button>
      </Form>
      <p className="ss-auth-note">
        {texted ? <Button type="link" className="ss-auth-link-button" onClick={again}>{w.again}</Button>
          : <Button type="link" className="ss-auth-link-button" onClick={() => { setBackup(!backup); setError(null); }}>{backup ? w.useApp : w.useBackup}</Button>}
        {' · '}<Link to="/sign-in">{w.startAgain}</Link>
      </p>
    </AuthLayout>
  );
}
