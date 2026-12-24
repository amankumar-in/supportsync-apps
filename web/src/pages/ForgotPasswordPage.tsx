// "Forgot password": the person enters their email and gets a link that works once, for 30
// minutes. The answer is the same whether or not the email has an account, so it reveals nothing.
import { Alert, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, ApiError } from '../lib/api';
import { AuthLayout } from './AuthLayout';
import { useSignInWords } from './auth-words';

export function ForgotPasswordPage() {
  const { w } = useSignInWords();
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<'tooMany' | 'linkFailed' | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (values: { email: string }) => {
    setBusy(true); setError(null);
    try {
      await api('/api/auth/request-password-reset', { json: { email: values.email.trim().toLowerCase(), redirectTo: `${location.origin}/reset-password` } });
      setSent(true);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 429 ? 'tooMany' : 'linkFailed');
    } finally { setBusy(false); }
  };
  return (
    <AuthLayout title={w.reset}>
      <h1 className="ss-auth-title">{w.reset}</h1>
      {sent ? (
        <>
          <Alert type="success" showIcon title={w.linkSent} description={w.linkSentWhy} />
          <p className="ss-auth-note"><Link to="/sign-in">{w.back}</Link></p>
        </>
      ) : (
        <>
          {error && <Alert type="error" showIcon title={w[error]} className="ss-gap-bottom" />}
          <Form layout="vertical" size="large" onFinish={submit} requiredMark={false} className="ss-auth-form">
            <Form.Item label={w.email} name="email" rules={[{ required: true, message: w.emailNeeded }, { type: 'email', message: w.emailBad }]}>
              <Input autoComplete="username" inputMode="email" autoFocus />
            </Form.Item>
            <Button type="primary" htmlType="submit" block loading={busy}>{w.sendLink}</Button>
          </Form>
          <p className="ss-auth-note"><Link to="/sign-in">{w.back}</Link></p>
        </>
      )}
    </AuthLayout>
  );
}
