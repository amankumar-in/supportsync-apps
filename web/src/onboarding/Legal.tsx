// Draft notices and consents the agency's lawyer approves before staff use them with members.
import { Alert, App, Button, Descriptions, Drawer, Form, Input, Typography } from 'antd';
import { useState } from 'react';
import { errorText } from '../console/api';
import { formatDate } from '../lib/format';
import { DataTable } from '../platform/DataTable';
import type { LegalTemplate } from './types';
import { DayInput } from '../console/DayInput';
import { Status as Tag } from '../ui/Page';

export function LegalList({ templates, onRecord }: { templates: LegalTemplate[]; onRecord?: (key: string, input: Record<string, unknown>) => Promise<unknown> }) {
  const [open, setOpen] = useState<string | null>(null);
  const chosen = templates.find((t) => t.key === open);
  return (
    <>
      <DataTable<LegalTemplate> rowKey="key" size="middle" pagination={false} dataSource={templates} opens={{ run: (t) => setOpen(t.key) }} columns={[
        { title: 'Document', dataIndex: 'title' }, { title: 'Version', dataIndex: 'version', width: 90 },
        { title: 'Lawyer approval', width: 180, render: (_, t) => (t.approval ? <Tag tone="good">Approved {formatDate(t.approval.approvedOn)}</Tag> : <Tag tone="none">Not approved</Tag>) },
        { title: 'Approved by', width: 200, responsive: ['md'], render: (_, t) => t.approval?.lawyerName ?? '' },
      ]} />
      {chosen && <LegalDrawer key={chosen.key} template={chosen} onRecord={onRecord} onClose={() => setOpen(null)} />}
    </>
  );
}

function LegalDrawer({ template, onRecord, onClose }: { template: LegalTemplate; onRecord?: (key: string, input: Record<string, unknown>) => Promise<unknown>; onClose: () => void }) {
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const a = template.approval;
  const save = async (v: Record<string, unknown>) => { setBusy(true); setProblem(null); try { await onRecord!(template.key, { ...v, version: template.version }); void message.success('Approval recorded'); onClose(); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  return (
    <Drawer open size={720} title={template.title} onClose={onClose} extra={<Button onClick={() => { void navigator.clipboard.writeText(template.body); void message.success('Text copied'); }}>Copy text</Button>}>
      {template.problems.length > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={template.problems.join(' ')} />}
      {a && <Descriptions size="small" className="ss-gap-bottom" column={2} items={[{ key: 'd', label: 'Approved', children: formatDate(a.approvedOn) }, { key: 'l', label: 'Lawyer', children: a.lawyerName ?? 'Not recorded' }, { key: 'r', label: 'Reference', children: a.reference ?? 'Not recorded' }, { key: 'b', label: 'Recorded by', children: a.recordedByName ?? '' }]} />}
      <Typography.Paragraph className="ob-legal-body">{template.body}</Typography.Paragraph>
      {!a && onRecord && (
        <Form layout="vertical" onFinish={(v) => void save(v)}>
          <Typography.Title level={5}>Record the lawyer’s approval</Typography.Title>
          {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
          <Form.Item name="approvedOn" label="Approval date" rules={[{ required: true, message: 'Approval date is required.' }]}><DayInput /></Form.Item>
          <Form.Item name="lawyerName" label="Lawyer"><Input maxLength={120} /></Form.Item>
          <Form.Item name="reference" label="Reference of the letter or email"><Input maxLength={200} /></Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>Record approval</Button>
        </Form>
      )}
    </Drawer>
  );
}
