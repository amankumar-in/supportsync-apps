import { Alert, Button, Form, Input, Popover, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api';
import { BrandLogo } from '../shell/Brand';

const YEAR = new Date().getFullYear();

export function SignInPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timedOut = params.get('reason') === 'idle';

  const submit = async (values: { email: string; password: string }) => {
    setBusy(true);
    setError(null);
    try {
      await api('/api/auth/sign-in/email', { json: { email: values.email.trim().toLowerCase(), password: values.password } });
      client.clear();
      const next = params.get('next');
      navigate(next && next.startsWith('/') && !next.startsWith('//') ? next : '/', { replace: true });
    } catch (e) {
      setError(e instanceof ApiError && e.status === 401 ? 'That email and password don’t match an account. Check them and try again.' : e instanceof ApiError && e.status === 429 ? 'Too many attempts. Wait a minute, then try again.' : e instanceof Error ? e.message : 'We couldn’t sign you in. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const resetHelp = (
    <div className="ss-auth-help">
      <Typography.Paragraph>Your agency’s SupportSync administrator resets passwords and sends invitations.</Typography.Paragraph>
      <Typography.Paragraph type="secondary">Ask them to send you a reset link. For your security, our support team can’t reset a password without your administrator.</Typography.Paragraph>
    </div>
  );

  return (
    <div className="ss-auth">
      <aside className="ss-auth-panel" aria-label="About SupportSync">
        <BrandLogo tone="reversed" className="ss-auth-logo" />
        <div className="ss-auth-statement">
          <h1 className="ss-auth-headline">Coordinated care for Medi-Cal members across California.</h1>
          <p className="ss-auth-sub">Care management, scheduling, eligibility and claims for community care agencies, in one record.</p>
        </div>
        <img src="/brand/central-coast.svg" alt="" className="ss-auth-art" />
      </aside>

      <main className="ss-auth-main">
        <div className="ss-auth-form-wrap">
          <BrandLogo tone="default" className="ss-auth-logo-compact" />
          <h2 className="ss-auth-title">Sign in to SupportSync</h2>
          <p className="ss-auth-lede">Use the work email your agency set up for you.</p>
          {timedOut && <Alert type="info" showIcon title="You were signed out after 30 minutes without activity, to protect member information." className="ss-gap-bottom" />}
          {error && <Alert type="error" showIcon title={error} className="ss-gap-bottom" />}
          <Form layout="vertical" onFinish={submit} requiredMark={false} autoComplete="on" className="ss-auth-form">
            <Form.Item label="Work email" name="email" rules={[{ required: true, message: 'Enter your work email.' }, { type: 'email', message: 'Enter an email address like name@agency.org.' }]}>
              <Input autoComplete="username" inputMode="email" autoFocus size="large" placeholder="name@agency.org" />
            </Form.Item>
            <Form.Item label="Password" name="password" rules={[{ required: true, message: 'Enter your password.' }]} className="ss-auth-password">
              <Input.Password autoComplete="current-password" size="large" />
            </Form.Item>
            <div className="ss-auth-forgot-row">
              <Popover trigger="click" placement="bottomRight" title="Forgot your password?" content={resetHelp}>
                <Button type="link" size="small" className="ss-auth-forgot">Forgot password?</Button>
              </Popover>
            </div>
            <Button type="primary" htmlType="submit" block size="large" loading={busy}>Sign in</Button>
          </Form>
          <p className="ss-auth-note">New staff member? Your administrator sends you an invitation by email.</p>
        </div>
        <footer className="ss-auth-footer">
          <span>© {YEAR} SupportSync</span>
          <span aria-hidden="true">·</span>
          <span>For authorized agency staff. Access to member records is logged.</span>
        </footer>
      </main>
    </div>
  );
}
