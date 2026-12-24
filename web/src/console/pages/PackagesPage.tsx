import { Button, Checkbox, Drawer, Form, Input } from 'antd';
import { useState } from 'react';
import { DataTable } from '../../platform/DataTable';
import { useConsole, useOperator, type Module, type Package } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import { Page, Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';

export function PackagesPage() {
  const query = useConsole<{ packages: Package[]; modules: Module[] }>(['packages'], '/api/console/packages');
  const may = useOperator().data?.keys.includes('entitlements.edit') ?? false;
  const [open, setOpen] = useState<Package | 'new' | null>(null);
  return (
    <Page>
      <PageHead title="Packages" actions={may ? <Button type="primary" icon={<Icon name="plus" />} onClick={() => setOpen('new')}>New package</Button> : undefined} />
      <QueryState query={query}>
        {({ packages, modules }) => {
          const sold = modules.filter((m) => m.scope === 'tenant');
          return (
            <>
              <DataTable<Package> locale={{ emptyText: 'No packages' }} rowKey="key" pagination={false} dataSource={packages} opens={{ run: setOpen }} columns={[
                { title: 'Package', render: (_, p) => <strong>{p.name}</strong> }, { title: 'Version', dataIndex: 'version', width: 100 },
                { title: 'Modules', render: (_, p) => `${sold.filter((m) => p.modules.includes(m.key)).length} of ${sold.length}` },
                { title: 'Agencies', dataIndex: 'agencies', align: 'right', width: 110 }, { title: 'Status', width: 120, render: (_, p) => <Tag tone={p.active ? 'good' : 'none'}>{p.active ? 'Active' : 'Inactive'}</Tag> },
              ]} />
              {open && <PackageDrawer key={open === 'new' ? 'new' : open.key} value={open === 'new' ? null : open} modules={sold} may={may} onClose={() => setOpen(null)} />}
            </>
          );
        }}
      </QueryState>
    </Page>
  );
}

function PackageDrawer({ value, modules, may, onClose }: { value: Package | null; modules: Module[]; may: boolean; onClose: () => void }) {
  const [form] = Form.useForm();
  const { save, busy, problem } = useSave();
  const fixed = modules.filter((m) => m.neverGated).map((m) => m.key);
  const submit = async (v: Record<string, unknown>) => { if (await save(value ? `/api/console/packages/${value.key}` : '/api/console/packages', value ? 'PUT' : 'POST', v, 'Package saved')) onClose(); };
  return (
    <Drawer open size={560} title={value?.name ?? 'New package'} onClose={onClose} extra={may && <Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" disabled={!may} onFinish={(v) => void submit(v)} initialValues={{ name: value?.name ?? '', description: value?.description ?? '', active: value?.active ?? true, modules: [...new Set([...fixed, ...(value?.modules ?? [])])] }}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={80} /></Form.Item>
        <Form.Item name="description" label="Description"><Input.TextArea maxLength={500} autoSize={{ minRows: 2 }} /></Form.Item>
        <Form.Item name="modules" label="Modules" required><Checkbox.Group className="pc-modules" options={modules.map((m) => ({ value: m.key, label: m.name, disabled: m.neverGated }))} /></Form.Item>
        <Form.Item name="active" valuePropName="checked"><Checkbox>Active</Checkbox></Form.Item>
      </Form>
    </Drawer>
  );
}
