// A card listing one record type with Add and Edit, for small setup tables (Medicare enrollments, payer coding rules, ABNs).
import { PlusOutlined } from '@ant-design/icons';
import { Button, Card } from 'antd';
import { useState, type ReactNode } from 'react';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { Filter, RecordRow } from '../../lib/types';
import { FieldValue } from '../../platform/FieldValue';
import { RecordForm } from '../../platform/RecordForm';
import { useBillingRefresh } from './data';
import { Loaded, NothingHere } from './shared';
import { DataTable } from '../../platform/DataTable';

export function RecordsCard({ object, title, columns, filters, defaults, readOnly, empty, addText, extra }: { object: string; title: string; columns: string[]; filters?: Filter[]; defaults?: Record<string, unknown>; readOnly?: boolean; empty: string; addText: string; extra?: ReactNode }) {
  const { can, meta } = useMeta();
  const refresh = useBillingRefresh();
  const def = meta.objects.find((o) => o.key === object);
  const query = useRecords(object, { filters, pageSize: 200 }, can(`${object}.view`));
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<RecordRow | null>(null);
  if (!def || !can(`${object}.view`)) return null;
  const canAdd = can(`${object}.create`) && !readOnly; const canEdit = can(`${object}.edit`) && !readOnly;
  const fields = columns.map((key) => def.fields.find((f) => f.key === key)).filter((f): f is NonNullable<typeof f> => Boolean(f));
  return (
    <Card size="small" title={title} extra={<>{extra}{canAdd && <Button size="small" icon={<PlusOutlined />} onClick={() => setAdding(true)}>{addText}</Button>}</>}>
      <Loaded query={query} rows={3}>
        {(data) => (data.records.length ? (
          <DataTable<RecordRow> opens={{ run: (r) => setEditing(r), to: (r) => `/o/${object}/${r.id}`, when: () => canEdit }} size="small" rowKey="id" dataSource={data.records} pagination={false} scroll={{ x: 'max-content' }}
            columns={fields.map((f) => ({ title: f.label, render: (_: unknown, r: RecordRow) => <FieldValue field={f} record={r} compact /> }))} />
        ) : <NothingHere text={empty} />)}
      </Loaded>
      <RecordForm object={object} open={adding || Boolean(editing)} record={editing ?? undefined} defaults={editing ? undefined : defaults} onClose={() => { setAdding(false); setEditing(null); }} onSaved={() => { refresh(); void query.refetch(); }} />
    </Card>
  );
}
