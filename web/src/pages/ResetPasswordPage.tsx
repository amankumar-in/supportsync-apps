// Choosing a new password from a reset link. The link works once; afterwards every other sign-in of
// that account is signed out.
import { Alert, Button, Form, Input } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, ApiError } from '../lib/api';
import { AuthLayout } from './AuthLayout';
import { useSignInWords } from './auth-words';

export function ResetPasswordPage() {
  const { w } = useSignInWords();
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
    catch (e) { setError(e instanceof ApiError && /token/i.test(e.message) ? w.linkDead : e instanceof ApiError && ['PASSWORD_REFUSED', 'RECOVERY_CODE'].includes(e.code) ? e.message : w.changeFailed); }
    finally { setBusy(false); }
  };
  return (
    <AuthLayout title={w.choosePassword}>
          <h1 className="ss-auth-title">{w.choosePassword}</h1>
          {bad ? (
            <>
              <Alert type="warning" showIcon title={w.linkDead} description={w.linkDeadWhy} />
              <p className="ss-auth-note"><Link to="/forgot-password">{w.newLink}</Link></p>
            </>
          ) : done ? (
            <>
              <Alert type="success" showIcon title={w.changed} description={w.changedWhy} />
              <p className="ss-auth-note"><Link to="/sign-in">{w.signIn}</Link></p>
            </>
          ) : (
            <>
              {error && <Alert type="error" showIcon title={error} className="ss-gap-bottom" />}
              <Form layout="vertical" size="large" onFinish={submit} requiredMark={false} className="ss-auth-form">
                <Form.Item label={w.newPassword} name="password" extra={w.passwordRule} rules={[{ required: true, message: w.passwordRule }, { min: 12, message: w.passwordRule }, { max: 128, message: w.passwordLong }]}>
                  <Input.Password autoComplete="new-password" autoFocus />
                </Form.Item>
                <Form.Item label={w.confirm} name="confirm" dependencies={['password']} rules={[{ required: true, message: w.confirmNeeded }, ({ getFieldValue }) => ({ validator: (_, v) => (!v || v === getFieldValue('password') ? Promise.resolve() : Promise.reject(new Error(w.different))) })]}>
                  <Input.Password autoComplete="new-password" />
                </Form.Item>
                {proof.data?.code_needed && <Form.Item label={w.code} name="code" extra={proof.data.app ? w.codeApp : w.codeAdmin} rules={[{ required: true, message: w.codeNeeded }]}>
                  <Input inputMode="numeric" autoComplete="one-time-code" maxLength={10} />
                </Form.Item>}
                <Button type="primary" htmlType="submit" block loading={busy}>{w.changePassword}</Button>
              </Form>
            </>
          )}
    </AuthLayout>
  );
}
