// Emails in the shared intake mailbox (MEMB-076, 077). Precedent: Front's shared inbox: the list, the message beside it, and one action that turns it into
// work. Nothing in a message is copied into the referral: a person keys it, with the message open.
import { PaperClipOutlined, UploadOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Drawer, Input, Modal, Space, Typography, Upload } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { act } from '../../lib/act';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { RecordForm } from '../../platform/RecordForm';

interface Email { id: string; receivedAt: string; from: string; address: string | null; subject: string; attachments: string[] }
interface Box { mailbox: string | null; connected: boolean; emails: Email[] }

/** Said once to whoever keyed a referral to a program with a sensitive tag: from now on it opens only for approved people, with a reason. */
export const SAVED_RESTRICTED = 'Saved as a restricted referral. The people responsible for it were told.';

export function EmailInbox() {
  const { message } = App.useApp();
  const { can } = useMeta();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const box = useQuery({ queryKey: ['intake', 'emails'], queryFn: () => act<Box>('list_intake_emails') });
  const [open, setOpen] = useState<string | null>(null);
  const mail = useQuery({ queryKey: ['intake', 'email', open], enabled: Boolean(open), queryFn: () => act<Email & { body: string; original: string }>('get_intake_email', { message_id: open }) });
  const [keying, setKeying] = useState(false);
  const [dropping, setDropping] = useState<string | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const run = async (name: string, input: Record<string, unknown>) => {
    try { const result = await act<{ added?: boolean }>(name, input); await qc.invalidateQueries({ queryKey: ['intake'] }); return result; }
    catch (e) { void message.error((e as Error).message); return null; }
  };
  const add = async (file: File) => {
    let text = ''; const bytes = new Uint8Array(await file.arrayBuffer());
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const r = await run('add_intake_email', { file: btoa(text) });
    if (r) void message.success(r.added ? 'Email added' : 'That email is already here');
    return Upload.LIST_IGNORE;
  };
  const save = () => {
    const d = mail.data!; const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(d.original), (c) => c.charCodeAt(0))], { type: 'message/rfc822' }));
    const a = document.createElement('a'); a.href = url; a.download = `${d.subject.replace(/[^\w -]+/g, '').slice(0, 60) || 'email'}.eml`; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <>
      <Alert type="info" showIcon className="ss-gap-bottom"
        title={box.data?.mailbox ? `${box.data.mailbox}: not connected` : 'No shared mailbox is connected'}
        description="A saved email can be added by hand. It is not a referral until someone enters it."
        action={can('setup.agency') ? <Button size="small" onClick={() => setAddress(box.data?.mailbox ?? '')}>Set address</Button> : undefined} />
      {can('referral.create') && can('intake.mailbox') && <div className="ri-toolbar"><Upload accept=".eml,message/rfc822" showUploadList={false} beforeUpload={add}><Button icon={<UploadOutlined />}>Add saved email</Button></Upload></div>}
      <DataTable<Email> rowKey="id" size="small" loading={box.isLoading} dataSource={box.data?.emails} pagination={false} opens={{ run: (r) => setOpen(r.id) }} cards={['subject', 'from', 'receivedAt']}
        locale={{ emptyText: 'No emails' }} columns={[
          { title: 'Subject', dataIndex: 'subject', render: (v: string, r) => <span className="ri-name">{v}{r.attachments.length > 0 && <PaperClipOutlined aria-label="Has attachments" />}</span> },
          { title: 'From', dataIndex: 'from' },
          { title: 'Received', dataIndex: 'receivedAt', render: (v: string) => formatDateTime(v) },
        ]} />
      <Drawer title={mail.data?.subject} open={Boolean(open)} onClose={() => setOpen(null)} size="large" destroyOnHidden
        footer={<Space wrap className="l-mid l-iflex l-wrap l-g8">
          <Button onClick={() => setDropping('')}>Not a referral</Button>
          {can('referral.create') && <Button type="primary" disabled={!mail.data} onClick={() => setKeying(true)}>Enter referral</Button>}
        </Space>}>
        {mail.data && (
          <>
            <p className="ri-small l-quiet">{mail.data.from}{mail.data.address && mail.data.address !== mail.data.from ? ` (${mail.data.address})` : ''}, {formatDateTime(mail.data.receivedAt)}</p>
            <Typography.Paragraph className="l-any l-pre">{mail.data.body || 'No text in this email.'}</Typography.Paragraph>
            {mail.data.attachments.length > 0 && <p className="ri-small">Attachments: {mail.data.attachments.join(', ')}. They are inside the original email.</p>}
            <Button onClick={save}>Download original</Button>
          </>
        )}
      </Drawer>
      <RecordForm object="referral" open={keying} onClose={() => setKeying(false)} title="New referral" defaults={{ direction: 'in', status: 'new', arrived_by: 'Email' }}
        onSaved={(r) => { setKeying(false); void run('settle_intake_email', { message_id: open, referral_id: r.id }).then((ok) => { if (!ok) return; if (r.sensitive_tags) { void message.success(SAVED_RESTRICTED); setOpen(null); } else navigate(`/referrals/${String(r.id)}`); }); }} />
      <Modal title="Not a referral" open={dropping !== null} onCancel={() => setDropping(null)} okText="Dismiss" okButtonProps={{ disabled: !dropping?.trim() }} destroyOnHidden
        onOk={async () => { if (await run('settle_intake_email', { message_id: open, reason: dropping })) { setDropping(null); setOpen(null); } }}>
        <Input.TextArea aria-label="Reason" placeholder="Reason" rows={3} maxLength={500} value={dropping ?? ''} onChange={(e) => setDropping(e.target.value)} />
      </Modal>
      <Modal title="Shared intake mailbox" open={address !== null} onCancel={() => setAddress(null)} okText="Save" destroyOnHidden
        onOk={async () => { if (await run('set_intake_mailbox', { address: address?.trim() ?? '' })) setAddress(null); }}>
        <label className="l-grid l-g4"><span>Address</span><Input type="email" value={address ?? ''} onChange={(e) => setAddress(e.target.value)} placeholder="referrals@youragency.org" /></label>
      </Modal>
    </>
  );
}
