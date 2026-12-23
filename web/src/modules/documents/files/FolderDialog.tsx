// Making or changing a folder: its name, color, and what it is for. Who may open it is set under Share.
import { Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { errorText, type Folder } from '../api';
import { FOLDER_COLORS } from './FileIcon';

interface Values { name: string; color?: string | null; description?: string | null }

export function FolderDialog({ folder, parentId, onClose, onSaved }: { folder?: Folder; parentId: string | null; onClose: () => void; onSaved: () => void }) {
  const [form] = Form.useForm<Values>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async (values: Values) => {
    setBusy(true); setProblem(null);
    const body = { name: values.name.trim(), color: values.color ?? null, description: values.description?.trim() || null };
    try {
      if (folder) await api(`/api/documents/folders/${folder.id}`, { method: 'PATCH', json: body });
      else await api('/api/documents/folders', { json: { ...body, parent_id: parentId } });
      onSaved();
    } catch (error) { setProblem(errorText(error)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open title={folder ? 'Edit folder' : 'New folder'} okText={folder ? 'Save' : 'Create folder'} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      {problem && <p className="dx-problem" role="alert">{problem}</p>}
      <Form form={form} layout="vertical" requiredMark={false} onFinish={(values) => void save(values)} initialValues={{ name: folder?.name ?? '', color: folder?.color ?? 'gray', description: folder?.description ?? '' }}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} autoFocus /></Form.Item>
        <Form.Item name="color" label="Color"><Select options={FOLDER_COLORS} /></Form.Item>
        <Form.Item name="description" label="Description"><Input.TextArea maxLength={500} autoSize={{ minRows: 2, maxRows: 4 }} /></Form.Item>
      </Form>
    </Modal>
  );
}
