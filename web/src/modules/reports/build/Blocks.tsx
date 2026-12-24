// Other kinds of records in the same report: notes, visits and charges beside the cases of each care manager. Each block has its own figures and filters and meets the others in the row group.
// Precedent: joined reports in Salesforce (blocks that share a grouping field).
import { Button, Input, Select } from 'antd';
import { Icon } from '../../../ui/Icon';
import type { BlockSpec, MeasureFn, MeasureSpec, ReportDefinition } from '../api';
import { pathInfo } from '../fields';
import { slugId } from '../format';
import type { ReportObjects } from './objects';
import { Entries, FieldSelect, FilterRows, replaced, useFields } from './parts';

const COUNTS: Array<{ value: MeasureFn; label: string }> = [{ value: 'count', label: 'Number of records' }, { value: 'count_distinct', label: 'Number of different values' }, { value: 'sum', label: 'Total' }, { value: 'avg', label: 'Average' }, { value: 'median', label: 'Median' }];

function BlockSettings({ block, definition, objects, onChange }: { block: BlockSpec; definition: ReportDefinition; objects: ReportObjects; onChange: (patch: Partial<BlockSpec>) => void }) {
  const own = { object: block.object, calcs: [], buckets: [], related: [] }; const fields = useFields(objects, own); const lead = pathInfo(objects.getObject, definition, definition.rows[0]?.field ?? ''); const object = objects.getObject(block.object);
  // Only a field of the same kind can meet the row group: a person with a person, a program with a program, a month with a month.
  const meets = fields.filter((f) => { const info = pathInfo(objects.getObject, own, f.value); return info?.kind === lead?.kind && (info?.field?.ref ?? '') === (lead?.field?.ref ?? '') && (info?.kind !== 'choice' || info?.field?.picklist === lead?.field?.picklist); });
  const set = (i: number, patch: Partial<MeasureSpec>) => onChange({ measures: replaced(block.measures, i, patch) });
  return (
    <>
      <div className="rb-line"><label>Records</label><Select value={block.object} aria-label="Records" showSearch={{ optionFilterProp: 'label' }} options={objects.objects.map((o) => ({ value: o.key, label: o.plural }))} onChange={(key) => onChange({ object: key, label: objects.getObject(key)?.plural ?? key, row: { field: '' }, measures: [{ id: 'count', fn: 'count' }], filters: undefined })} /></div>
      <div className="rb-line"><label>Name</label><Input value={block.label} maxLength={60} aria-label="Name" onChange={(e) => onChange({ label: e.target.value })} /></div>
      <div className="rb-line"><label>Meets “{lead?.shortLabel}” in</label><FieldSelect fields={meets} value={block.row.field || null} label="Meets in" onChange={(field) => onChange({ row: { field, ...(definition.rows[0]?.grain ? { grain: definition.rows[0].grain } : {}) } })} /></div>
      <div className="rb-line is-tall"><label>Figures</label><div>
        {block.measures.map((m, i) => (
          <div className="rb-pair" key={m.id}>
            <Select value={m.fn} aria-label="Counts" options={COUNTS} onChange={(fn) => set(i, { fn, field: fn === 'count' ? undefined : m.field })} />
            {m.fn !== 'count' && <FieldSelect fields={fields} kinds={m.fn === 'count_distinct' ? undefined : ['number']} value={m.field} label="Field" onChange={(field) => set(i, { field })} />}
            <Button type="text" icon={<Icon name="close" />} disabled={block.measures.length === 1} aria-label="Remove figure" onClick={() => onChange({ measures: block.measures.filter((_, n) => n !== i) })} />
          </div>
        ))}
        {block.measures.length < 6 && <Button size="small" icon={<Icon name="plus" />} onClick={() => onChange({ measures: [...block.measures, { id: slugId('count', block.measures.map((m) => m.id)), fn: 'count' }] })}>Add figure</Button>}
      </div></div>
      {object && <div className="rb-line is-tall"><label>Only where</label><FilterRows objects={objects} definition={own} filters={block.filters ?? []} onChange={(filters) => onChange({ filters: filters.length ? filters : undefined })} /></div>}
    </>
  );
}

/** A block whose meeting field, figures and filters are all there. */
export const blockIsWhole = (b: BlockSpec) => Boolean(b.label.trim() && b.row.field && b.measures.every((m) => m.fn === 'count' || m.field));

export function Blocks({ definition: d, objects, onChange }: { definition: ReportDefinition; objects: ReportObjects; onChange: (patch: Partial<ReportDefinition>) => void }) {
  const blocks = d.blocks ?? []; const put = (next: BlockSpec[]) => onChange({ blocks: next.length ? next : undefined });
  if (d.rows.length !== 1 && !blocks.length) return <p className="rp-note">Group the rows by exactly one field first.</p>;
  return (
    <>
      <Entries<BlockSpec> items={blocks} word="records" onChange={put} entry={(b, i) => ({
        key: b.id, label: b.label, name: b.label, note: b.row.field ? undefined : 'Not finished', wrong: d.rows.length !== 1 ? 'Group the rows by exactly one field.' : objects.getObject(b.object) ? undefined : 'These records are closed to you.',
        settings: <BlockSettings block={b} definition={d} objects={objects} onChange={(patch) => put(replaced(blocks, i, patch))} />,
      })} />
      {blocks.length < 4 && d.rows.length === 1 && <Select className="ss-full" value={null} placeholder={<><Icon name="plus" /> Add records</>} aria-label="Add records" showSearch={{ optionFilterProp: 'label' }} options={objects.objects.map((o) => ({ value: o.key, label: o.plural }))}
        onChange={(key: string | null) => { if (key) put([...blocks, { id: slugId(key, blocks.map((b) => b.id)), label: objects.getObject(key)?.plural ?? key, object: key, row: { field: '' }, measures: [{ id: 'count', fn: 'count' }] }]); }} />}
    </>
  );
}
