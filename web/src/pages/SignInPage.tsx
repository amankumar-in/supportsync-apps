import { Alert, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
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
  const [help, setHelp] = useState(false);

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

  return (
    <div className="ss-auth">
      <main className="ss-auth-main">
        <BrandLogo tone="auto" className="ss-auth-logo" />
        <div className="ss-auth-form-wrap">
          <h1 className="ss-auth-title">Sign in</h1>
          <p className="ss-auth-lede">Use the work email your agency set up for you.</p>
          {error && <Alert type="error" showIcon title={error} className="ss-gap-bottom" />}
          <Form layout="vertical" onFinish={submit} requiredMark={false} autoComplete="on" className="ss-auth-form">
            <Form.Item label="Work email" name="email" rules={[{ required: true, message: 'Enter your work email.' }, { type: 'email', message: 'Enter an email address like name@agency.org.' }]}>
              <Input autoComplete="username" inputMode="email" autoFocus size="large" placeholder="name@agency.org" />
            </Form.Item>
            <Form.Item label="Password" name="password" rules={[{ required: true, message: 'Enter your password.' }]} className="ss-auth-password">
              <Input.Password autoComplete="current-password" size="large" />
            </Form.Item>
            <div className="ss-auth-forgot-row">
              <Button type="link" size="small" className="ss-auth-forgot" aria-expanded={help} aria-controls="ss-reset-help" onClick={() => setHelp((open) => !open)}>Forgot password?</Button>
            </div>
            {help && (
              <div id="ss-reset-help" className="ss-auth-help" role="region" aria-label="Password help">
                <strong>Contact your agency’s SupportSync administrator.</strong>
                <span>They manage your account and can help you get back in. For your security, SupportSync staff can’t change your sign-in without your administrator.</span>
              </div>
            )}
            <Button type="primary" htmlType="submit" block size="large" loading={busy}>Sign in</Button>
          </Form>
          <p className="ss-auth-note">New to your agency? Your administrator will email you an invitation.</p>
        </div>
        <footer className="ss-auth-footer">
          <nav aria-label="About SupportSync" className="ss-auth-links">
            <Link to="/security">Security</Link>
          </nav>
          <p>© {YEAR} SupportSync. For authorized agency staff. Opening a member’s record is logged.</p>
        </footer>
      </main>

      <aside className="ss-auth-panel" aria-label="About SupportSync">
        <img src="/brand/central-coast.svg" alt="" className="ss-auth-map" />
        <div className="ss-auth-statement">
          <p className="ss-auth-eyebrow">For community care agencies</p>
          <p className="ss-auth-headline">One record for every member you&nbsp;serve.</p>
          <p className="ss-auth-sub">Referrals, care plans, visits, eligibility checks and claims, kept together for agencies working with Medi&#8209;Cal health plans.</p>
        </div>
        <p className="ss-auth-caption">Central Coast, California. Land elevation from USGS 3DEP and SRTM, ocean depth from NOAA ETOPO1, via Mapzen Terrain Tiles.</p>
      </aside>
    </div>
  );
}
