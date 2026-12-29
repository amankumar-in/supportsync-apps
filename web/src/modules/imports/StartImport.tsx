// The first step of an import: the record type and the file, or rows pasted from a spreadsheet.
import { handOver } from '../documents/api';
import { Alert, Button, Form, Input, Modal, Select, Upload } from 'antd';
import { Choose } from '../../ui/Choose';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, download } from '../../lib/api';
import { act } from '../cards/data';
import { errorText, importPath } from './data';
import '../../styles/imports.css';
import { Icon } from '../../ui/Icon';

export function StartImport({ object: fixed, types, onClose }: { object?: string; types?: Array<{ key: string; plural: string }>; onClose: () => void }) {
  const navigate = useNavigate(); const [object, setObject] = useState<string | undefined>(fixed); const [how, setHow] = useState<'file' | 'paste'>('file'); const [text, setText] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const start = async (work: () => Promise<{ import_id: string }>) => { setBusy(true); setError(null); try { const r = await work(); onClose(); navigate(importPath(r.import_id)); } catch (e) { setError(errorText(e)); setBusy(false); } };
  const upload = (file: File) => { void start(async () => api(`/api/imports/upload/${object}`, { json: { upload_id: await handOver(file) } })); };
  const name = types?.find((t) => t.key === object)?.plural;
  return (
    <Modal open title={fixed && name ? `Import ${name.toLowerCase()}` : 'New import'} onCancel={onClose} width={560} destroyOnHidden
      footer={<div className="im-foot"><Button type="link" icon={<Icon name="download" />} disabled={!object} onClick={() => void download(`/api/imports/template/${object}`).catch((e) => setError(errorText(e)))}>Download template</Button><span className="ss-toolbar-spacer" /><Button onClick={onClose}>Cancel</Button>{how === 'paste' && <Button type="primary" loading={busy} disabled={!object || !text.trim()} onClick={() => void start(() => act('start_import', { object, text }))}>Next</Button>}</div>}>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form layout="vertical">
        {!fixed && <Form.Item label="Record type" required><Select showSearch={{ optionFilterProp: 'label', filterSort: (a, b, { searchValue: q }) => Number(!a.label?.toLowerCase().startsWith(q.toLowerCase())) - Number(!b.label?.toLowerCase().startsWith(q.toLowerCase())) }} placeholder="Select" value={object} onChange={setObject} options={types?.map((t) => ({ value: t.key, label: t.plural }))} /></Form.Item>}
        <Form.Item><Choose label="How to add the rows" value={how} onChange={setHow} options={[{ value: 'file', label: 'Upload file' }, { value: 'paste', label: 'Paste rows' }]} /></Form.Item>
        {how === 'file' ? (
          <Upload.Dragger accept=".csv,.xlsx,.txt,.tsv" maxCount={1} showUploadList={false} disabled={!object || busy} beforeUpload={(f) => { upload(f); return false; }}>
            <p className="ant-upload-drag-icon"><Icon name="upload" size={24} /></p><p className="ant-upload-text">{busy ? 'Reading file' : 'Drop a file here or select one'}</p><p className="ant-upload-hint">CSV or Excel (.xlsx), header row first, up to 50,000 rows</p>
          </Upload.Dragger>
        ) : <Form.Item label="Rows"><Input.TextArea rows={9} className="im-paste" value={text} onChange={(e) => setText(e.target.value)} placeholder={'First name\tLast name\tPhone'} /></Form.Item>}
      </Form>
    </Modal>
  );
}
