// Shown when a staff member opens SupportSync outside the hours their agency allows.
import { Alert, Button, Form, Input, Skeleton } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Navigate } from 'react-router';
import { api, ApiError } from '../lib/api';
import { act } from '../modules/cards/data';
import { AuthLayout } from './AuthLayout';

interface Hours { allowed: boolean; mode: 'reason' | 'block'; agency: string; today: { from: string; to: string } | null }
const clock = (t: string) => { const [h, m] = t.split(':').map(Number); return `${(h! + 11) % 12 + 1}:${String(m).padStart(2, '0')} ${h! < 12 ? 'AM' : 'PM'}`; };

export function AfterHoursPage() {
  const { data, isPending, error: failed } = useQuery({ queryKey: ['me', 'access-hours'], queryFn: () => api<Hours>('/api/me/access-hours'), retry: false });
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  if (data?.allowed) return <Navigate to="/" replace />;
  const start = async (v: { reason: string }) => {
    setBusy(true); setError(null);
    try { await act('start_after_hours_access', { reason: v.reason }); location.assign('/'); } catch (e) { setError(e instanceof ApiError ? e.message : 'Try again.'); setBusy(false); }
  };
  const signOut = async () => { await api('/api/auth/sign-out', { json: {} }).catch(() => undefined); location.assign('/sign-in'); };
  return (
    <AuthLayout title="Outside access hours" oneLanguage>
      <h1 className="ss-auth-title">Outside access hours</h1>
      {isPending ? <Skeleton active /> : failed || !data ? <Alert type="error" showIcon title="Could not load access hours." /> : <>
        <p>{data.today ? `${data.agency} allows access today from ${clock(data.today.from)} to ${clock(data.today.to)}.` : `${data.agency} does not allow access today.`}</p>
        {error && <Alert type="error" showIcon title={error} className="ss-gap-bottom" />}
        {data.mode === 'reason'
          ? <Form layout="vertical" size="large" requiredMark={false} onFinish={(v) => void start(v)} className="ss-auth-form">
              <Form.Item name="reason" label="Reason for access now" rules={[{ required: true, whitespace: true, min: 5, message: 'Reason for access now is required.' }]}><Input.TextArea rows={3} maxLength={500} autoFocus /></Form.Item>
              <Button type="primary" htmlType="submit" block size="large" loading={busy}>Continue</Button>
            </Form>
          : <p>Contact your administrator if you need access now.</p>}
      </>}
      <p className="ss-auth-note"><Button type="link" className="ss-auth-link-button" onClick={() => void signOut()}>Sign out</Button></p>
    </AuthLayout>
  );
}
