// Merging two or three records that are the same, after the record comparison of Salesforce and HubSpot: what tells the
// records apart stands side by side, the same values too, a person chooses which record stays and each value that
// differs. A merge can be undone from the record that stayed (SCRM-161, MEMB-111, MEMB-112).
import { useQueries, useQuery } from '@tanstack/react-query';
import { App, Button, Input, Modal, Radio, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import type { FieldDef, ObjectDef, RecordRow } from '../../lib/types';
import { itemsOf } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { FieldValue } from '../../platform/FieldValue';
import { Nothing, Notice } from '../../ui/Page';

/** The facts that say who is who, shown also when they are the same. */
const TELLING: Record<string, string[]> = {
  member: ['date_of_birth', 'cin', 'phone'], lead: ['date_of_birth', 'cin', 'phone', 'email'],
  contact: ['organization_id', 'email', 'phone', 'mobile'], organization: ['npi', 'tax_id', 'phone'],
};
const ADDRESS = ['street', 'unit', 'city', 'state', 'zip'];
const empty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
interface Row { key: string; label: string; field?: FieldDef; text?: (record: RecordRow) => string }

export function MergeModal({ def, master, duplicateId, others = [], onClose }: { def: ObjectDef; master: RecordRow; duplicateId: string; others?: Array<{ id: string; name: string }>; onClose: (merged: boolean) => void }) {
  const { message } = App.useApp();
  const [ids, setIds] = useState([master.id, duplicateId]);
  const [kept, setKept] = useState(master.id);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const members = def.key === 'member';
  const loaded = useQueries({ queries: ids.map((id) => ({ queryKey: ['record', def.key, id], queryFn: () => api<RecordRow>(`/api/o/${def.key}/${id}`) })) });
  const facts = useQuery({ queryKey: ['compare-duplicates', def.key, ids], enabled: members, queryFn: () => api<{ records: Array<{ id: string; plan: string | null; open_cases: string | null }> }>('/api/actions/compare_duplicates', { json: { object: def.key, ids } }) });
  const records = loaded.map((q) => q.data).filter((r): r is RecordRow => Boolean(r));
  const ready = records.length === ids.length;
  const failed = loaded.some((q) => q.error);

  const byKey = new Map(def.fields.map((f) => [f.key, f]));
  const telling: Row[] = (TELLING[def.key] ?? []).flatMap((k) => (byKey.has(k) ? [{ key: k, label: byKey.get(k)!.label, field: byKey.get(k)! }] : []));
  if (byKey.has('street')) telling.push({ key: 'address', label: 'Address', text: (r) => ADDRESS.map((k) => r[k]).filter(Boolean).join(', ') });
  if (members) {
    const fact = (r: RecordRow, key: 'plan' | 'open_cases') => { const found = facts.data?.records.find((f) => f.id === r.id)?.[key]; return found === null ? 'Restricted' : found ?? ''; };
    telling.push({ key: 'plan', label: 'Health plan', text: (r) => fact(r, 'plan') }, { key: 'open_cases', label: 'Open cases', text: (r) => fact(r, 'open_cases') });
  }
  telling.push({ key: 'created_at', label: 'Created on', text: (r) => formatDateTime(r.created_at) });

  const fields = def.fields.filter((f) => !f.readOnly && f.type !== 'autonumber' && f.type !== 'json');
  const differs = (f: FieldDef) => ready && !records.every((r) => JSON.stringify(r[f.key] ?? null) === JSON.stringify(records[0]![f.key] ?? null));
  // The facts come first, each with its choice where the records differ; then every other field that differs.
  const rows: Row[] = [...telling, ...fields.filter((f) => !telling.some((t) => t.key === f.key) && !(byKey.has('street') && ADDRESS.includes(f.key)) && differs(f)).map((f) => ({ key: f.key, label: f.label, field: f }))];

  const keptRecord = records.find((r) => r.id === kept);
  // By default the record that stays wins, except where it is empty and another has a value.
  const pick = (f: FieldDef): string => {
    const chosen = choice[f.key];
    if (chosen && ids.includes(chosen)) return chosen;
    if (keptRecord && empty(keptRecord[f.key])) return records.find((r) => !empty(r[f.key]) && !r._masked?.includes(f.key))?.id ?? kept;
    return kept;
  };
  const addressParts = fields.filter((f) => ADDRESS.includes(f.key));
  // An address is chosen whole, never a street from one record and a city from another.
  const addressText = (r: RecordRow) => ADDRESS.map((k) => r[k]).filter(Boolean).join(', ');
  const addressFrom = choice.address && ids.includes(choice.address) ? choice.address : keptRecord && !addressText(keptRecord) ? records.find(addressText)?.id ?? kept : kept;
  const addressDiffers = addressParts.some(differs);
  const spare = others.filter((o) => !ids.includes(o.id));

  const merge = async () => {
    if (!ready) return;
    if (members && !reason.trim()) { setProblem('Reason is required.'); return; }
    setBusy(true); setProblem(null);
    let done = 0;
    try {
      for (const duplicate of records.filter((r) => r.id !== kept)) {
        const taken = fields.filter((f) => differs(f) && (ADDRESS.includes(f.key) ? addressFrom : pick(f)) === duplicate.id);
        const values = Object.fromEntries(taken.map((f) => [f.key, duplicate[f.key]]));
        await api(`/api/o/${def.key}/merge`, { json: { masterId: kept, duplicateId: duplicate.id, values, reason: reason.trim() || undefined } });
        done += 1;
      }
      message.success(`${def.plural} merged`); onClose(true);
    } catch (e) {
      const why = e instanceof Error ? e.message : 'Could not merge.';
      setProblem(done ? `One record was merged, the other was not. ${why}` : why);
    } finally { setBusy(false); }
  };

  const cell = (row: Row, record: RecordRow | undefined) => {
    if (!record) return null;
    const f = row.field;
    if (!f) {
      const text = row.text!(record) || 'Empty';
      return row.key === 'address' && addressDiffers ? <Radio checked={addressFrom === record.id} onChange={() => setChoice({ ...choice, address: record.id })}>{text}</Radio> : text;
    }
    const value = empty(record[f.key]) ? 'Empty' : <FieldValue field={f} record={record} compact />;
    if (!differs(f) || f.readOnly) return value;
    return <Radio disabled={Boolean(record._masked?.includes(f.key))} checked={pick(f) === record.id} onChange={() => setChoice({ ...choice, [f.key]: record.id })}>{value}</Radio>;
  };

  return (
    <Modal title={`Merge ${itemsOf(def)}`} open width={ids.length > 2 ? 1100 : 900} onCancel={() => onClose(false)} destroyOnHidden
      onOk={() => void merge()} okText={`Merge ${itemsOf(def)}`} okButtonProps={{ loading: busy, disabled: !ready }}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <p>Select the record to keep. Notes, tasks, and files from the others move to it. You can undo the merge from that record.</p>
      {failed ? <Nothing title="A record could not load" /> : (
        <DataTable<Row> opens={null} rowKey="key" size="small" loading={!ready} pagination={false} dataSource={ready ? rows : []} locale={{ emptyText: ' ' }}
          columns={[
            { title: 'Field', dataIndex: 'label', width: 170 },
            ...ids.map((id) => {
              const record = records.find((r) => r.id === id);
              return { key: id, title: <Radio checked={kept === id} onChange={() => { setKept(id); setChoice({}); }}>{kept === id ? 'Keeps: ' : 'Keep '}{record?._name ?? ''}{record?.number ? ` ${String(record.number)}` : ''}</Radio>, render: (_: unknown, row: Row) => cell(row, record) };
            }),
          ]} />
      )}
      {ids.length < 3 && spare.length > 0 && <div className="ss-gap-top"><Select placeholder="Add a third record" aria-label="Add a third record" value={null} options={spare.map((o) => ({ value: o.id, label: o.name }))} onChange={(id: string | null) => id && setIds([...ids, id])} popupMatchSelectWidth={false} /></div>}
      {ids.length === 3 && <div className="ss-gap-top"><Button onClick={() => { const third = ids[2]!; setIds(ids.slice(0, 2)); if (kept === third) setKept(ids[0]!); setChoice({}); }}>Remove the third record</Button></div>}
      {members && <div className="ss-gap-top"><label htmlFor="merge-reason">Reason</label><Input id="merge-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></div>}
      {ready && members && records.some((r) => !empty(r.date_of_birth)) && new Set(records.map((r) => formatDate(r.date_of_birth as string))).size > 1 && <Notice of={[{ tone: 'warn', title: 'The dates of birth differ', why: 'Check that this is one person.' }]} />}
    </Modal>
  );
}
