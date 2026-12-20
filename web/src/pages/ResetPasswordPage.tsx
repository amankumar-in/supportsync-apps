// Choosing a new password from a reset link. The link works once; afterwards every other sign-in of
// that account is signed out.
import { Alert, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, ApiError } from '../lib/api';
import { BrandLogo } from '../shell/Brand';

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const bad = params.get('error') === 'INVALID_TOKEN' || !token;
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (values: { password: string }) => {
    setBusy(true); setError(null);
    try { await api('/api/auth/reset-password', { json: { newPassword: values.password, token } }); setDone(true); }
    catch (e) { setError(e instanceof ApiError && /token/i.test(e.message) ? 'This link has expired or was already used. Ask for a new one.' : e instanceof Error ? e.message : 'The password could not be changed.'); }
    finally { setBusy(false); }
  };
  return (
    <div className="ss-auth">
      <main className="ss-auth-main">
        <BrandLogo tone="default" className="ss-auth-logo" />
        <div className="ss-auth-form-wrap">
          <h1 className="ss-auth-title">Choose a new password</h1>
          {bad ? (
            <>
              <Alert type="warning" showIcon title="This link has expired or was already used." description="Reset links work once, for 30 minutes." />
              <p className="ss-auth-note"><Link to="/forgot-password">Send a new link</Link></p>
            </>
          ) : done ? (
            <>
              <Alert type="success" showIcon title="Your password was changed" description="For your security, any other place you were signed in has been signed out." />
              <p className="ss-auth-note"><Link to="/sign-in">Sign in</Link></p>
            </>
          ) : (
            <>
              <p className="ss-auth-lede">Use at least 12 characters. A few unrelated words make a strong, memorable password.</p>
              {error && <Alert type="error" showIcon title={error} className="ss-gap-bottom" />}
              <Form layout="vertical" onFinish={submit} requiredMark={false} className="ss-auth-form">
                <Form.Item label="New password" name="password" rules={[{ required: true, message: 'Enter a new password.' }, { min: 12, message: 'Use at least 12 characters.' }, { max: 128, message: 'Use 128 characters or fewer.' }]}>
                  <Input.Password autoComplete="new-password" size="large" autoFocus />
                </Form.Item>
                <Form.Item label="Type it again" name="confirm" dependencies={['password']} rules={[{ required: true, message: 'Type the password again.' }, ({ getFieldValue }) => ({ validator: (_, v) => (!v || v === getFieldValue('password') ? Promise.resolve() : Promise.reject(new Error('The two passwords are different.'))) })]}>
                  <Input.Password autoComplete="new-password" size="large" />
                </Form.Item>
                <Button type="primary" htmlType="submit" block size="large" loading={busy}>Change password</Button>
              </Form>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
