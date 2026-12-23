// A section listing one record type with Add and Edit, for small tables (Medicare enrollments, payer coding rules, ABNs).
import { Button } from 'antd';
import { useState, type ReactNode } from 'react';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { Filter, RecordRow } from '../../lib/types';
import { FieldValue } from '../../platform/FieldValue';
import { RecordForm } from '../../platform/RecordForm';
import { useBillingRefresh } from './data';
import { LoadError } from './shared';
import { Nothing, Section } from '../../ui/Page';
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
    <Section title={title} count={query.data?.total} extra={<>{extra}{canAdd && <Button size="small" onClick={() => setAdding(true)}>{addText}</Button>}</>}>
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} /> : <DataTable<RecordRow> opens={{ run: (r) => setEditing(r), to: (r) => `/o/${object}/${r.id}`, when: () => canEdit }} rowKey="id" loading={query.isLoading} dataSource={query.data?.records ?? []} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={fields.slice(1, 4).map((f) => f.label)} locale={{ emptyText: <Nothing title={empty} /> }}
        columns={fields.map((f, i) => ({ title: f.label, key: f.key, render: (_: unknown, r: RecordRow) => { const v = <FieldValue field={f} record={r} compact />; return i ? v : <b>{v}</b>; } }))} />}
      <RecordForm object={object} open={adding || Boolean(editing)} record={editing ?? undefined} defaults={editing ? undefined : defaults} onClose={() => { setAdding(false); setEditing(null); }} onSaved={() => { refresh(); void query.refetch(); }} />
    </Section>
  );
}
