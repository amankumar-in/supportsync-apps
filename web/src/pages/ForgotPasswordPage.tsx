// "Forgot password": the person enters their work email and gets a link that works once, for 30
// minutes. The answer is the same whether or not the email has an account, so it reveals nothing.
import { Alert, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, ApiError } from '../lib/api';
import { AuthLayout } from './AuthLayout';

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (values: { email: string }) => {
    setBusy(true); setError(null);
    try {
      await api('/api/auth/request-password-reset', { json: { email: values.email.trim().toLowerCase(), redirectTo: `${location.origin}/reset-password` } });
      setSent(true);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 429 ? 'Too many attempts. Wait 1 minute and try again.' : 'Could not send reset link.');
    } finally { setBusy(false); }
  };
  return (
    <AuthLayout>
          <h1 className="ss-auth-title">Reset password</h1>
          {sent ? (
            <>
              <Alert type="success" showIcon title="Check your email" description="The reset link works once and expires in 30 minutes." />
              <p className="ss-auth-note"><Link to="/sign-in">Back to sign in</Link></p>
            </>
          ) : (
            <>
              {error && <Alert type="error" showIcon title={error} className="ss-gap-bottom" />}
              <Form layout="vertical" onFinish={submit} requiredMark={false} className="ss-auth-form">
                <Form.Item label="Work email" name="email" rules={[{ required: true, message: 'Work email is required.' }, { type: 'email', message: 'Enter a valid email address.' }]}>
                  <Input autoComplete="username" inputMode="email" autoFocus size="large" placeholder="name@agency.org" />
                </Form.Item>
                <Button type="primary" htmlType="submit" block size="large" loading={busy}>Send reset link</Button>
              </Form>
              <p className="ss-auth-note"><Link to="/sign-in">Back to sign in</Link></p>
            </>
          )}
    </AuthLayout>
  );
}
