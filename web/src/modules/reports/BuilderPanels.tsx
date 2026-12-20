// The two side panels of the report builder: the field tree (left) and the properties (right),
// with the small dialogs for calculated columns, ranges and conditional measures.
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, EditOutlined, FilterOutlined, FunctionOutlined, PlusOutlined, QuestionCircleOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Collapse, Empty, Form, Input, InputNumber, Modal, Popover, Select, Space, Tag, Tooltip, Tree, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import type { Filter } from '../../lib/types';
import { FilterBuilder, filterIsComplete } from '../../platform/FilterBuilder';
import { CHART_TYPES, type BucketSpec, type CalcSpec, type GroupSpec, type Highlight, type MeasureFn, type MeasureSpec, type ReportDefinition, type ValueFormat } from './api';
import { fieldTree, filterTree, KIND_WORDS, pathInfo, type FieldNode, type ValueKind } from './fields';
import { slugId } from './format';

type Change = (patch: Partial<ReportDefinition>) => void;
export interface PanelProps { definition: ReportDefinition; onChange: Change }

const FN_OPTIONS: Array<{ value: MeasureFn; label: string }> = [
  { value: 'count', label: 'Number of records' }, { value: 'count_distinct', label: 'Number of different values' }, { value: 'sum', label: 'Total' }, { value: 'avg', label: 'Average' },
  { value: 'median', label: 'Median' }, { value: 'min', label: 'Lowest' }, { value: 'max', label: 'Highest' }, { value: 'formula', label: 'Formula over other measures' },
];
const FORMAT_OPTIONS: Array<{ value: ValueFormat; label: string }> = [{ value: 'number', label: 'Number' }, { value: 'currency', label: 'Dollars' }, { value: 'percent', label: 'Percent' }, { value: 'days', label: 'Days' }];
const GRAINS = [{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'quarter', label: 'Quarter' }, { value: 'year', label: 'Year' }];
const KIND_TAG: Record<ValueKind, string> = { text: 'Aa', number: '#', date: 'Date', yesno: 'Y/N', choice: 'List', record: 'Link', person: 'Person', bucket: 'Range', other: '' };

// ---------- Left: fields ----------

export function FieldPanel({ definition, onChange, onObject, lockObject }: PanelProps & { onObject: (object: string) => void; lockObject?: boolean }) {
  const { meta, object: getObject, can } = useMeta();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<FieldNode | null>(null);
  const [expanded, setExpanded] = useState<React.Key[]>([]);
  const tree = useMemo(() => fieldTree(getObject, can, definition.object, can('phi.sensitive')), [getObject, can, definition.object]);
  const shown = useMemo(() => filterTree(tree, search), [tree, search]);
  const index = useMemo(() => { const map = new Map<string, FieldNode>(); const walk = (nodes: FieldNode[]) => nodes.forEach((n) => { map.set(n.key, n); if (n.children) walk(n.children); }); walk(tree); return map; }, [tree]);
  const objects = meta.objects.filter((o) => can(`${o.key}.view`)).sort((a, b) => a.plural.localeCompare(b.plural));
  const used = new Set([...definition.columns.map((c) => c.field), ...definition.rows.map((g) => g.field), ...definition.cols.map((g) => g.field), ...definition.measures.map((m) => m.field ?? '')]);
  const allKeys = useMemo(() => { const keys: string[] = []; const walk = (nodes: FieldNode[]) => nodes.forEach((n) => { if (n.children?.length) { keys.push(n.key); walk(n.children); } }); walk(shown); return keys; }, [shown]);

  const info = selected ? pathInfo(getObject, definition, selected.key) : null;
  const numeric = selected?.kind === 'number';
  const add = {
    column: () => selected && !definition.columns.some((c) => c.field === selected.key) && onChange({ columns: [...definition.columns, { field: selected.key }] }),
    row: () => selected && onChange({ rows: [...definition.rows, { field: selected.key, ...(selected.kind === 'date' ? { grain: 'month' as const } : {}) }].slice(0, 3) }),
    col: () => selected && onChange({ cols: [...definition.cols, { field: selected.key, ...(selected.kind === 'date' ? { grain: 'month' as const } : {}) }].slice(0, 2) }),
    measure: () => selected && onChange({ measures: [...definition.measures, { id: slugId(`${numeric ? 'total' : 'different'} ${selected.title}`, definition.measures.map((m) => m.id)), fn: (numeric ? 'sum' : 'count_distinct') as MeasureFn, field: selected.key }].slice(0, 12) }),
    filter: () => selected && onChange({ filters: [...definition.filters, { field: selected.key, op: selected.kind === 'date' ? 'relative' : ['choice', 'record', 'person'].includes(selected.kind) ? 'in' : selected.kind === 'number' ? 'gte' : selected.kind === 'yesno' ? 'eq' : 'contains' }] }),
  };

  return (
    <div className="ss-rb-fields">
      <label className="ss-rb-label" htmlFor="rb-object">Report on</label>
      <Select id="rb-object" className="ss-full" showSearch={{ optionFilterProp: 'label' }} value={definition.object} disabled={lockObject} onChange={onObject} options={objects.map((o) => ({ value: o.key, label: o.plural }))} />
      <Input.Search className="ss-rb-search" allowClear placeholder="Search fields" aria-label="Search fields" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="ss-rb-tree" aria-label="Fields. Use the arrow keys to move and Enter to choose a field.">
        {shown.length ? (
          <Tree<FieldNode>
            blockNode treeData={shown} fieldNames={{ key: 'key', title: 'title', children: 'children' }} height={380}
            expandedKeys={search ? allKeys : expanded} onExpand={(keys) => setExpanded(keys)}
            selectedKeys={selected ? [selected.key] : []} onSelect={(_, event) => setSelected(index.get(String(event.node.key)) ?? null)}
            titleRender={(node) => (
              <span className="ss-rb-node" title={node.help}>
                <span className="ss-rb-node-title">{node.title}</span>
                {used.has(node.key) && <span className="ss-rb-used" aria-label="in use" />}
                <span className="ss-rb-kind">{KIND_TAG[node.kind]}</span>
              </span>
            )}
          />
        ) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No field matches" />}
      </div>
      <div className="ss-rb-add" aria-live="polite">
        {selected && info ? (
          <>
            <Typography.Text strong className="ss-rb-selected">{info.label}</Typography.Text>
            <Typography.Text type="secondary" className="ss-rb-selected-kind">{KIND_WORDS[selected.kind]}{selected.help ? ` · ${selected.help}` : ''}</Typography.Text>
            <Space wrap size={6}>
              <Button size="small" onClick={add.column}>Add as column</Button>
              <Button size="small" onClick={add.row} disabled={definition.rows.length >= 3}>Group rows</Button>
              <Button size="small" onClick={add.col} disabled={definition.cols.length >= 2}>Group columns</Button>
              <Button size="small" onClick={add.measure} disabled={selected.kind === 'other'}>{numeric ? 'Total it' : 'Count different'}</Button>
              <Button size="small" icon={<FilterOutlined />} onClick={add.filter}>Filter</Button>
            </Space>
          </>
        ) : <Typography.Text type="secondary">Choose a field, then say how to use it. Open a linked record (for example Member) to use its fields.</Typography.Text>}
      </div>
    </div>
  );
}

// ---------- Small pieces ----------

function Mover({ index, count, onMove, onRemove, label }: { index: number; count: number; onMove: (to: number) => void; onRemove: () => void; label: string }) {
  return (
    <span className="ss-rb-mover">
      <Button size="small" type="text" icon={<ArrowUpOutlined />} disabled={index === 0} onClick={() => onMove(index - 1)} aria-label={`Move ${label} up`} />
      <Button size="small" type="text" icon={<ArrowDownOutlined />} disabled={index === count - 1} onClick={() => onMove(index + 1)} aria-label={`Move ${label} down`} />
      <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={onRemove} aria-label={`Remove ${label}`} />
    </span>
  );
}
const moved = <T,>(list: T[], from: number, to: number) => { const next = [...list]; const [item] = next.splice(from, 1); next.splice(to, 0, item!); return next; };
const without = <T,>(list: T[], index: number) => list.filter((_, i) => i !== index);
const replaced = <T,>(list: T[], index: number, patch: Partial<T>) => list.map((item, i) => (i === index ? { ...item, ...patch } : item));

function useFieldOptions(definition: ReportDefinition, kinds?: ValueKind[]) {
  const { object: getObject, can } = useMeta();
  return useMemo(() => {
    const out: Array<{ value: string; label: string }> = [];
    const walk = (nodes: FieldNode[], trail: string) => nodes.forEach((node) => {
      const label = trail ? `${trail} › ${node.title}` : node.title;
      if (!kinds || kinds.includes(node.kind)) out.push({ value: node.key, label });
      if (node.children) walk(node.children, label);
    });
    walk(fieldTree(getObject, can, definition.object, can('phi.sensitive')), '');
    for (const calc of definition.calcs) if (!kinds || kinds.includes('number')) out.push({ value: `calc:${calc.id}`, label: `${calc.label} (calculated)` });
    for (const bucket of definition.buckets) if (!kinds || kinds.includes('bucket')) out.push({ value: `bucket:${bucket.id}`, label: `${bucket.label} (ranges)` });
    return out;
  }, [getObject, can, definition.object, definition.calcs, definition.buckets, kinds]);
}

function GroupList({ title, help, groups, max, definition, onChange }: { title: string; help: string; groups: GroupSpec[]; max: number; definition: ReportDefinition; onChange: (groups: GroupSpec[]) => void }) {
  const { object: getObject } = useMeta();
  const options = useFieldOptions(definition);
  return (
    <div className="ss-rb-block">
      <div className="ss-rb-block-head"><Typography.Text strong>{title}</Typography.Text><Typography.Text type="secondary">{groups.length} of {max}</Typography.Text></div>
      {!groups.length && <Typography.Text type="secondary">{help}</Typography.Text>}
      {groups.map((group, index) => {
        const info = pathInfo(getObject, definition, group.field);
        return (
          <div className="ss-rb-item" key={`${group.field}:${index}`}>
            <div className="ss-rb-item-main">
              <Select className="ss-full" size="small" showSearch={{ optionFilterProp: 'label' }} value={group.field} options={options} aria-label={`${title} ${index + 1}`}
                onChange={(field) => onChange(replaced(groups, index, { field, grain: pathInfo(getObject, definition, field)?.kind === 'date' ? group.grain ?? 'month' : undefined }))} status={info ? undefined : 'error'} />
              {info?.kind === 'date' && <Select size="small" className="ss-rb-grain" value={group.grain ?? 'month'} options={GRAINS} onChange={(grain) => onChange(replaced(groups, index, { grain }))} aria-label="Group dates by" />}
            </div>
            <Mover index={index} count={groups.length} label={info?.label ?? 'group'} onMove={(to) => onChange(moved(groups, index, to))} onRemove={() => onChange(without(groups, index))} />
          </div>
        );
      })}
      {groups.length < max && <Select className="ss-full ss-rb-adder" size="small" showSearch={{ optionFilterProp: 'label' }} value={null} placeholder="Add a field to group by" options={options} onChange={(field: string | null) => field && onChange([...groups, { field, ...(pathInfo(getObject, definition, field)?.kind === 'date' ? { grain: 'month' as const } : {}) }])} aria-label={`Add to ${title.toLowerCase()}`} />}
    </div>
  );
}

// ---------- Dialogs ----------

function FormulaHelp({ where }: { where: 'column' | 'summary' }) {
  const help = useQuery({ queryKey: ['reports', 'formula-help'], queryFn: () => api<{ functions: Array<{ name: string; help: string; where: string }> }>('/api/reports/formula-help'), staleTime: Infinity });
  return (
    <Popover trigger="click" placement="left" title="What a formula can use" content={(
      <div className="ss-rb-formula-help">
        <Typography.Paragraph>{where === 'column' ? 'Write field names in square brackets, for example [end_date] or [member_id.date_of_birth].' : 'Write the names of other measures, for example accepted / total * 100.'} Use + − * / and brackets, text in quotes, and = &lt; &gt; AND OR NOT.</Typography.Paragraph>
        <ul>{(help.data?.functions ?? []).filter((f) => f.where === 'both' || f.where === where).map((f) => <li key={f.name}><code>{f.help}</code></li>)}</ul>
      </div>
    )}>
      <Button size="small" type="link" icon={<QuestionCircleOutlined />}>What can I write?</Button>
    </Popover>
  );
}

function CalcDialog({ open, initial, definition, onCancel, onSave }: { open: boolean; initial: CalcSpec | null; definition: ReportDefinition; onCancel: () => void; onSave: (calc: CalcSpec) => void }) {
  const [form] = Form.useForm();
  const options = useFieldOptions(definition);
  return (
    <Modal open={open} title={initial ? 'Change calculated column' : 'New calculated column'} onCancel={onCancel} onOk={() => form.submit()} okText="Save" destroyOnHidden width={640}>
      <Form form={form} layout="vertical" initialValues={initial ?? { format: 'number' }} onFinish={(v) => onSave({ id: initial?.id ?? slugId(v.label, definition.calcs.map((c) => c.id)), label: v.label.trim(), formula: v.formula, format: v.format, decimals: v.decimals ?? undefined })}>
        <Form.Item name="label" label="Name" rules={[{ required: true, message: 'Give the column a name.' }]}><Input maxLength={80} placeholder="Days open" /></Form.Item>
        <Form.Item label="Formula" required extra={<FormulaHelp where="column" />}>
          <Form.Item name="formula" noStyle rules={[{ required: true, message: 'Type a formula.' }]}><Input.TextArea rows={3} maxLength={2000} className="ss-rb-formula" spellCheck={false} placeholder='DATEDIFF(TODAY(), [enrolled_on], "days")' /></Form.Item>
        </Form.Item>
        <Form.Item label="Insert a field">
          <Select showSearch={{ optionFilterProp: 'label' }} value={null} placeholder="Choose a field to add to the formula" options={options.filter((o) => !o.value.startsWith('bucket:') && o.value !== `calc:${initial?.id}`)}
            onChange={(field: string | null) => field && form.setFieldValue('formula', `${form.getFieldValue('formula') ?? ''}[${field}]`)} />
        </Form.Item>
        <Space size="large" wrap>
          <Form.Item name="format" label="Show as"><Select className="ss-rb-format" options={[...FORMAT_OPTIONS, { value: 'text', label: 'Text' }]} /></Form.Item>
          <Form.Item name="decimals" label="Decimal places"><InputNumber min={0} max={4} /></Form.Item>
        </Space>
      </Form>
    </Modal>
  );
}

function BucketDialog({ open, initial, definition, onCancel, onSave }: { open: boolean; initial: BucketSpec | null; definition: ReportDefinition; onCancel: () => void; onSave: (bucket: BucketSpec) => void }) {
  const [form] = Form.useForm();
  const sources = useFieldOptions(definition, ['number']);
  return (
    <Modal open={open} title={initial ? 'Change ranges' : 'New ranges'} onCancel={onCancel} onOk={() => form.submit()} okText="Save" destroyOnHidden width={640}>
      <Typography.Paragraph type="secondary">Ranges put a number into named bands, for example ages into “0–17”, “18–64” and “65 and over”. A value belongs to a band when it is at least “From” and less than “Up to”.</Typography.Paragraph>
      <Form form={form} layout="vertical" initialValues={initial ?? { other: 'Other', ranges: [{ label: '', from: 0, to: null }] }}
        onFinish={(v) => onSave({ id: initial?.id ?? slugId(v.label, definition.buckets.map((b) => b.id)), label: v.label.trim(), source: v.source, other: v.other?.trim() || 'Other', ranges: (v.ranges as BucketSpec['ranges']).map((r) => ({ label: r.label.trim(), from: r.from ?? null, to: r.to ?? null })) })}>
        <Form.Item name="label" label="Name" rules={[{ required: true, message: 'Give the ranges a name.' }]}><Input maxLength={80} placeholder="Age band" /></Form.Item>
        <Form.Item name="source" label="Number to put into ranges" rules={[{ required: true, message: 'Choose a number field or a calculated column.' }]}><Select showSearch={{ optionFilterProp: 'label' }} options={sources.filter((o) => o.value !== `bucket:${initial?.id}`)} /></Form.Item>
        <Form.List name="ranges" rules={[{ validator: async (_, ranges) => { if (!ranges?.length) throw new Error('Add at least one range.'); } }]}>
          {(fields, { add, remove }, { errors }) => (
            <>
              {fields.map((field) => (
                <Space key={field.key} align="baseline" wrap className="ss-rb-range">
                  <Form.Item name={[field.name, 'label']} rules={[{ required: true, message: 'Name it.' }]}><Input placeholder="Name, for example 0–17" maxLength={80} aria-label="Range name" /></Form.Item>
                  <Form.Item name={[field.name, 'from']}><InputNumber placeholder="From" aria-label="From (at least)" /></Form.Item>
                  <Form.Item name={[field.name, 'to']}><InputNumber placeholder="Up to" aria-label="Up to (less than)" /></Form.Item>
                  <Button type="text" danger icon={<DeleteOutlined />} onClick={() => remove(field.name)} aria-label="Remove range" />
                </Space>
              ))}
              <Form.ErrorList errors={errors} />
              <Button icon={<PlusOutlined />} onClick={() => add({ label: '', from: null, to: null })}>Add a range</Button>
            </>
          )}
        </Form.List>
        <Form.Item name="other" label="Name for everything else" className="ss-gap-top"><Input maxLength={80} /></Form.Item>
      </Form>
    </Modal>
  );
}

function MeasureFilterDialog({ open, measure, definition, onCancel, onSave }: { open: boolean; measure: MeasureSpec | null; definition: ReportDefinition; onCancel: () => void; onSave: (filters: Filter[]) => void }) {
  const [filters, setFilters] = useState<Filter[]>((measure?.filters ?? []) as Filter[]);
  return (
    <Modal open={open} title="Only count records where" onCancel={onCancel} onOk={() => onSave(filters.filter(filterIsComplete))} okText="Save" destroyOnHidden width={720} afterOpenChange={(now) => now && setFilters((measure?.filters ?? []) as Filter[])}>
      <Typography.Paragraph type="secondary">This measure counts or totals only the records that match every filter here. Use it to compare a part with the whole, for example “accepted referrals” next to “all referrals”.</Typography.Paragraph>
      <div className="ss-filters-inline"><FilterBuilder object={definition.object} filters={filters} match="and" onChange={(next) => setFilters(next)} /></div>
    </Modal>
  );
}

// ---------- Right: properties ----------

export function PropertiesPanel({ definition, onChange }: PanelProps) {
  const { object: getObject } = useMeta();
  const fieldOptions = useFieldOptions(definition);
  const numberOptions = useFieldOptions(definition, ['number']);
  const [calc, setCalc] = useState<{ item: CalcSpec | null } | null>(null);
  const [bucket, setBucket] = useState<{ item: BucketSpec | null } | null>(null);
  const [measureFilter, setMeasureFilter] = useState<number | null>(null);
  const measures = definition.measures;
  const setMeasure = (index: number, patch: Partial<MeasureSpec>) => onChange({ measures: replaced(measures, index, patch) });
  const measureName = (m: MeasureSpec) => m.label?.trim() || (m.fn === 'count' && !m.field ? 'Number of records' : `${FN_OPTIONS.find((f) => f.value === m.fn)?.label ?? ''} ${m.field ? pathInfo(getObject, definition, m.field)?.shortLabel.toLowerCase() ?? '' : ''}`.trim());
  const targets = [...measures.map((m) => ({ value: m.id, label: measureName(m) })), ...definition.columns.filter((c) => pathInfo(getObject, definition, c.field)?.kind === 'number').map((c) => ({ value: c.field, label: `${pathInfo(getObject, definition, c.field)?.label} (record column)` }))];
  const chartInfo = CHART_TYPES.find((c) => c.value === definition.chart.type);

  const section = (key: string, label: ReactNode, children: ReactNode) => ({ key, label, children });
  return (
    <div className="ss-rb-props">
      <Collapse
        size="small" ghost defaultActiveKey={['groups', 'measures', 'chart']}
        items={[
          section('groups', 'Groups', (
            <>
              <GroupList title="Rows" help="Not grouped: the report lists records." groups={definition.rows} max={3} definition={definition} onChange={(rows) => onChange({ rows })} />
              <GroupList title="Columns" help="Add a field here to make a matrix (pivot)." groups={definition.cols} max={2} definition={definition} onChange={(cols) => onChange({ cols })} />
            </>
          )),
          section('measures', `Measures (${measures.length})`, (
            <>
              {measures.map((measure, index) => (
                <div className="ss-rb-measure" key={measure.id}>
                  <div className="ss-rb-item">
                    <Select size="small" className="ss-full" value={measure.fn} options={FN_OPTIONS} aria-label={`Measure ${index + 1}: how to work it out`}
                      onChange={(fn) => setMeasure(index, { fn, field: fn === 'count' || fn === 'formula' ? undefined : measure.field, formula: fn === 'formula' ? measure.formula ?? '' : undefined })} />
                    <Mover index={index} count={measures.length} label={measureName(measure)} onMove={(to) => onChange({ measures: moved(measures, index, to) })} onRemove={() => onChange({ measures: without(measures, index) })} />
                  </div>
                  {measure.fn === 'formula'
                    ? <Input.TextArea size="small" rows={2} className="ss-rb-formula" spellCheck={false} value={measure.formula} placeholder={`For example ${measures[0]?.id ?? 'a'} / ${measures[1]?.id ?? 'b'} * 100`} onChange={(e) => setMeasure(index, { formula: e.target.value })} aria-label="Summary formula" />
                    : measure.fn !== 'count' && <Select size="small" className="ss-full" showSearch={{ optionFilterProp: 'label' }} value={measure.field} placeholder="Choose a field" options={['sum', 'avg', 'median'].includes(measure.fn) ? numberOptions : fieldOptions} onChange={(field) => setMeasure(index, { field })} aria-label="Field" status={measure.field ? undefined : 'warning'} />}
                  <Input size="small" value={measure.label} placeholder={measureName({ ...measure, label: undefined })} onChange={(e) => setMeasure(index, { label: e.target.value })} aria-label="Measure name" maxLength={80} />
                  <div className="ss-rb-item">
                    <Select size="small" className="ss-full" value={measure.format ?? null} placeholder="Format" allowClear options={FORMAT_OPTIONS} onChange={(format) => setMeasure(index, { format: format ?? undefined })} aria-label="Format" />
                    <InputNumber size="small" min={0} max={4} value={measure.decimals} placeholder="Dec." onChange={(decimals) => setMeasure(index, { decimals: decimals ?? undefined })} aria-label="Decimal places" className="ss-rb-decimals" />
                    <Select size="small" className="ss-full" value={measure.show ?? 'value'} aria-label="Show as" onChange={(show) => setMeasure(index, { show })}
                      options={[{ value: 'value', label: 'As a number' }, { value: 'pct_total', label: '% of grand total' }, { value: 'pct_row', label: '% of its row' }, { value: 'pct_col', label: '% of its column' }]} />
                  </div>
                  <div className="ss-rb-item">
                    <Typography.Text type="secondary" className="ss-rb-id">Name in formulas: <code>{measure.id}</code></Typography.Text>
                    {measure.fn !== 'formula' && <Button size="small" type="link" icon={<FilterOutlined />} onClick={() => setMeasureFilter(index)}>{measure.filters?.length ? `Only when (${measure.filters.length})` : 'Only when…'}</Button>}
                  </div>
                </div>
              ))}
              <Space wrap>
                <Button size="small" icon={<PlusOutlined />} disabled={measures.length >= 12} onClick={() => onChange({ measures: [...measures, { id: slugId('count', measures.map((m) => m.id)), fn: 'count' }] })}>Add a measure</Button>
                <Button size="small" icon={<FunctionOutlined />} disabled={measures.length >= 12} onClick={() => onChange({ measures: [...measures, { id: slugId('formula', measures.map((m) => m.id)), fn: 'formula', formula: '', format: 'percent', decimals: 1 }] })}>Add a formula</Button>
                <FormulaHelp where="summary" />
              </Space>
            </>
          )),
          section('chart', 'Chart', (
            <>
              <Select className="ss-full" value={definition.chart.type} options={CHART_TYPES.map((c) => ({ value: c.value, label: c.label }))} onChange={(type) => onChange({ chart: { ...definition.chart, type } })} aria-label="Chart type" />
              <Typography.Text type="secondary" className="ss-rb-hint">{chartInfo?.needs}</Typography.Text>
              {measures.length > 1 && <Select className="ss-full ss-rb-adder" allowClear placeholder="Measure to draw (all of one kind when empty)" value={definition.chart.measure} options={measures.map((m) => ({ value: m.id, label: measureName(m) }))} onChange={(measure) => onChange({ chart: { ...definition.chart, measure } })} aria-label="Measure to draw" />}
              {definition.chart.type === 'scatter' && <Select className="ss-full ss-rb-adder" allowClear placeholder="Second measure (up and down)" value={definition.chart.measure2} options={measures.map((m) => ({ value: m.id, label: measureName(m) }))} onChange={(measure2) => onChange({ chart: { ...definition.chart, measure2 } })} aria-label="Second measure" />}
              {definition.chart.type === 'gauge' && <InputNumber className="ss-full ss-rb-adder" placeholder="Target" value={definition.chart.target} onChange={(target) => onChange({ chart: { ...definition.chart, target: target ?? undefined } })} aria-label="Target" />}
              <Checkbox className="ss-rb-adder" checked={Boolean(definition.chart.showLabels)} onChange={(e) => onChange({ chart: { ...definition.chart, showLabels: e.target.checked } })}>Show numbers on the chart</Checkbox>
            </>
          )),
          section('columns', `Record columns (${definition.columns.length})`, (
            <>
              {!definition.columns.length && <Typography.Text type="secondary">Uses the record type’s usual list columns.</Typography.Text>}
              {definition.columns.map((column, index) => {
                const info = pathInfo(getObject, definition, column.field);
                return (
                  <div className="ss-rb-item" key={column.field}>
                    <Input size="small" value={column.label} placeholder={info?.label ?? 'Field no longer exists'} status={info ? undefined : 'error'} onChange={(e) => onChange({ columns: replaced(definition.columns, index, { label: e.target.value || undefined }) })} aria-label={`Heading for ${info?.label ?? 'column'}`} maxLength={80} />
                    <Mover index={index} count={definition.columns.length} label={info?.label ?? 'column'} onMove={(to) => onChange({ columns: moved(definition.columns, index, to) })} onRemove={() => onChange({ columns: without(definition.columns, index) })} />
                  </div>
                );
              })}
              <Select className="ss-full ss-rb-adder" size="small" showSearch={{ optionFilterProp: 'label' }} value={null} placeholder="Add a column" options={fieldOptions.filter((o) => !definition.columns.some((c) => c.field === o.value))} onChange={(field: string | null) => field && onChange({ columns: [...definition.columns, { field }] })} aria-label="Add a record column" />
              <Select className="ss-full ss-rb-adder" size="small" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Sort records by" value={definition.detailSort?.[0]?.field} options={fieldOptions} onChange={(field) => onChange({ detailSort: field ? [{ field, dir: definition.detailSort?.[0]?.dir ?? 'asc' }] : [] })} aria-label="Sort records by" />
              {definition.detailSort?.[0] && <Select className="ss-full ss-rb-adder" size="small" value={definition.detailSort[0].dir} options={[{ value: 'asc', label: 'Smallest or earliest first' }, { value: 'desc', label: 'Largest or latest first' }]} onChange={(dir) => onChange({ detailSort: [{ field: definition.detailSort![0]!.field, dir }] })} aria-label="Sort direction" />}
            </>
          )),
          section('calcs', `Calculated columns and ranges (${definition.calcs.length + definition.buckets.length})`, (
            <>
              {definition.calcs.map((item, index) => (
                <div className="ss-rb-item" key={item.id}>
                  <span className="ss-rb-item-main"><Tag>Formula</Tag>{item.label}</span>
                  <span className="ss-rb-mover"><Button size="small" type="text" icon={<EditOutlined />} onClick={() => setCalc({ item })} aria-label={`Change ${item.label}`} /><Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={() => onChange({ calcs: without(definition.calcs, index) })} aria-label={`Remove ${item.label}`} /></span>
                </div>
              ))}
              {definition.buckets.map((item, index) => (
                <div className="ss-rb-item" key={item.id}>
                  <span className="ss-rb-item-main"><Tag>Ranges</Tag>{item.label}</span>
                  <span className="ss-rb-mover"><Button size="small" type="text" icon={<EditOutlined />} onClick={() => setBucket({ item })} aria-label={`Change ${item.label}`} /><Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={() => onChange({ buckets: without(definition.buckets, index) })} aria-label={`Remove ${item.label}`} /></span>
                </div>
              ))}
              <Space wrap className="ss-rb-adder">
                <Button size="small" icon={<FunctionOutlined />} onClick={() => setCalc({ item: null })}>New calculated column</Button>
                <Button size="small" icon={<PlusOutlined />} onClick={() => setBucket({ item: null })}>New ranges</Button>
              </Space>
              <Typography.Text type="secondary" className="ss-rb-hint">Once made, they appear in every field list of this report: group by them, total them or show them as columns.</Typography.Text>
            </>
          )),
          section('highlights', `Highlights (${definition.highlights.length})`, (
            <>
              {definition.highlights.map((rule, index) => (
                <div className="ss-rb-measure" key={index}>
                  <div className="ss-rb-item">
                    <Select size="small" className="ss-full" value={rule.target} options={targets} onChange={(target) => onChange({ highlights: replaced(definition.highlights, index, { target }) })} aria-label="Value to highlight" />
                    <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={() => onChange({ highlights: without(definition.highlights, index) })} aria-label="Remove highlight" />
                  </div>
                  <div className="ss-rb-item">
                    <Select size="small" className="ss-rb-op" value={rule.op} onChange={(op) => onChange({ highlights: replaced(definition.highlights, index, { op }) })} aria-label="When"
                      options={[{ value: 'gt', label: 'more than' }, { value: 'gte', label: 'at least' }, { value: 'lt', label: 'less than' }, { value: 'lte', label: 'at most' }, { value: 'eq', label: 'exactly' }, { value: 'between', label: 'between' }]} />
                    <InputNumber size="small" value={rule.value} onChange={(value) => onChange({ highlights: replaced(definition.highlights, index, { value: value ?? 0 }) })} aria-label="Value" />
                    {rule.op === 'between' && <InputNumber size="small" value={rule.value2} onChange={(value2) => onChange({ highlights: replaced(definition.highlights, index, { value2: value2 ?? undefined }) })} aria-label="Second value" />}
                    <Select size="small" className="ss-rb-color" value={rule.color} onChange={(color) => onChange({ highlights: replaced(definition.highlights, index, { color }) })} aria-label="Colour"
                      options={(['green', 'gold', 'red', 'blue'] as const).map((color) => ({ value: color, label: <span className={`ss-hl ss-hl-${color}`}>{color === 'gold' ? 'Amber' : color[0]!.toUpperCase() + color.slice(1)}</span> }))} />
                  </div>
                </div>
              ))}
              <Button size="small" icon={<PlusOutlined />} disabled={!targets.length} onClick={() => onChange({ highlights: [...definition.highlights, { target: targets[0]!.value, op: 'gt', value: 0, color: 'gold' } as Highlight] })}>Add a highlight</Button>
              <Typography.Text type="secondary" className="ss-rb-hint">Colours a number when it passes a value. The first rule that matches wins.</Typography.Text>
            </>
          )),
          section('options', 'Sort, limit and totals', (
            <>
              <Select className="ss-full" value={definition.sort?.by ?? 'label'} aria-label="Sort groups by" onChange={(by) => onChange({ sort: { by, dir: definition.sort?.dir ?? (by === 'label' ? 'asc' : 'desc') } })}
                options={[{ value: 'label', label: 'Sort groups by name or date' }, ...measures.map((m) => ({ value: m.id, label: `Sort groups by ${measureName(m).toLowerCase()}` }))]} />
              <Select className="ss-full ss-rb-adder" value={definition.sort?.dir ?? 'asc'} aria-label="Sort direction" onChange={(dir) => onChange({ sort: { by: definition.sort?.by ?? 'label', dir } })} options={[{ value: 'asc', label: 'Smallest or first at the top' }, { value: 'desc', label: 'Largest or last at the top' }]} />
              <div className="ss-rb-item ss-rb-adder"><Typography.Text>Show only the top</Typography.Text><InputNumber min={1} max={5000} value={definition.limit ?? undefined} placeholder="All" onChange={(limit) => onChange({ limit: limit ?? null })} aria-label="Top groups to show" /><Typography.Text>groups</Typography.Text></div>
              <Checkbox className="ss-rb-check" checked={definition.showSubtotals !== false} onChange={(e) => onChange({ showSubtotals: e.target.checked })}>Subtotals for each group</Checkbox>
              <Checkbox className="ss-rb-check" checked={definition.showTotals !== false} onChange={(e) => onChange({ showTotals: e.target.checked })}>Grand total</Checkbox>
              <Checkbox className="ss-rb-check" checked={definition.showDetails !== false} onChange={(e) => onChange({ showDetails: e.target.checked })}>List the records under the summary</Checkbox>
            </>
          )),
          section('dashboard', 'On a dashboard', (
            <>
              <Typography.Text type="secondary" className="ss-rb-hint">A dashboard’s period filter needs a date to work on. Leave empty to let the report choose.</Typography.Text>
              <Select className="ss-full ss-rb-adder" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Date the period applies to" value={definition.dashboardFields?.date} aria-label="Date the dashboard period applies to"
                options={[{ value: 'none', label: 'Never limit this report by period' }, ...fieldOptions.filter((o) => pathInfo(getObject, definition, o.value)?.kind === 'date')]} onChange={(date) => onChange({ dashboardFields: { ...definition.dashboardFields, date } })} />
              <Select className="ss-full ss-rb-adder" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Person the care manager filter applies to" value={definition.dashboardFields?.careManager} aria-label="Person the care manager filter applies to"
                options={[{ value: 'none', label: 'Never limit this report by person' }, ...fieldOptions.filter((o) => pathInfo(getObject, definition, o.value)?.kind === 'person')]} onChange={(careManager) => onChange({ dashboardFields: { ...definition.dashboardFields, careManager } })} />
            </>
          )),
        ]}
      />
      {definition.cols.length > 0 && !definition.rows.length && <Alert type="info" showIcon title="Group rows by a field too, so the columns have something to split." />}
      <CalcDialog open={Boolean(calc)} initial={calc?.item ?? null} definition={definition} onCancel={() => setCalc(null)} onSave={(item) => { onChange({ calcs: calc?.item ? definition.calcs.map((c) => (c.id === item.id ? item : c)) : [...definition.calcs, item] }); setCalc(null); }} />
      <BucketDialog open={Boolean(bucket)} initial={bucket?.item ?? null} definition={definition} onCancel={() => setBucket(null)} onSave={(item) => { onChange({ buckets: bucket?.item ? definition.buckets.map((b) => (b.id === item.id ? item : b)) : [...definition.buckets, item] }); setBucket(null); }} />
      <MeasureFilterDialog open={measureFilter !== null} measure={measureFilter !== null ? measures[measureFilter] ?? null : null} definition={definition} onCancel={() => setMeasureFilter(null)} onSave={(filters) => { if (measureFilter !== null) setMeasure(measureFilter, { filters: filters.length ? filters : undefined }); setMeasureFilter(null); }} />
    </div>
  );
}

// ---------- Filters (reuses the list filter builder, once per linked record type) ----------

export function ReportFilters({ definition, onChange }: PanelProps) {
  const { object: getObject, can } = useMeta();
  const root = getObject(definition.object);
  const groups = useMemo(() => {
    // Filters are stored with their full field name; each linked record type gets its own filter builder.
    const map = new Map<string, Filter[]>([['', []]]);
    for (const filter of definition.filters) {
      if (filter.field.startsWith('calc:') || filter.field.startsWith('bucket:')) continue;
      const info = pathInfo(getObject, definition, filter.field);
      const parts = filter.field.split('.');
      const isPerson = info && !info.field && parts.length > 1;
      if (isPerson) continue;
      const prefix = parts.slice(0, -1).join('.');
      if (!map.has(prefix)) map.set(prefix, []);
      map.get(prefix)!.push({ ...(filter as Filter), field: parts[parts.length - 1]! });
    }
    return map;
  }, [definition, getObject]);
  const other = definition.filters.filter((filter) => filter.field.startsWith('calc:') || filter.field.startsWith('bucket:') || (filter.field.includes('.') && !pathInfo(getObject, definition, filter.field)?.field));
  const links = useMemo(() => {
    const out: Array<{ value: string; label: string; object: string }> = [];
    const walk = (objectKey: string, prefix: string, trail: string, depth: number) => {
      for (const field of getObject(objectKey)?.fields ?? []) {
        if (field.type !== 'lookup' || !field.ref || !getObject(field.ref) || !can(`${field.ref}.view`)) continue;
        const path = `${prefix}${field.key}`;
        const label = trail ? `${trail} › ${field.label}` : field.label;
        out.push({ value: path, label, object: field.ref });
        if (depth < 1) walk(field.ref, `${path}.`, label, depth + 1);
      }
    };
    walk(definition.object, '', '', 0);
    return out;
  }, [definition.object, getObject, can]);
  const [opened, setOpened] = useState<string[]>([]);
  if (!root) return null;

  const setGroup = (prefix: string, filters: Filter[], match: 'and' | 'or') => {
    const rebuilt: ReportDefinition['filters'] = [];
    for (const key of new Set([...groups.keys(), ...opened, prefix])) rebuilt.push(...(key === prefix ? filters : groups.get(key) ?? []).map((f) => ({ ...f, field: key ? `${key}.${f.field}` : f.field })));
    onChange({ filters: [...rebuilt, ...other], match });
  };
  const prefixes = [...new Set([...groups.keys(), ...opened])];
  const count = definition.filters.length;
  return (
    <div className="ss-rb-filters">
      {prefixes.map((prefix) => {
        const link = links.find((l) => l.value === prefix);
        const objectKey = prefix ? link?.object : definition.object;
        if (!objectKey) return null;
        return (
          <div key={prefix || 'root'} className="ss-rb-filter-group">
            {prefix && <Typography.Text strong>Filters on {link?.label}</Typography.Text>}
            <div className="ss-filters-inline"><FilterBuilder object={objectKey} filters={groups.get(prefix) ?? []} match={definition.match ?? 'and'} onChange={(filters, match) => setGroup(prefix, filters, match)} /></div>
          </div>
        );
      })}
      {other.map((filter) => <Tag key={`${filter.field}:${filter.op}`} closable onClose={() => onChange({ filters: definition.filters.filter((f) => f !== filter) })}>{pathInfo(getObject, definition, filter.field)?.label ?? filter.field} {filter.op.replace('_', ' ')} {Array.isArray(filter.value) ? filter.value.join(', ') : String(filter.value ?? '')}</Tag>)}
      <Space wrap className="ss-rb-adder">
        {links.length > 0 && <Select className="ss-rb-link-select" size="small" showSearch={{ optionFilterProp: 'label' }} value={null} placeholder="Filter on a linked record…" options={links.filter((l) => !prefixes.includes(l.value))} onChange={(value: string | null) => value && setOpened((current) => [...current, value])} aria-label="Filter on a linked record" />}
        {count > 1 && (
          <Tooltip title="Number the filters in the order shown (this record type first, then each linked record) and combine them, for example 1 AND (2 OR 3). Leave empty to use “all filters” or “any filter”.">
            <Input size="small" className="ss-rb-logic" allowClear placeholder={`Filter logic, for example 1 AND (2 OR ${Math.min(count, 3)})`} value={definition.logic ?? ''} onChange={(e) => onChange({ logic: e.target.value || undefined })} aria-label="Filter logic" maxLength={200} />
          </Tooltip>
        )}
      </Space>
    </div>
  );
}
