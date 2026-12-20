import { LockOutlined, MailOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Form, Input, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api';

export function SignInPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (values: { email: string; password: string }) => {
    setBusy(true);
    setError(null);
    try {
      await api('/api/auth/sign-in/email', { json: { email: values.email.trim().toLowerCase(), password: values.password } });
      client.clear();
      const next = params.get('next');
      navigate(next && next.startsWith('/') && !next.startsWith('//') ? next : '/', { replace: true });
    } catch (e) {
      setError(e instanceof ApiError && e.status === 401 ? 'The email or password is not right. Try again.' : e instanceof ApiError && e.status === 429 ? 'Too many tries. Wait a minute and try again.' : e instanceof Error ? e.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ss-auth">
      <div className="ss-auth-brand">
        <img src="/favicon.svg" alt="" className="ss-auth-logo" />
        <Typography.Title level={2} className="ss-auth-title">SupportSync</Typography.Title>
        <Typography.Paragraph className="ss-auth-tagline">Care management, scheduling and billing for community care agencies.</Typography.Paragraph>
      </div>
      <Card className="ss-auth-card">
        <Typography.Title level={4}>Sign in</Typography.Title>
        {error && <Alert type="error" showIcon title={error} className="ss-gap-bottom" />}
        <Form layout="vertical" onFinish={submit} requiredMark={false} autoComplete="on">
          <Form.Item label="Work email" name="email" rules={[{ required: true, message: 'Enter your email.' }, { type: 'email', message: 'Enter a valid email address.' }]}>
            <Input prefix={<MailOutlined />} autoComplete="username" inputMode="email" autoFocus size="large" />
          </Form.Item>
          <Form.Item label="Password" name="password" rules={[{ required: true, message: 'Enter your password.' }]}>
            <Input.Password prefix={<LockOutlined />} autoComplete="current-password" size="large" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block size="large" loading={busy}>Sign in</Button>
        </Form>
        <Typography.Paragraph type="secondary" className="ss-auth-note">
          Accounts are created by your agency’s administrator. If you cannot sign in, ask them to send you a new invitation or reset your password.
        </Typography.Paragraph>
      </Card>
    </div>
  );
}
