import { Alert, Button, Card, Form, Input, Result, Spin, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, ApiError } from '../lib/api';
import { signIn } from '../lib/sign-in';

interface Invite { email: string; name: string; agency: string; role: string; hasAccount: boolean }

export function AcceptInvitePage() {
  const { token } = useParams();
  const navigate = useNavigate(); const client = useQueryClient();
  const { data, error, isLoading } = useQuery({ queryKey: ['invite', token], queryFn: () => api<Invite>(`/api/invitations/${token}`), retry: false });
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (isLoading) return <div className="ss-center-screen"><Spin size="large" /></div>;
  if (error || !data) {
    return <div className="ss-center-screen"><Result status="warning" title="Invitation expired or invalid" extra={<Link to="/sign-in"><Button type="primary">Sign in</Button></Link>} /></div>;
  }

  const submit = async (values: { code: string; name?: string; password?: string }) => {
    setBusy(true);
    setProblem(null);
    try {
      await api(`/api/invitations/${token}/accept`, { json: values });
      // An existing account signs in with its own password, which was not asked for here.
      if (data.hasAccount || !values.password) { navigate('/sign-in', { replace: true, state: { email: data.email } }); return; }
      // The same sign-in as every other: the server asks for the second step where one is set, and an agency that requires one asks to set it up before anything opens.
      navigate(await signIn(client, data.email, values.password), { replace: true });
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : 'Could not accept invitation.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="ss-auth">
      <Card className="ss-auth-card">
        <Typography.Title level={4} aria-level={1}>Join {data.agency}</Typography.Title>
        <Typography.Paragraph>Role: <strong>{data.role}</strong>. Sign-in email: <strong>{data.email}</strong>.</Typography.Paragraph>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form layout="vertical" onFinish={submit} initialValues={{ name: data.name }} requiredMark={false}>
          <Form.Item label="Enrollment code" name="code" extra="Your administrator gives you this code." rules={[{ required: true, message: 'Enrollment code is required.' }]}><Input inputMode="numeric" autoComplete="one-time-code" maxLength={10} /></Form.Item>
          {!data.hasAccount && (
            <>
              <Form.Item label="Name" name="name" rules={[{ required: true, message: 'Name is required.' }]}><Input autoComplete="name" /></Form.Item>
              <Form.Item label="Password" name="password" extra="At least 12 characters." rules={[{ required: true, message: 'Password is required.' }, { min: 12, message: 'Password must be at least 12 characters.' }]}>
                <Input.Password autoComplete="new-password" />
              </Form.Item>
              <Form.Item label="Confirm password" name="confirm" dependencies={['password']} rules={[{ required: true, message: 'Confirm password is required.' }, ({ getFieldValue }) => ({ validator: (_, value) => (!value || getFieldValue('password') === value ? Promise.resolve() : Promise.reject(new Error('Passwords do not match.'))) })]}>
                <Input.Password autoComplete="new-password" />
              </Form.Item>
            </>
          )}
          <Button type="primary" htmlType="submit" block loading={busy}>{data.hasAccount ? 'Join with existing account' : 'Create account'}</Button>
        </Form>
      </Card>
    </main>
  );
}
