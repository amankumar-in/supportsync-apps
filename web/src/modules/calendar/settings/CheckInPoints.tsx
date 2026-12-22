// Self check-in pages: one address per tablet or wall poster, with its QR code to print.
import { PlusOutlined, PrinterOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Form, Input, Modal, QRCode, Select, Space, Tag, Typography } from 'antd';
import { MoreOutlined } from '@ant-design/icons';
import { useState } from 'react';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { act } from '../../cards/data';
import { errorText, useCalContext } from '../api';
import { Section } from './common';

interface Point { id: string; name: string; site_id: string | null; site_name: string | null; active: boolean; last_used_at: string | null; url: string }

export function CheckInPoints() {
  const { message, modal } = App.useApp();
  const list = useQuery({ queryKey: ['cal', 'check-in-points'], queryFn: () => act<{ points: Point[] }>('list_check_in_points', {}) });
  const [editing, setEditing] = useState<Point | 'new' | null>(null);
  const [showing, setShowing] = useState<Point | null>(null);
  const points = list.data?.points ?? [];
  const change = async (p: Point, more: Record<string, unknown>, done: string) => { try { await act('save_check_in_point', { id: p.id, name: p.name, site_id: p.site_id, active: p.active, ...more }); void message.success(done); void list.refetch(); } catch (e) { void message.error(errorText(e)); } };
  return (
    <Section title="Self check-in" extra={<Button icon={<PlusOutlined />} onClick={() => setEditing('new')}>New check-in page</Button>}>
      {list.error ? <Typography.Text type="danger">{errorText(list.error)}</Typography.Text> : !points.length ? <Typography.Text type="secondary">No check-in pages</Typography.Text> : (
        <DataTable rowKey="id" size="small" pagination={false} dataSource={points} opens={{ run: (p) => setShowing(p) }} columns={[
          { title: 'Name', key: 'n', render: (_: unknown, p: Point) => <strong>{p.name}</strong> }, { title: 'Site', key: 's', render: (_: unknown, p: Point) => p.site_name ?? 'Every site' },
          { title: 'Last used', key: 'l', render: (_: unknown, p: Point) => (p.last_used_at ? formatDateTime(p.last_used_at) : '') }, { title: 'Status', key: 'a', render: (_: unknown, p: Point) => <Tag color={p.active ? 'green' : undefined}>{p.active ? 'On' : 'Off'}</Tag> },
          { title: '', key: 'm', width: 48, render: (_: unknown, p: Point) => (
            <span onClick={(e) => e.stopPropagation()} role="presentation"><Dropdown trigger={['click']} placement="bottomRight" menu={{ items: [{ key: 'edit', label: 'Edit' }, { key: 'active', label: p.active ? 'Turn off' : 'Turn on' }, { key: 'new', label: 'Replace address', danger: true }], onClick: ({ key }) => { if (key === 'edit') setEditing(p); else if (key === 'active') void change(p, { active: !p.active }, p.active ? 'Turned off' : 'Turned on'); else modal.confirm({ title: 'Replace the address?', content: 'The old address and its printed QR code stop working.', okText: 'Replace', onOk: () => change(p, { new_address: true }, 'New address made') }); } }}><Button type="text" size="small" icon={<MoreOutlined />} aria-label={`More actions for ${p.name}`} /></Dropdown></span>) },
        ]} />
      )}
      {editing && <EditPoint point={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void list.refetch(); }} />}
      {showing && <ShowPoint point={showing} onClose={() => setShowing(null)} />}
    </Section>
  );
}

function EditPoint({ point, onClose, onSaved }: { point: Point | null; onClose: () => void; onSaved: () => void }) {
  const { boot } = useCalContext();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    setBusy(true);
    try { await act('save_check_in_point', { ...(point ? { id: point.id, active: point.active } : {}), name: v.name, site_id: v.site_id ?? null }); void message.success('Check-in page saved'); onSaved(); }
    catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={point ? 'Edit check-in page' : 'New check-in page'} okText="Save" okButtonProps={{ loading: busy }} onCancel={onClose} onOk={() => void save()} width={440} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ name: point?.name, site_id: point?.site_id ?? undefined }}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={80} placeholder="Front desk tablet" /></Form.Item>
        <Form.Item name="site_id" label="Site"><Select allowClear placeholder="Every site" options={(boot?.sites ?? []).map((s) => ({ value: s.id, label: s.name }))} /></Form.Item>
      </Form>
    </Modal>
  );
}

function ShowPoint({ point, onClose }: { point: Point; onClose: () => void }) {
  const { message } = App.useApp();
  const { meta } = useMeta();
  return (
    <Modal open title={point.name} footer={<Space><Button icon={<PrinterOutlined />} onClick={() => window.print()}>Print QR code</Button><Button type="primary" href={point.url} target="_blank" rel="noreferrer">Open on this device</Button></Space>} onCancel={onClose} width={440} destroyOnHidden>
      <div className="cal-qr"><h2>{meta.agency.name}</h2><p>Check in for your appointment</p><p lang="es">Registre su llegada</p><QRCode value={`${point.url}?phone=1`} size={220} type="svg" /></div>
      <Input.Search readOnly value={point.url} enterButton="Copy" onSearch={() => { void navigator.clipboard.writeText(point.url); void message.success('Address copied'); }} aria-label="Address" />
    </Modal>
  );
}
