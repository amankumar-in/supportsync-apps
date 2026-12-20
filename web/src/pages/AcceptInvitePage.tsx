import { Alert, Button, Card, Form, Input, Result, Spin, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, ApiError } from '../lib/api';

interface Invite { email: string; name: string; agency: string; role: string; hasAccount: boolean }

export function AcceptInvitePage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { data, error, isLoading } = useQuery({ queryKey: ['invite', token], queryFn: () => api<Invite>(`/api/invitations/${token}`), retry: false });
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (isLoading) return <div className="ss-center-screen"><Spin size="large" /></div>;
  if (error || !data) {
    return <div className="ss-center-screen"><Result status="warning" title="This invitation is no longer valid" subTitle="It may have expired or been replaced. Ask your administrator to send a new one." extra={<Link to="/sign-in"><Button type="primary">Go to sign in</Button></Link>} /></div>;
  }

  const submit = async (values: { name?: string; password?: string }) => {
    setBusy(true);
    setProblem(null);
    try {
      await api(`/api/invitations/${token}/accept`, { json: values });
      navigate('/sign-in', { replace: true });
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : 'Could not accept the invitation.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ss-auth">
      <Card className="ss-auth-card">
        <Typography.Title level={4}>Join {data.agency}</Typography.Title>
        <Typography.Paragraph>You were invited as <strong>{data.role}</strong>. You will sign in with <strong>{data.email}</strong>.</Typography.Paragraph>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form layout="vertical" onFinish={submit} initialValues={{ name: data.name }} requiredMark={false}>
          {!data.hasAccount && (
            <>
              <Form.Item label="Your name" name="name" rules={[{ required: true, message: 'Enter your name.' }]}><Input autoComplete="name" /></Form.Item>
              <Form.Item label="Choose a password" name="password" extra="At least 12 characters. A short sentence works well." rules={[{ required: true, message: 'Choose a password.' }, { min: 12, message: 'Use at least 12 characters.' }]}>
                <Input.Password autoComplete="new-password" />
              </Form.Item>
              <Form.Item label="Type the password again" name="confirm" dependencies={['password']} rules={[{ required: true, message: 'Type the password again.' }, ({ getFieldValue }) => ({ validator: (_, value) => (!value || getFieldValue('password') === value ? Promise.resolve() : Promise.reject(new Error('The two passwords do not match.'))) })]}>
                <Input.Password autoComplete="new-password" />
              </Form.Item>
            </>
          )}
          <Button type="primary" htmlType="submit" block loading={busy}>{data.hasAccount ? 'Join with my existing account' : 'Create my account'}</Button>
        </Form>
      </Card>
    </div>
  );
}
