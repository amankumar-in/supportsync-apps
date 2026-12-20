// Outside-sharing approvals: requests to export a report that will leave the agency, and the decisions.
import { CheckOutlined, CloseOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, DatePicker, Empty, Form, Input, List, Modal, Result, Skeleton, Space, Tag, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { Release } from './api';

const STATUS: Record<string, { color: string; label: string }> = { requested: { color: 'gold', label: 'Waiting for approval' }, approved: { color: 'green', label: 'Approved' }, declined: { color: 'red', label: 'Declined' }, withdrawn: { color: 'default', label: 'Withdrawn' }, expired: { color: 'default', label: 'Out of date' } };

export function ApprovalsPage() {
  const { message } = App.useApp();
  const { can } = useMeta();
  const client = useQueryClient();
  const list = useQuery({ queryKey: ['reports', 'releases'], queryFn: () => api<{ releases: Release[]; canApprove: boolean; me: string }>('/api/reports/releases') });
  const [deciding, setDeciding] = useState<{ release: Release; approve: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  if (!can('reports.view')) return <div className="ss-page"><Result status="403" title="Your role does not include reports" /></div>;
  const decide = async (values: { note?: string; expiresOn?: { format: (f: string) => string } | null }) => {
    if (!deciding) return;
    setSaving(true);
    try {
      await api(`/api/reports/releases/${deciding.release.id}/decide`, { json: { approve: deciding.approve, note: values.note || null, expiresOn: values.expiresOn ? values.expiresOn.format('YYYY-MM-DD') : null } });
      message.success(deciding.approve ? 'Approved. The report can now be exported.' : 'Declined');
      setDeciding(null);
      await client.invalidateQueries({ queryKey: ['reports'] });
    } catch (error) { message.error((error as Error).message); } finally { setSaving(false); }
  };
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Outside-sharing approvals</Typography.Title>
          <Typography.Text type="secondary">A report marked “for outside sharing” can only be exported after someone other than the person asking approves that version of it.</Typography.Text>
        </div>
        <Link to="/reports"><Button>Back to reports</Button></Link>
      </header>
      {list.data && !list.data.canApprove && <Alert className="ss-gap-bottom" type="info" showIcon title="You see your own requests here. People whose role can change “Outside-sharing approvals” decide them; an administrator sets that under Setup, Roles and permissions." />}
      <Card size="small">
        {list.isLoading ? <Skeleton active /> : list.error ? <Alert type="error" showIcon title={(list.error as Error).message} /> : !list.data?.releases.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No requests yet" /> : (
          <List
            itemLayout="vertical" dataSource={list.data.releases}
            renderItem={(release) => {
              const mine = release.requested_by === list.data.me;
              return (
                <List.Item
                  actions={release.status === 'requested' && list.data.canApprove ? [
                    <Button key="approve" type="primary" size="small" icon={<CheckOutlined />} disabled={mine} onClick={() => { form.resetFields(); setDeciding({ release, approve: true }); }}>Approve</Button>,
                    <Button key="decline" size="small" danger icon={<CloseOutlined />} disabled={mine} onClick={() => { form.resetFields(); setDeciding({ release, approve: false }); }}>Decline</Button>,
                    ...(mine ? [<Typography.Text key="note" type="secondary">You asked for this, so someone else has to decide.</Typography.Text>] : []),
                  ] : undefined}
                >
                  <List.Item.Meta
                    title={<Space wrap><Link to={`/reports/${release.report_id}`}>{release.report_name}</Link><Tag color={STATUS[release.status]?.color}>{STATUS[release.status]?.label ?? release.status}</Tag><Typography.Text type="secondary">{release.number} · version {release.report_version}</Typography.Text></Space>}
                    description={`Asked by ${release.requested_by_name ?? 'someone'} on ${formatDateTime(release.requested_at)} · numbers under ${release.threshold ?? 11} hidden`}
                  />
                  <div><Typography.Text strong>For:</Typography.Text> {release.recipient}</div>
                  <div><Typography.Text strong>Why:</Typography.Text> {release.purpose}</div>
                  {release.decided_at && <div><Typography.Text strong>{release.status === 'approved' ? 'Approved' : 'Decided'} by:</Typography.Text> {release.decided_by_name} on {formatDateTime(release.decided_at)}{release.decision_note ? `: ${release.decision_note}` : ''}{release.expires_on ? ` · ends ${formatDate(release.expires_on)}` : ''}</div>}
                  {release.status === 'approved' && <div><Typography.Text type="secondary">Exported {release.export_count ?? 0} {release.export_count === 1 ? 'time' : 'times'}{release.last_exported_at ? `, last on ${formatDateTime(release.last_exported_at)}` : ''}</Typography.Text></div>}
                </List.Item>
              );
            }}
          />
        )}
      </Card>
      <Modal open={Boolean(deciding)} title={deciding?.approve ? `Approve “${deciding.release.report_name}” for ${deciding.release.recipient}?` : `Decline “${deciding?.release.report_name}”?`} okText={deciding?.approve ? 'Approve' : 'Decline'} okButtonProps={{ danger: !deciding?.approve }} confirmLoading={saving} onCancel={() => setDeciding(null)} onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v) => void decide(v)}>
          {deciding?.approve && <Typography.Paragraph>Open the report first and check that it shows totals only and nothing that points to one person. Your approval covers this version; if the report changes it needs a new one.</Typography.Paragraph>}
          <Form.Item name="note" label={deciding?.approve ? 'Note (optional)' : 'Why it is declined'} rules={deciding?.approve ? [] : [{ required: true, message: 'Say why the request is declined.' }]}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
          {deciding?.approve && <Form.Item name="expiresOn" label="Approval ends on (optional)" help="After this date the report needs a new approval."><DatePicker format="MM/DD/YYYY" /></Form.Item>}
        </Form>
      </Modal>
    </div>
  );
}
