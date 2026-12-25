// The contacts an agreement names for notices, and the way back in for an agency's only administrator: one Operator asks after a call, another approves.
import { Alert, Button, Card, Form, Input, Modal, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { formatDateTime, formatPhone } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Section, Status as Tag } from '../../ui/Page';
import { useConsole } from '../api';
import { Problem, QueryState } from '../bits';
import { useSave } from '../useSave';

interface Contact { id: string; name: string; title: string | null; phone: string; email: string }
interface Request { id: string; user_name: string; contact_name: string; contact_phone: string; how: string; reason: string; state: 'asked' | 'approved' | 'declined'; asked_at: string; asked_by_name: string; decided_at: string | null; decided_by_name: string | null; declined_reason: string | null; mine: boolean }
interface Data { contacts: Contact[]; only_admin: { user_id: string; name: string } | null; how: Array<{ value: string; label: string }>; requests: Request[] }
const STATE = { asked: ['Waiting for approval', 'warn'], approved: ['Approved', 'good'], declined: ['Declined', 'none'] } as const;

export function AdminRecovery({ id }: { id: string }) {
  const base = `/api/console/agencies/${id}`; const query = useConsole<Data>(['agency', id, 'admin-recovery'], `${base}/admin-recovery`); const { save, busy, problem, clear } = useSave(); const [form] = Form.useForm(); const [dialog, setDialog] = useState<'contacts' | 'ask' | Request | null>(null); const [given, setGiven] = useState<{ code: string; url?: string; email: string } | null>(null);
  const open = (d: typeof dialog) => { clear(); form.resetFields(); setDialog(d); }; const declining = dialog !== null && typeof dialog === 'object' ? dialog : null;
  const submit = async (v: Record<string, unknown>) => {
    const ok = dialog === 'contacts' ? await save(`${base}/notice-contacts`, 'PUT', { contacts: v.contacts ?? [] }, 'Contacts saved') : dialog === 'ask' ? await save(`${base}/admin-recovery`, 'POST', v, 'Sent for approval') : await save(`${base}/admin-recovery/${declining!.id}/decide`, 'POST', { approve: false, reason: v.reason }, 'Request declined');
    if (ok) { setDialog(null); await query.refetch(); }
  };
  const approve = (r: Request) => Modal.confirm({ title: `Let ${r.user_name} back in?`, content: 'Their passkeys, authenticator app and sign-ins end. You get a one-time code to read to them by phone.', okText: 'Approve', onOk: async () => { const made = await save<{ code: string; url?: string; email: string }>(`${base}/admin-recovery/${r.id}/decide`, 'POST', { approve: true }, 'Approved'); if (made) setGiven(made); await query.refetch(); } });
  return (
    <QueryState query={query}>
      {(d) => (
        <Section title="Notice contacts" extra={<Space wrap>{d.only_admin && d.contacts.length > 0 && !d.requests.some((r) => r.state === 'asked') && <Button size="small" onClick={() => open('ask')}>Recover administrator</Button>}<Button size="small" onClick={() => open('contacts')}>Edit contacts</Button></Space>}>
          {!dialog && <Problem error={problem} />}
          <DataTable<Contact> rowKey="id" size="small" pagination={false} opens={null} dataSource={d.contacts} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No contacts' }} columns={[
            { title: 'Name', render: (_, c) => <strong>{c.name}</strong> }, { title: 'Title', dataIndex: 'title' }, { title: 'Phone', render: (_, c) => formatPhone(c.phone) }, { title: 'Email', dataIndex: 'email' },
          ]} />
          {d.requests.map((r) => (
            <Card key={r.id} size="small" className="ss-gap-top" title={<Space wrap>Recovery of {r.user_name}<Tag tone={STATE[r.state][1]}>{STATE[r.state][0]}</Tag></Space>} extra={r.state === 'asked' && <Space>{!r.mine && <Button data-saves size="small" loading={busy} onClick={() => approve(r)}>Approve</Button>}<Button size="small" onClick={() => open(r)}>Decline</Button></Space>}>
              <div>{r.how}: {r.contact_name}, {formatPhone(r.contact_phone)}</div><div>{r.reason}</div>
              <Typography.Text type="secondary">Requested by {r.asked_by_name}, {formatDateTime(r.asked_at)}{r.decided_at ? `. ${r.state === 'approved' ? 'Approved' : 'Declined'} by ${r.decided_by_name}, ${formatDateTime(r.decided_at)}` : r.mine ? '. Another Operator must approve it' : ''}{r.declined_reason ? `. ${r.declined_reason}` : ''}</Typography.Text>
            </Card>
          ))}
          {given && <Alert type="info" showIcon className="ss-gap-top" title={<>Recovery code: <strong className="ss-num">{given.code}</strong></>} description={<>Read it to the administrator by phone. It works once, for 72 hours, and is not shown again. {given.url ? <>Give them this link too. It works once, for 30 minutes.<Typography.Paragraph copyable className="ss-gap-top">{given.url}</Typography.Paragraph></> : `The link to set a new password was emailed to ${given.email}.`}</>} />}
          <Modal open={dialog !== null} title={dialog === 'contacts' ? 'Notice contacts' : dialog === 'ask' ? `Recover ${d.only_admin?.name ?? 'administrator'}` : 'Decline request'} okText={dialog === 'contacts' ? 'Save' : dialog === 'ask' ? 'Send for approval' : 'Decline'} confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setDialog(null)} width={dialog === 'contacts' ? 760 : undefined} destroyOnHidden>
            <Problem error={problem} />
            <Form form={form} layout="vertical" preserve={false} onFinish={(v) => void submit(v)} initialValues={dialog === 'contacts' ? { contacts: d.contacts.length ? d.contacts.map(({ name, title, phone, email }) => ({ name, title, phone, email })) : [{}] } : {}}>
              {dialog === 'contacts' && <Form.List name="contacts">{(rows, { add, remove }) => <>
                <Typography.Paragraph type="secondary">The people the agreement names for notices.</Typography.Paragraph>
                {rows.map(({ key, name }) => <Card key={key} size="small" className="ss-gap-bottom" extra={<Button size="small" onClick={() => remove(name)}>Remove</Button>} title={`Contact ${name + 1}`}>
                  <Form.Item name={[name, 'name']} label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={160} /></Form.Item>
                  <Form.Item name={[name, 'title']} label="Title (optional)"><Input maxLength={120} /></Form.Item>
                  <Form.Item name={[name, 'phone']} label="Phone" rules={[{ required: true, whitespace: true, message: 'Phone is required.' }]}><Input inputMode="tel" maxLength={30} /></Form.Item>
                  <Form.Item name={[name, 'email']} label="Email" rules={[{ required: true, message: 'Email is required.' }, { type: 'email', message: 'Enter a valid email address.' }]}><Input inputMode="email" maxLength={200} /></Form.Item>
                </Card>)}
                {rows.length < 5 && <Button onClick={() => add({})}>Add contact</Button>}
              </>}</Form.List>}
              {dialog === 'ask' && <>
                <Typography.Paragraph>Call the contact on the number below, not on a number from the request. Another Operator must approve.</Typography.Paragraph>
                <Form.Item name="contact_id" label="Contact who confirmed" rules={[{ required: true, message: 'Contact is required.' }]}><Select options={d.contacts.map((c) => ({ value: c.id, label: `${c.name}, ${formatPhone(c.phone)}` }))} /></Form.Item>
                <Form.Item name="how" label="Identity check" rules={[{ required: true, message: 'Identity check is required.' }]}><Select options={d.how} /></Form.Item>
                <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, min: 3, message: 'Reason is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item>
              </>}
              {declining && <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item>}
            </Form>
          </Modal>
        </Section>
      )}
    </QueryState>
  );
}
