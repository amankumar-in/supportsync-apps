import { App, Button, Card, Col, Descriptions, Form, Input, Row, Typography } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';

export function AccountPage() {
  const { meta } = useMeta();
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();
  const change = async (values: { currentPassword: string; newPassword: string }) => {
    setBusy(true);
    try {
      await api('/api/auth/change-password', { json: { currentPassword: values.currentPassword, newPassword: values.newPassword, revokeOtherSessions: true } });
      form.resetFields();
      message.success('Password changed. Other devices were signed out.');
    } catch (e) { message.error(e instanceof ApiError && e.status === 400 ? 'The current password is not right, or the new one is too short.' : e instanceof Error ? e.message : 'Could not change the password.'); } finally { setBusy(false); }
  };
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">My account</Typography.Title></header>
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={12}>
          <Card title="About me">
            <Descriptions column={1} size="small" items={[
              { key: 'name', label: 'Name', children: meta.user.name }, { key: 'email', label: 'Sign-in email', children: meta.user.email }, { key: 'agency', label: 'Agency', children: meta.agency.name },
              { key: 'role', label: 'Role', children: meta.role.name }, { key: 'title', label: 'Job title', children: meta.membership.title ?? '—' }, { key: 'cred', label: 'Credentials', children: meta.membership.credentials ?? '—' },
            ]} />
            <Typography.Paragraph type="secondary" className="ss-gap-top">To change your name, role or credentials, ask your agency administrator.</Typography.Paragraph>
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card title="Change password">
            <Form form={form} layout="vertical" onFinish={(v) => void change(v)} requiredMark={false}>
              <Form.Item name="currentPassword" label="Current password" rules={[{ required: true, message: 'Enter your current password.' }]}><Input.Password autoComplete="current-password" /></Form.Item>
              <Form.Item name="newPassword" label="New password" extra="At least 12 characters." rules={[{ required: true, message: 'Choose a new password.' }, { min: 12, message: 'Use at least 12 characters.' }]}><Input.Password autoComplete="new-password" /></Form.Item>
              <Form.Item name="confirm" label="Type the new password again" dependencies={['newPassword']} rules={[{ required: true, message: 'Type the new password again.' }, ({ getFieldValue }) => ({ validator: (_, value) => (!value || getFieldValue('newPassword') === value ? Promise.resolve() : Promise.reject(new Error('The two passwords do not match.'))) })]}><Input.Password autoComplete="new-password" /></Form.Item>
              <Button type="primary" htmlType="submit" loading={busy}>Change password</Button>
            </Form>
          </Card>
        </Col>
      </Row>
    </div>
  );
}
