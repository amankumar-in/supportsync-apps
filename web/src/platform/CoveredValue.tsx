// A protected value: covered everywhere, and shown on the record's own page to whoever may see it, one value at a time. The opening is written to the audit trail.
import { Button, Form, Input } from 'antd';
import { useEffect, useState } from 'react';
import { App } from 'antd';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import type { FieldDef, RecordRow } from '../lib/types';
import { Ask } from '../modules/programs/Ask';
import { FieldValue } from './FieldValue';

/** How long an opened value stands on the screen. */
const SHOWN_FOR = 60_000;
export function CoveredValue({ field, object, record }: { field: FieldDef; object: string; record: RecordRow }) {
  const { can } = useMeta(); const { message } = App.useApp(); const [shown, setShown] = useState<{ value: unknown; label: string | null } | null>(null); const [ask, setAsk] = useState(false); const [busy, setBusy] = useState(false);
  useEffect(() => { if (!shown) return undefined; const t = setTimeout(() => setShown(null), SHOWN_FOR); return () => clearTimeout(t); }, [shown]);
  const open = async (reason?: string) => setShown(await api<{ value: unknown; label: string | null }>(`/api/o/${object}/${record.id}/show-value`, { json: { field: field.key, reason } }));
  const press = async () => { if (field.kind) { setAsk(true); return; } setBusy(true); try { await open(); } catch (e) { message.error(e instanceof Error ? e.message : 'The value could not be shown.'); } finally { setBusy(false); } };
  if (shown) return <span className="ss-covered"><FieldValue field={field} record={{ ...record, _masked: [], [field.key]: shown.value, _labels: { ...record._labels, ...(shown.label ? { [field.key]: shown.label } : {}) } }} /><Button type="link" size="small" onClick={() => setShown(null)}>Hide</Button></span>;
  return <span className="ss-covered"><span>{String(record[field.key])}</span>{can('phi.sensitive') && <Button type="link" size="small" loading={busy} aria-label={`Show ${field.label}`} onClick={() => void press()}>Show</Button>}
    {ask && <Ask title={`Show ${field.label}`} ok="Show" done="The opening is in the audit log" onClose={() => setAsk(false)} run={(v) => open(String(v.reason))}><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoFocus maxLength={500} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item></Ask>}</span>;
}
