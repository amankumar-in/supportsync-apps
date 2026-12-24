// Choosing a new password from a reset link. The link works once; afterwards every other sign-in of
// that account is signed out.
import { Alert, Button, Form, Input } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, ApiError } from '../lib/api';
import { AuthLayout } from './AuthLayout';

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const bad = params.get('error') === 'INVALID_TOKEN' || !token;
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const proof = useQuery({ queryKey: ['reset-proof', token], enabled: !bad, queryFn: () => api<{ code_needed: boolean; app?: boolean }>('/api/portal/recovery/start', { json: { token } }) });
  const submit = async (values: { password: string; code?: string }) => {
    setBusy(true); setError(null);
    try { await api('/api/auth/reset-password', { json: { newPassword: values.password, token, code: values.code } }); setDone(true); }
    catch (e) { setError(e instanceof ApiError && /token/i.test(e.message) ? 'Reset link expired or already used.' : e instanceof Error ? e.message : 'Could not change password.'); }
    finally { setBusy(false); }
  };
  return (
    <AuthLayout>
          <h1 className="ss-auth-title">New password</h1>
          {bad ? (
            <>
              <Alert type="warning" showIcon title="Reset link expired or already used" description="Reset links work once and expire in 30 minutes." />
              <p className="ss-auth-note"><Link to="/forgot-password">Send a new link</Link></p>
            </>
          ) : done ? (
            <>
              <Alert type="success" showIcon title="Password changed" description="Other sessions are signed out." />
              <p className="ss-auth-note"><Link to="/sign-in">Sign in</Link></p>
            </>
          ) : (
            <>
              {error && <Alert type="error" showIcon title={error} className="ss-gap-bottom" />}
              <Form layout="vertical" onFinish={submit} requiredMark={false} className="ss-auth-form">
                <Form.Item label="New password" name="password" rules={[{ required: true, message: 'New password is required.' }, { min: 12, message: 'Password must be at least 12 characters.' }, { max: 128, message: 'Password must be 128 characters or fewer.' }]}>
                  <Input.Password autoComplete="new-password" size="large" autoFocus />
                </Form.Item>
                <Form.Item label="Confirm password" name="confirm" dependencies={['password']} rules={[{ required: true, message: 'Confirm password is required.' }, ({ getFieldValue }) => ({ validator: (_, v) => (!v || v === getFieldValue('password') ? Promise.resolve() : Promise.reject(new Error('Passwords do not match.'))) })]}>
                  <Input.Password autoComplete="new-password" size="large" />
                </Form.Item>
                {proof.data?.code_needed && <Form.Item label="Code" name="code" extra={proof.data.app ? 'From your authenticator app, or from your administrator.' : 'Your administrator gives you this code.'} rules={[{ required: true, message: 'Code is required.' }]}>
                  <Input inputMode="numeric" autoComplete="one-time-code" maxLength={10} size="large" />
                </Form.Item>}
                <Button type="primary" htmlType="submit" block size="large" loading={busy}>Change password</Button>
              </Form>
            </>
          )}
    </AuthLayout>
  );
}
