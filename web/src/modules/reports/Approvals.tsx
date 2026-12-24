// Report release requests: approval to export a report outside the agency, and the decisions. Shown as a tab of Approvals.
import { CheckOutlined, CloseOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Empty, Form, Input, List, Modal, Result, Skeleton, Space, Tag, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Navigate } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { Release } from './api';
import { DATE_FORMATS } from '../../lib/dates-input';
import { AskAdmin } from '../../platform/denied';

const STATUS: Record<string, { color: string; label: string }> = { requested: { color: 'gold', label: 'Pending approval' }, approved: { color: 'green', label: 'Approved' }, declined: { color: 'red', label: 'Denied' }, withdrawn: { color: 'default', label: 'Withdrawn' }, expired: { color: 'default', label: 'Expired' } };

/** The old Reports, Outside-sharing approvals address (now Approvals, Report releases). */
export function ApprovalsPage() {
  return <Navigate to="/approvals?tab=releases" replace />;
}

export function ReportReleases() {
  const { message } = App.useApp();
  const { can } = useMeta();
  const client = useQueryClient();
  const list = useQuery({ queryKey: ['reports', 'releases'], queryFn: () => api<{ releases: Release[]; canApprove: boolean; me: string }>('/api/reports/releases') });
  const [deciding, setDeciding] = useState<{ release: Release; approve: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  if (!can('reports.view')) return <div className="ss-page"><Result status="403" title="Access denied" subTitle={<AskAdmin />} /></div>;
  const decide = async (values: { note?: string; expiresOn?: { format: (f: string) => string } | null }) => {
    if (!deciding) return;
    setSaving(true);
    try {
      await api(`/api/reports/releases/${deciding.release.id}/decide`, { json: { approve: deciding.approve, note: values.note || null, expiresOn: values.expiresOn ? values.expiresOn.format('YYYY-MM-DD') : null } });
      message.success(deciding.approve ? 'Approved' : 'Denied');
      setDeciding(null);
      await client.invalidateQueries({ queryKey: ['reports'] });
    } catch (error) { message.error((error as Error).message); } finally { setSaving(false); }
  };
  return (
    <div className="cl-stack">
      {list.data && !list.data.canApprove && <Alert className="ss-gap-bottom" type="info" showIcon title="You can see only your own requests." />}
      <Card size="small">
        {list.isLoading ? <Skeleton active /> : list.error ? <Alert type="error" showIcon title={(list.error as Error).message} /> : !list.data?.releases.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No report release requests" /> : (
          <List
            itemLayout="vertical" dataSource={list.data.releases}
            renderItem={(release) => {
              const mine = release.requested_by === list.data.me;
              return (
                <List.Item
                  actions={release.status === 'requested' && list.data.canApprove ? [
                    <Button key="approve" type="primary" size="small" icon={<CheckOutlined />} disabled={mine} onClick={() => { form.resetFields(); setDeciding({ release, approve: true }); }}>Approve</Button>,
                    <Button key="decline" size="small" danger icon={<CloseOutlined />} disabled={mine} onClick={() => { form.resetFields(); setDeciding({ release, approve: false }); }}>Deny</Button>,
                    ...(mine ? [<Typography.Text key="note" type="secondary">You requested this. Another approver must decide.</Typography.Text>] : []),
                  ] : undefined}
                >
                  <List.Item.Meta
                    title={<Space wrap><Link to={`/reports/${release.report_id}`}>{release.report_name}</Link><Tag color={STATUS[release.status]?.color}>{STATUS[release.status]?.label ?? release.status}</Tag><Typography.Text type="secondary">{release.number} · version {release.report_version}</Typography.Text></Space>}
                    description={`Requested by ${release.requested_by_name ?? 'Unknown'} on ${formatDateTime(release.requested_at)} · numbers under ${release.threshold ?? 11} hidden`}
                  />
                  <div><Typography.Text strong>Recipient:</Typography.Text> {release.recipient}</div>
                  <div><Typography.Text strong>Purpose:</Typography.Text> {release.purpose}</div>
                  {release.decided_at && <div><Typography.Text strong>{release.status === 'approved' ? 'Approved' : 'Decided'} by:</Typography.Text> {release.decided_by_name} on {formatDateTime(release.decided_at)}{release.decision_note ? `: ${release.decision_note}` : ''}{release.expires_on ? ` · expires ${formatDate(release.expires_on)}` : ''}</div>}
                  {release.status === 'approved' && <div><Typography.Text type="secondary">Exported {release.export_count ?? 0} {release.export_count === 1 ? 'time' : 'times'}{release.last_exported_at ? `, last on ${formatDateTime(release.last_exported_at)}` : ''}</Typography.Text></div>}
                </List.Item>
              );
            }}
          />
        )}
      </Card>
      <Modal open={Boolean(deciding)} title={deciding?.approve ? `Approve “${deciding.release.report_name}” for ${deciding.release.recipient}?` : `Deny “${deciding?.release.report_name}”?`} okText={deciding?.approve ? 'Approve' : 'Deny'} okButtonProps={{ danger: !deciding?.approve }} confirmLoading={saving} onCancel={() => setDeciding(null)} onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v) => void decide(v)}>
          {deciding?.approve && <Typography.Paragraph>Approval applies to this version of the report only.</Typography.Paragraph>}
          <Form.Item name="note" label={deciding?.approve ? 'Comments' : 'Reason'} rules={deciding?.approve ? [] : [{ required: true, message: 'Reason is required.' }]}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
          {deciding?.approve && <Form.Item name="expiresOn" label="Expiration date"><DatePicker format={DATE_FORMATS} /></Form.Item>}
        </Form>
      </Modal>
    </div>
  );
}
