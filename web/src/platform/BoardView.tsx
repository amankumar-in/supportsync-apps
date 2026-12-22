import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { App, Badge, Card, Empty, Segmented, Spin, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { formatMoney } from '../lib/format';
import { useMeta } from '../lib/meta';
import { inPipeline } from '../lib/pipeline';
import { useRecords, useSaveRecord, type ListParams } from '../lib/records';
import type { FieldDef, ObjectDef, PicklistOption, RecordRow } from '../lib/types';
import { FieldValue, recordPath } from './FieldValue';

function CardItem({ record, def, fields, canEdit }: { record: RecordRow; def: ObjectDef; fields: FieldDef[]; canEdit: boolean }) {
  const navigate = useNavigate();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: record.id, disabled: !canEdit });
  return (
    <div ref={setNodeRef} {...listeners} {...attributes} className={isDragging ? 'ss-board-card ss-board-card-dragging' : 'ss-board-card'}>
      <Card size="small" hoverable onClick={() => navigate(recordPath(def.key, record.id))}>
        <Typography.Text strong className="ss-board-card-title">{record._name || 'Untitled'}</Typography.Text>
        {fields.map((field) => (record[field.key] === null || record[field.key] === undefined || record[field.key] === '' ? null : (
          <div key={field.key} className="ss-board-card-row"><span className="ss-board-card-label">{field.label}</span><FieldValue field={field} record={record} compact /></div>
        )))}
      </Card>
    </div>
  );
}

function Column({ option, records, def, fields, canEdit, total }: { option: PicklistOption; records: RecordRow[]; def: ObjectDef; fields: FieldDef[]; canEdit: boolean; total: string | null }) {
  const { setNodeRef, isOver } = useDroppable({ id: option.value });
  return (
    <section className={isOver ? 'ss-board-column ss-board-column-over' : 'ss-board-column'} ref={setNodeRef} aria-label={option.label}>
      <header className="ss-board-column-head">
        <Typography.Text strong>{option.label}</Typography.Text>
        <Badge count={records.length} showZero color="var(--ant-color-text-quaternary)" />
        {total && <Typography.Text type="secondary" className="ss-board-total">{total}</Typography.Text>}
      </header>
      <div className="ss-board-cards">
        {records.length === 0 ? <div className="ss-board-empty">No records</div> : records.map((r) => <CardItem key={r.id} record={r} def={def} fields={fields} canEdit={canEdit} />)}
      </div>
    </section>
  );
}

/** Columns are the values of a dropdown field (usually the stage). Dragging a card to another column changes that field. */
export function BoardView({ def, params, boardField }: { def: ObjectDef; params: ListParams; boardField: string }) {
  const { picklist, can } = useMeta();
  const { message } = App.useApp();
  const field = def.fields.find((f) => f.key === boardField)!;
  // A record type with pipelines shows one pipeline at a time, each with its own stages (as HubSpot and Pipedrive do).
  const pipelines = (picklist(def.fields.find((f) => f.key === 'pipeline')?.picklist)?.options ?? []).filter((o) => o.active !== false);
  const [chosen, setChosen] = useState<string | null>(null);
  const pipeline = pipelines.length > 1 ? chosen ?? pipelines[0]!.value : null;
  const options = (picklist(field.picklist)?.options ?? []).filter((o) => o.active !== false && inPipeline(o, pipeline));
  const { data, isLoading } = useRecords(def.key, { ...params, ...(pipeline ? { filters: [...(params.filters ?? []), { field: 'pipeline', op: 'in' as const, value: [pipeline] }] } : {}), page: 1, pageSize: 300 });
  const save = useSaveRecord(def.key);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const canEdit = can(`${def.key}.edit`);
  const cardFields = def.listColumns.map((k) => def.fields.find((f) => f.key === k)).filter((f): f is FieldDef => Boolean(f) && f!.key !== boardField && f!.key !== def.nameField && !def.nameTemplate?.includes(`{${f!.key}}`)).slice(0, 4);
  const amountField = def.fields.find((f) => f.type === 'currency');

  const onDragEnd = async (event: DragEndEvent) => {
    const target = event.over?.id;
    const record = data?.records.find((r) => r.id === event.active.id);
    if (!target || !record || record[boardField] === target) return;
    try {
      await save.mutateAsync({ id: record.id, values: { [boardField]: target } });
      message.success(`Moved to ${options.find((o) => o.value === target)?.label ?? target}`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'Could not move record.');
    }
  };

  if (isLoading) return <div className="ss-center-block"><Spin /></div>;
  const picker = pipeline && <Segmented className="ss-gap-bottom" value={pipeline} onChange={setChosen} options={pipelines.map((p) => ({ value: p.value, label: p.label }))} aria-label="Pipeline" />;
  if (!data?.records.length) return <>{picker}<Empty description="No records" /></>;
  const none = data.records.filter((r) => !options.some((o) => o.value === r[boardField]));
  const columns = none.length ? [{ value: '__none', label: 'None' } as PicklistOption, ...options] : options;
  return (
    <DndContext sensors={sensors} onDragEnd={(e) => void onDragEnd(e)}>
      {picker}
      {data.total > data.records.length && <Typography.Paragraph type="secondary">Showing the first {data.records.length} of {data.total}. Add filters to narrow the board.</Typography.Paragraph>}
      <div className="ss-board">
        {columns.map((option) => {
          const records = option.value === '__none' ? none : data.records.filter((r) => r[boardField] === option.value);
          const total = amountField ? formatMoney(records.reduce((sum, r) => sum + Number(r[amountField.key] ?? 0), 0)) : null;
          return <Column key={option.value} option={option} records={records} def={def} fields={cardFields} canEdit={canEdit && option.value !== '__none'} total={amountField && records.length ? total : null} />;
        })}
      </div>
    </DndContext>
  );
}
