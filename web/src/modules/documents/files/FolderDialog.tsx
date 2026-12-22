// Making or changing a folder: its name, colour, what it is for, and which roles may open it.
import { Alert, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { UserInput } from '../../../platform/FieldInput';
import { errorText, type Folder } from '../api';
import { FOLDER_COLORS } from './FileIcon';

interface Values { name: string; color?: string | null; description?: string | null; allowed_roles?: string[]; allowed_users?: string[] }

export function FolderDialog({ folder, parentId, roles, onClose, onSaved }: { folder?: Folder; parentId: string | null; roles: Array<{ id: string; name: string }>; onClose: () => void; onSaved: () => void }) {
  const { can } = useMeta();
  const [form] = Form.useForm<Values>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async (values: Values) => {
    setBusy(true); setProblem(null);
    const body = { name: values.name.trim(), color: values.color ?? null, description: values.description?.trim() || null, ...(can('setup.customize') && roles.length ? { allowed_roles: values.allowed_roles ?? [], allowed_users: values.allowed_users ?? [] } : {}) };
    try {
      if (folder) await api(`/api/documents/folders/${folder.id}`, { method: 'PATCH', json: body });
      else await api('/api/documents/folders', { json: { ...body, parent_id: parentId } });
      onSaved();
    } catch (error) { setProblem(errorText(error)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open title={folder ? 'Edit folder' : 'New folder'} okText={folder ? 'Save' : 'Create folder'} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      {problem && <Alert className="dx-alert" type="error" showIcon title={problem} />}
      <Form form={form} layout="vertical" requiredMark={false} onFinish={(values) => void save(values)} initialValues={{ allowed_users: folder?.allowed_users ?? [], name: folder?.name ?? '', color: folder?.color ?? 'gray', description: folder?.description ?? '', allowed_roles: folder?.allowed_roles ?? [] }}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} autoFocus /></Form.Item>
        <Form.Item name="color" label="Color"><Select options={FOLDER_COLORS} /></Form.Item>
        <Form.Item name="description" label="Description"><Input.TextArea maxLength={500} autoSize={{ minRows: 2, maxRows: 4 }} /></Form.Item>
        {can('setup.customize') && roles.length > 0 && (
          <Form.Item name="allowed_roles" label="Allowed roles">
            <Select mode="multiple" allowClear placeholder="All roles" options={roles.map((r) => ({ value: r.id, label: r.name }))} optionFilterProp="label" />
          </Form.Item>
        )}
        {can('setup.customize') && <Form.Item name="allowed_users" label="Allowed users"><UserInput multiple placeholder="No one else" /></Form.Item>}
      </Form>
    </Modal>
  );
}
