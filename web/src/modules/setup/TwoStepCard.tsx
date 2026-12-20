// Settings › Password and security › Two-step verification: set up an authenticator app (scan the QR code or
// type the key), confirm with a code, save the backup codes; turn it off or make new backup codes with the password.
import { CopyOutlined, DownloadOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Form, Input, Modal, QRCode, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, ApiError } from '../../lib/api';
import '../../styles/security.css';

type Step = { kind: 'password'; purpose: 'enable' | 'disable' | 'codes' } | { kind: 'scan'; uri: string; codes: string[] } | { kind: 'codes'; codes: string[] } | null;

export function TwoStepCard() {
  const { message } = App.useApp();
  const client = useQueryClient();
  const [params] = useSearchParams();
  const session = useQuery({ queryKey: ['me', 'auth-session'], queryFn: () => api<{ user: { twoFactorEnabled?: boolean | null } } | null>('/api/auth/get-session') });
  const enabled = Boolean(session.data?.user.twoFactorEnabled);
  const [step, setStep] = useState<Step>(null);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();
  const errorText = (e: unknown, fallback: string) => (e instanceof ApiError && (e.status === 400 || e.status === 401) ? e.message || fallback : e instanceof Error ? e.message : fallback);

  const withPassword = async (values: { password: string }) => {
    if (step?.kind !== 'password') return;
    setBusy(true);
    try {
      if (step.purpose === 'enable') {
        const r = await api<{ totpURI: string; backupCodes: string[] }>('/api/auth/two-factor/enable', { json: { password: values.password, issuer: 'SupportSync' } });
        setStep({ kind: 'scan', uri: r.totpURI, codes: r.backupCodes });
      } else if (step.purpose === 'disable') {
        await api('/api/auth/two-factor/disable', { json: { password: values.password } });
        setStep(null); void message.success('Two-step verification is off'); void session.refetch();
      } else {
        const r = await api<{ backupCodes: string[] }>('/api/auth/two-factor/generate-backup-codes', { json: { password: values.password } });
        setStep({ kind: 'codes', codes: r.backupCodes });
      }
      form.resetFields();
    } catch (e) { void message.error(errorText(e, 'The password is not right.')); } finally { setBusy(false); }
  };
  const confirm = async (values: { code: string }) => {
    if (step?.kind !== 'scan') return;
    setBusy(true);
    try {
      await api('/api/auth/two-factor/verify-totp', { json: { code: values.code.replace(/\s+/g, '') } });
      setStep({ kind: 'codes', codes: step.codes });
      void session.refetch(); void client.invalidateQueries({ queryKey: ['meta'] });
      void message.success('Two-step verification is on');
    } catch (e) { void message.error(errorText(e, 'That code is not right. Enter the current code from the app.')); } finally { setBusy(false); }
  };
  const secret = step?.kind === 'scan' ? new URL(step.uri).searchParams.get('secret') ?? '' : '';
  const codesText = step?.kind === 'codes' ? step.codes.join('\n') : '';
  const downloadCodes = () => {
    const url = URL.createObjectURL(new Blob([`SupportSync backup codes\nEach code works once.\n\n${codesText}\n`], { type: 'text/plain' }));
    const a = document.createElement('a'); a.href = url; a.download = 'supportsync-backup-codes.txt'; a.click(); URL.revokeObjectURL(url);
  };

  return (
    <Card title="Two-step verification" extra={enabled ? <Tag color="green" icon={<SafetyCertificateOutlined />}>On</Tag> : <Tag>Off</Tag>}>
      {params.get('required') && !enabled && <Alert type="warning" showIcon className="ss-gap-bottom" title="Your agency requires two-step verification" description="Set it up below to keep using SupportSync." />}
      <Typography.Paragraph type="secondary">Signing in asks for a code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password or similar) after your password.</Typography.Paragraph>
      {enabled ? (
        <Space wrap>
          <Button onClick={() => setStep({ kind: 'password', purpose: 'codes' })}>Make new backup codes</Button>
          <Button danger onClick={() => setStep({ kind: 'password', purpose: 'disable' })}>Turn off</Button>
        </Space>
      ) : <Button type="primary" icon={<SafetyCertificateOutlined />} onClick={() => setStep({ kind: 'password', purpose: 'enable' })} loading={session.isPending}>Set up two-step verification</Button>}

      <Modal open={step?.kind === 'password'} title={step?.kind === 'password' ? (step.purpose === 'enable' ? 'Set up two-step verification' : step.purpose === 'disable' ? 'Turn off two-step verification' : 'Make new backup codes') : ''} okText="Continue" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setStep(null)} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v) => void withPassword(v)} requiredMark={false}>
          <Form.Item name="password" label="Your password" rules={[{ required: true, message: 'Enter your password.' }]} extra={step?.kind === 'password' && step.purpose === 'codes' ? 'Your old backup codes stop working.' : undefined}><Input.Password autoComplete="current-password" autoFocus /></Form.Item>
        </Form>
      </Modal>

      <Modal open={step?.kind === 'scan'} title="Scan with your authenticator app" footer={null} onCancel={() => setStep(null)} destroyOnHidden width={520}>
        {step?.kind === 'scan' && (
          <>
            <div className="sec-qr">
              <QRCode value={step.uri} size={176} />
              <div>
                <Typography.Paragraph>1. Open your authenticator app and add an account by scanning this code.</Typography.Paragraph>
                <Typography.Paragraph>Can’t scan? Enter this key instead:</Typography.Paragraph>
                <Typography.Paragraph copyable={{ text: secret }} className="sec-secret">{secret.replace(/(.{4})/g, '$1 ').trim()}</Typography.Paragraph>
              </div>
            </div>
            <Typography.Paragraph>2. Enter the 6-digit code the app shows.</Typography.Paragraph>
            <Form layout="inline" onFinish={(v) => void confirm(v)}>
              <Form.Item name="code" rules={[{ required: true, message: 'Enter the code.' }, { pattern: /^\s*\d{3}\s?\d{3}\s*$/, message: 'Enter the 6 digits.' }]}><Input inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="123 456" aria-label="Verification code" autoFocus /></Form.Item>
              <Button type="primary" htmlType="submit" loading={busy}>Turn on</Button>
            </Form>
          </>
        )}
      </Modal>

      <Modal open={step?.kind === 'codes'} title="Save your backup codes" footer={<Button type="primary" onClick={() => setStep(null)}>I saved them</Button>} onCancel={() => setStep(null)} destroyOnHidden>
        <Typography.Paragraph>If you lose your phone, each of these codes signs you in once. Keep them somewhere safe, like a password manager.</Typography.Paragraph>
        <div className="sec-codes">{step?.kind === 'codes' && step.codes.map((c) => <span key={c}>{c}</span>)}</div>
        <Space><Button icon={<CopyOutlined />} onClick={() => { void navigator.clipboard.writeText(codesText); void message.success('Copied'); }}>Copy</Button><Button icon={<DownloadOutlined />} onClick={downloadCodes}>Download</Button></Space>
      </Modal>
    </Card>
  );
}
