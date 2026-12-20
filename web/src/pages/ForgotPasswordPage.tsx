// "Forgot password": the person enters their work email and gets a link that works once, for 30
// minutes. The answer is the same whether or not the email has an account, so it reveals nothing.
import { Alert, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, ApiError } from '../lib/api';
import { BrandLogo } from '../shell/Brand';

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
      setError(e instanceof ApiError && e.status === 429 ? 'Too many attempts. Wait a minute, then try again.' : 'We could not send the link. Try again in a moment.');
    } finally { setBusy(false); }
  };
  return (
    <div className="ss-auth">
      <main className="ss-auth-main">
        <BrandLogo tone="default" className="ss-auth-logo" />
        <div className="ss-auth-form-wrap">
          <h1 className="ss-auth-title">Reset your password</h1>
          {sent ? (
            <>
              <Alert type="success" showIcon title="Check your email" description="If that address has a SupportSync sign-in, a reset link is on its way. It works once, for 30 minutes." />
              <p className="ss-auth-note"><Link to="/sign-in">Back to sign in</Link></p>
            </>
          ) : (
            <>
              <p className="ss-auth-lede">Enter your work email and we will send you a link to choose a new password.</p>
              {error && <Alert type="error" showIcon title={error} className="ss-gap-bottom" />}
              <Form layout="vertical" onFinish={submit} requiredMark={false} className="ss-auth-form">
                <Form.Item label="Work email" name="email" rules={[{ required: true, message: 'Enter your work email.' }, { type: 'email', message: 'Enter an email address like name@agency.org.' }]}>
                  <Input autoComplete="username" inputMode="email" autoFocus size="large" placeholder="name@agency.org" />
                </Form.Item>
                <Button type="primary" htmlType="submit" block size="large" loading={busy}>Send reset link</Button>
              </Form>
              <p className="ss-auth-note"><Link to="/sign-in">Back to sign in</Link></p>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
