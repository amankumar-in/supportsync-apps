// The fields an agency added to notes and care plans, beside the page and on it (CLIN-283). Precedent: Salesforce's record details beside an editor.
import { Button, Drawer, Form } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { FieldInput } from '../../platform/FieldInput';
import { FieldValue } from '../../platform/FieldValue';
import { Side } from '../../ui/Page';

const isEmpty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
export function OwnFields({ object: key, record, onSave }: { object: 'note' | 'care_plan'; record: RecordRow; /** Left out when the page is locked for this person. */ onSave?: (patch: Record<string, unknown>) => Promise<unknown> | void }) {
  const { object } = useMeta(); const fields = (object(key)?.fields ?? []).filter((f) => f.custom); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [form] = Form.useForm<Record<string, unknown>>();
  const shown = onSave ? fields : fields.filter((f) => !isEmpty(record[f.key])); if (!shown.length) return null;
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v || !onSave) return; setBusy(true);
    try { await onSave(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === undefined ? null : x]))); setOpen(false); } catch { /* the page says what went wrong; the drawer keeps what was typed */ } finally { setBusy(false); }
  };
  return (
    <>
      <Side title="Agency fields" extra={onSave && <Button type="link" size="small" onClick={() => setOpen(true)}>Edit</Button>}>
        <dl className="cl-own">{shown.map((f) => <div key={f.key}><dt>{f.label}</dt><dd>{isEmpty(record[f.key]) ? 'Not recorded' : <FieldValue field={f} record={record} compact />}</dd></div>)}</dl>
      </Side>
      {open && (
        <Drawer open title="Agency fields" size={480} className="ss-form-drawer" onClose={() => setOpen(false)} destroyOnHidden
          footer={<div className="ss-drawer-footer"><Button onClick={() => setOpen(false)}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Save fields</Button></div>}>
          <Form form={form} layout="vertical" requiredMark="optional" initialValues={Object.fromEntries(fields.map((f) => [f.key, record[f.key] ?? undefined]))}>
            {fields.filter((f) => !f.readOnly).map((f) => <Form.Item key={f.key} name={f.key} label={f.label} valuePropName={f.type === 'boolean' ? 'checked' : 'value'} rules={f.required ? [{ required: true, message: `${f.label} is required.` }] : []}><FieldInput field={f} /></Form.Item>)}
          </Form>
        </Drawer>
      )}
    </>
  );
}
