// The second sign-in step: a six-digit code from the person's authenticator app, or one of their backup codes.
// Reached from Sign in when the account has two-step verification turned on.
import { Alert, Button, Checkbox, Form, Input } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, ApiError } from '../lib/api';
import { AuthLayout } from './AuthLayout';
import '../styles/security.css';

export function SignInVerifyPage() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [params] = useSearchParams();
  const [backup, setBackup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (values: { code: string; trust?: boolean }) => {
    setBusy(true); setError(null);
    try {
      const code = values.code.replace(/\s+/g, '');
      if (backup) await api('/api/auth/two-factor/verify-backup-code', { json: { code, trustDevice: Boolean(values.trust) } });
      else await api('/api/auth/two-factor/verify-totp', { json: { code, trustDevice: Boolean(values.trust) } });
      client.clear();
      const next = params.get('next');
      navigate(next && next.startsWith('/') && !next.startsWith('//') ? next : '/', { replace: true });
    } catch (e) {
      setError(e instanceof ApiError && e.status === 429 ? 'Too many attempts. Wait a few minutes and try again.' : e instanceof ApiError && e.status === 401 ? 'Sign-in expired. Start again.' : backup ? 'Backup code is invalid or already used.' : 'Verification code is incorrect.');
    } finally { setBusy(false); }
  };
  return (
    <AuthLayout greet>
      <h1 className="ss-auth-title">Two-step verification</h1>
      <p className="ss-auth-lede">{backup ? 'Each backup code works once.' : '6-digit code from your authenticator app.'}</p>
      {error && <Alert type="error" showIcon title={error} className="ss-gap-bottom" />}
      <Form layout="vertical" onFinish={(v) => void submit(v)} requiredMark={false} className="ss-auth-form" key={backup ? 'backup' : 'totp'}>
        <Form.Item label={backup ? 'Backup code' : 'Verification code'} name="code" rules={[{ required: true, message: backup ? 'Backup code is required.' : 'Verification code is required.' }, ...(backup ? [] : [{ pattern: /^\s*\d{3}\s?\d{3}\s*$/, message: 'Enter a valid 6-digit code.' }])]}>
          <Input autoComplete="one-time-code" inputMode={backup ? 'text' : 'numeric'} autoFocus size="large" maxLength={backup ? 20 : 7} placeholder={backup ? 'xxxxx-xxxxx' : '123 456'} />
        </Form.Item>
        <Form.Item name="trust" valuePropName="checked"><Checkbox>Trust this device for 30 days</Checkbox></Form.Item>
        <Button type="primary" htmlType="submit" block size="large" loading={busy}>Verify</Button>
      </Form>
      <p className="ss-auth-note">
        <Button type="link" className="ss-auth-link-button" onClick={() => { setBackup(!backup); setError(null); }}>{backup ? 'Use authenticator app' : 'Use a backup code'}</Button>
        {' · '}<Link to="/sign-in">Start again</Link>
      </p>
    </AuthLayout>
  );
}
