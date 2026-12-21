// Making or changing a folder: its name, colour, what it is for, and which roles may open it.
import { Alert, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { errorText, type Folder } from '../api';
import { FOLDER_COLORS } from './FileIcon';

interface Values { name: string; color?: string | null; description?: string | null; allowed_roles?: string[] }

export function FolderDialog({ folder, parentId, roles, onClose, onSaved }: { folder?: Folder; parentId: string | null; roles: Array<{ id: string; name: string }>; onClose: () => void; onSaved: () => void }) {
  const { can } = useMeta();
  const [form] = Form.useForm<Values>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async (values: Values) => {
    setBusy(true); setProblem(null);
    const body = { name: values.name.trim(), color: values.color ?? null, description: values.description?.trim() || null, ...(can('setup.customize') && roles.length ? { allowed_roles: values.allowed_roles ?? [] } : {}) };
    try {
      if (folder) await api(`/api/documents/folders/${folder.id}`, { method: 'PATCH', json: body });
      else await api('/api/documents/folders', { json: { ...body, parent_id: parentId } });
      onSaved();
    } catch (error) { setProblem(errorText(error)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open title={folder ? 'Folder' : 'New folder'} okText={folder ? 'Save' : 'Create folder'} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      {problem && <Alert className="dx-alert" type="error" showIcon title={problem} />}
      <Form form={form} layout="vertical" requiredMark={false} onFinish={(values) => void save(values)} initialValues={{ name: folder?.name ?? '', color: folder?.color ?? 'gray', description: folder?.description ?? '', allowed_roles: folder?.allowed_roles ?? [] }}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Give the folder a name.' }]}><Input maxLength={120} autoFocus /></Form.Item>
        <Form.Item name="color" label="Colour"><Select options={FOLDER_COLORS} /></Form.Item>
        <Form.Item name="description" label="What it is for"><Input.TextArea maxLength={500} autoSize={{ minRows: 2, maxRows: 4 }} /></Form.Item>
        {can('setup.customize') && roles.length > 0 && (
          <Form.Item name="allowed_roles" label="Who can open it" extra="Leave empty for everyone who can see documents. Choose roles to keep it to them.">
            <Select mode="multiple" allowClear placeholder="Everyone who can see documents" options={roles.map((r) => ({ value: r.id, label: r.name }))} optionFilterProp="label" />
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
}
