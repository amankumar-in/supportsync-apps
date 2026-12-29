// The settings of a report: what it lists and counts, which records it keeps, how it is drawn and in what order it stands.
import { count } from '../../../lib/format';
import { Button, Checkbox, Dropdown, Input, InputNumber, Select, Tabs } from 'antd';
import { useState } from 'react';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { AskValue, askOf } from '../Asks';
import { Blocks } from './Blocks';
import { CHART_TYPES, type FilterDimension, type PromptSpec, type BucketSpec, type CalcSpec, type GroupSpec, type Highlight, type MeasureFn, type MeasureSpec, type RelatedSpec, type ReportDefinition } from '../api';
import { pathInfo } from '../fields';
import { slugId } from '../format';
import { CalcDialog, FormulaHelp, FORMATS, RangesDialog, RelatedDialog } from './forms';
import { startOp, type ReportObjects } from './objects';
import { AddField, Entries, FieldSelect, FilterRows, MatchRule, replaced, useFields } from './parts';

const FNS: Array<{ value: MeasureFn; label: string }> = [
  { value: 'count', label: 'Number of records' }, { value: 'count_distinct', label: 'Number of different values' }, { value: 'sum', label: 'Total' }, { value: 'avg', label: 'Average' },
  { value: 'median', label: 'Median' }, { value: 'p90', label: '90th percentile' }, { value: 'min', label: 'Lowest or first' }, { value: 'max', label: 'Highest or latest' }, { value: 'formula', label: 'Formula' },
];
const GRAINS = [{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'quarter', label: 'Quarter' }, { value: 'year', label: 'Year' }] as const;
const RULES = [{ value: 'gt', label: 'More than' }, { value: 'gte', label: 'At least' }, { value: 'lt', label: 'Less than' }, { value: 'lte', label: 'At most' }, { value: 'eq', label: 'Exactly' }, { value: 'between', label: 'Between' }] as const;
const COLORS = [{ value: 'green', label: 'Green' }, { value: 'gold', label: 'Amber' }, { value: 'red', label: 'Red' }, { value: 'blue', label: 'Blue' }] as const;
const GONE = 'This field was removed or you don’t have access to it.';

const Part = ({ title, extra, children }: { title: string; extra?: React.ReactNode; children: React.ReactNode }) => <section className="rb-part"><header><h3>{title}</h3>{extra}</header>{children}</section>;

export interface SettingsProps { definition: ReportDefinition; objects: ReportObjects; onChange: (patch: Partial<ReportDefinition>) => void; onObject: (object: string) => void; lockObject?: boolean; tab: string; onTab: (tab: string) => void }

export function ReportSettings({ definition: d, objects, onChange, onObject, lockObject, tab, onTab }: SettingsProps) {
  const fields = useFields(objects, d); const [calc, setCalc] = useState<{ item: CalcSpec | null } | null>(null); const [ranges, setRanges] = useState<{ item: BucketSpec | null } | null>(null); const [related, setRelated] = useState<{ item: RelatedSpec | null } | null>(null);
  const root = objects.getObject(d.object); const about = (field?: string) => (field ? pathInfo(objects.getObject, d, field) : null); const group = (field: string): GroupSpec => ({ field, ...(about(field)?.kind === 'date' ? { grain: 'month' as const } : {}) });
  const nameOf = (m: MeasureSpec) => m.label?.trim() || (m.fn === 'count' ? `Number of ${root?.plural.toLowerCase() ?? 'records'}` : `${FNS.find((f) => f.value === m.fn)?.label ?? ''}${m.field ? ` of ${about(m.field)?.shortLabel ?? 'a missing field'}` : ''}`);
  const setMeasure = (i: number, patch: Partial<MeasureSpec>) => onChange({ measures: replaced(d.measures, i, { ...patch, metric: undefined }) }); // a changed figure is no longer the defined metric
  const chart = CHART_TYPES.find((c) => c.value === d.chart.type); const setChart = (patch: Partial<ReportDefinition['chart']>) => onChange({ chart: { ...d.chart, ...patch } }); const figures = d.measures.map((m) => ({ value: m.id, label: nameOf(m) }));
  const targets = [...figures, ...d.columns.filter((c) => about(c.field)?.kind === 'number').map((c) => ({ value: c.field, label: `${c.label ?? about(c.field)?.label} (record)` }))];

  const groups = (key: 'rows' | 'cols', most: number, word: string) => (
    <>
      <Entries<GroupSpec> items={d[key]} word={word} onChange={(next) => onChange({ [key]: next })} entry={(g, i) => {
        const info = about(g.field); return { key: `${g.field}:${i}`, label: info?.label ?? word, name: g.label ?? info?.label ?? g.field, note: g.grain ? `By ${g.grain}` : undefined, wrong: info ? undefined : GONE, settings: (
          <><div className="rb-line"><label>Field</label><FieldSelect fields={fields} value={g.field} label="Field" onChange={(field) => onChange({ [key]: d[key].map((x, n) => (n === i ? group(field) : x)) })} /></div>
            {info?.kind === 'date' && <div className="rb-line"><label>By</label><Select value={g.grain ?? 'month'} aria-label="By" options={[...GRAINS]} onChange={(grain) => onChange({ [key]: replaced(d[key], i, { grain }) })} /></div>}</>
        ) };
      }} />
      {d[key].length < most && <AddField fields={fields} leaveOut={[...d.rows, ...d.cols].map((g) => g.field)} onAdd={(field) => onChange({ [key]: [...d[key], group(field)] })}>{`Add ${word}`}</AddField>}
    </>
  );

  const content = (
    <>
      <Part title="Records"><Select className="ss-full" aria-label="Records" value={d.object} disabled={lockObject} showSearch={{ optionFilterProp: 'label' }} options={objects.objects.map((o) => ({ value: o.key, label: o.plural }))} onChange={onObject} /></Part>
      <Part title="Rows">{groups('rows', 3, 'row group')}</Part>
      {(d.rows.length > 0 || d.cols.length > 0) && <Part title="Columns">{groups('cols', 2, 'column group')}</Part>}
      <Part title="Figures" extra={d.measures.some((m) => m.fn === 'formula') ? <FormulaHelp where="summary" /> : undefined}>
        <Entries<MeasureSpec> items={d.measures} word="figure" onChange={(measures) => onChange({ measures })} entry={(m, i) => ({
          key: m.id, label: nameOf(m), name: nameOf(m), wrong: m.fn === 'formula' ? (m.formula?.trim() ? undefined : 'Formula is required.') : m.fn !== 'count' && !m.field ? 'Field is required.' : m.field && !about(m.field) ? GONE : undefined,
          note: [m.metric ? 'Defined metric' : null, m.label && m.fn !== 'count' ? FNS.find((f) => f.value === m.fn)?.label : null, m.filters?.length ? `${m.filters.length === 1 ? '1 filter' : `${m.filters.length} filters`}` : null].filter(Boolean).join(', '),
          settings: (
            <>
              <div className="rb-line"><label>Counts</label><Select value={m.fn} aria-label="Counts" options={FNS} showSearch={searchBox(FNS.length)} onChange={(fn) => setMeasure(i, { fn, field: fn === 'count' || fn === 'formula' ? undefined : m.field, formula: fn === 'formula' ? m.formula ?? '' : undefined })} /></div>
              {m.fn === 'formula' ? <div className="rb-line"><label>Formula</label><Input.TextArea rows={2} className="rb-formula" spellCheck={false} aria-label="Formula" value={m.formula} placeholder={`${d.measures[0]?.id ?? 'a'} / ${d.measures[1]?.id ?? 'b'} * 100`} onChange={(e) => setMeasure(i, { formula: e.target.value })} /></div>
                : m.fn !== 'count' && <div className="rb-line"><label>Field</label><FieldSelect fields={fields} kinds={['sum', 'avg', 'median', 'p90'].includes(m.fn) ? ['number'] : undefined} value={m.field} label="Field" onChange={(field) => setMeasure(i, { field })} /></div>}
              <div className="rb-line"><label>Name</label><Input value={m.label} maxLength={80} aria-label="Name" placeholder={nameOf({ ...m, label: undefined })} onChange={(e) => setMeasure(i, { label: e.target.value })} /></div>
              <div className="rb-line"><label>Shown as</label><div className="rb-pair"><Select value={m.format} allowClear placeholder="Automatic" aria-label="Shown as" options={FORMATS} onChange={(format) => setMeasure(i, { format: format ?? undefined })} /><InputNumber min={0} max={4} value={m.decimals} placeholder="Decimals" aria-label="Decimals" onChange={(decimals) => setMeasure(i, { decimals: decimals ?? undefined })} /></div></div>
              <div className="rb-line"><label>As a share</label><Select value={m.show ?? 'value'} aria-label="As a share" onChange={(show) => setMeasure(i, { show })} options={[{ value: 'value', label: 'No' }, { value: 'pct_total', label: '% of the grand total' }, { value: 'pct_row', label: '% of the row' }, { value: 'pct_col', label: '% of the column' }]} /></div>
              {m.fn !== 'formula' && <div className="rb-line is-tall"><label>Filter this figure</label><FilterRows objects={objects} definition={d} filters={m.filters ?? []} onChange={(filters) => setMeasure(i, { filters: filters.length ? filters : undefined })} /></div>}
              {d.measures.length > 1 && <p className="rp-note">In a formula: <code>{m.id}</code></p>}
            </>
          ),
        })} />
        {d.measures.length < 12 && <Dropdown trigger={['click']} menu={{ items: [{ key: 'count', label: 'Number of records' }, { key: 'field', label: 'Figure from a field' }, { key: 'formula', label: 'Formula from other figures' }], onClick: ({ key }) => { const ids = d.measures.map((m) => m.id); onChange({ measures: [...d.measures, key === 'count' ? { id: slugId('count', ids), fn: 'count' } : key === 'field' ? { id: slugId('total', ids), fn: 'sum' } : { id: slugId('formula', ids), fn: 'formula', formula: '', format: 'percent', decimals: 1 }] }); } }}><Button icon={<Icon name="plus" />}>Add figure</Button></Dropdown>}
      </Part>
      {(d.rows.length === 1 || Boolean(d.blocks?.length)) && <Part title="Other records beside them"><Blocks definition={d} objects={objects} onChange={onChange} /></Part>}
      <Part title="List of records" extra={<Checkbox checked={d.showDetails !== false} onChange={(e) => onChange({ showDetails: e.target.checked })}>Show</Checkbox>}>
        {d.showDetails !== false && <>
          <Entries items={d.columns} word="column" onChange={(columns) => onChange({ columns })} entry={(c, i) => { const info = about(c.field); return { key: c.field, label: info?.label ?? c.field, name: c.label || info?.label || c.field, wrong: info ? undefined : GONE, settings: <div className="rb-line"><label>Heading</label><Input value={c.label} placeholder={info?.label} maxLength={80} aria-label="Heading" onChange={(e) => onChange({ columns: replaced(d.columns, i, { label: e.target.value || undefined }) })} /></div> }; }} />
          <AddField fields={fields} leaveOut={d.columns.map((c) => c.field)} onAdd={(field) => onChange({ columns: [...(d.columns.length ? d.columns : (root?.listColumns ?? []).filter((x) => x !== field && about(x)).map((x) => ({ field: x }))), { field }] })}>Add column</AddField>
          <div className="rb-line"><label>Sorted by</label><div className="rb-pair"><FieldSelect fields={fields} value={d.detailSort?.[0]?.field} label="Sorted by" onChange={(field) => onChange({ detailSort: [{ field, dir: d.detailSort?.[0]?.dir ?? 'asc' }] })} />{d.detailSort?.[0] && <Select value={d.detailSort[0].dir} aria-label="Direction" options={[{ value: 'asc', label: 'Ascending' }, { value: 'desc', label: 'Descending' }]} onChange={(dir) => onChange({ detailSort: [{ field: d.detailSort![0]!.field, dir }] })} />}</div></div>
        </>}
      </Part>
      <Part title="Custom fields">
        <Entries<CalcSpec> fixed items={d.calcs} word="calculated column" onChange={(calcs) => onChange({ calcs })} entry={(c) => ({ key: c.id, label: c.label, name: c.label, note: 'Calculated column', onOpen: () => setCalc({ item: c }) })} />
        <Entries<BucketSpec> fixed items={d.buckets} word="ranges" onChange={(buckets) => onChange({ buckets })} entry={(b) => ({ key: b.id, label: b.label, name: b.label, note: `${count(b.ranges.length, 'range')}`, onOpen: () => setRanges({ item: b }) })} />
        <Entries<RelatedSpec> fixed items={d.related ?? []} word="related records" onChange={(list) => onChange({ related: list })} entry={(r) => ({ key: r.id, label: r.label, name: r.label, note: objects.getObject(r.object)?.plural, wrong: objects.getObject(r.object) ? undefined : 'You don’t have access to these records.', onOpen: () => setRelated({ item: r }) })} />
        <Dropdown trigger={['click']} menu={{ items: [{ key: 'related', label: 'Related records', onClick: () => setRelated({ item: null }) }, { key: 'calc', label: 'Calculated column', onClick: () => setCalc({ item: null }) }, { key: 'ranges', label: 'Ranges', onClick: () => setRanges({ item: null }) }] }}><Button icon={<Icon name="plus" />}>Add custom field</Button></Dropdown>
      </Part>
    </>
  );
  const dash = (key: FilterDimension, word: string, kinds: Array<'date' | 'person' | 'record'>, ref?: string) => (
    <div className="rb-line"><label>{word}</label><Select value={d.dashboardFields?.[key] ?? 'auto'} aria-label={word} showSearch={{ optionFilterProp: 'label' }} popupMatchSelectWidth={320} onChange={(v) => { const { [key]: _gone, ...rest } = d.dashboardFields ?? {}; onChange({ dashboardFields: v === 'auto' ? rest : { ...rest, [key]: v } }); }}
      options={[{ value: 'auto', label: 'Automatic' }, { value: 'none', label: 'No filter' }, ...fields.filter((f) => (kinds as string[]).includes(f.kind) && (!ref || about(f.value)?.field?.ref === ref)).map((f) => ({ value: f.value, label: f.label }))]} /></div>
  );
  const items = [
    { key: 'content', label: 'Content', children: content },
    { key: 'filters', label: `Filters (${d.filters.length})`, children: <>
      <Part title="Only records where"><MatchRule match={d.match ?? 'and'} logic={d.logic} count={d.filters.length} onChange={onChange} /><FilterRows objects={objects} definition={d} filters={d.filters} numbered={Boolean(d.logic)} onChange={(filters) => onChange({ filters })} /></Part>
      <Part title="Viewer filters">{dash('date', 'Period', ['date'])}{dash('program', 'Program', ['record'], 'program')}{dash('payer', 'Payer', ['record'], 'payer')}{dash('careManager', 'Care manager', ['person'])}{dash('site', 'Site', ['record'], 'site')}
        <div className="rb-line"><label>Whose records</label><Select value={d.scope ?? 'all'} aria-label="Whose records" options={[{ value: 'all', label: 'All records' }, { value: 'team', label: 'The reader’s team' }, { value: 'mine', label: 'The reader’s own' }]} onChange={(scope) => onChange({ scope: scope === 'all' ? undefined : scope })} /></div>
      </Part>
      <Part title="More questions for the reader">
        <Entries<PromptSpec> items={d.prompts ?? []} word="question" onChange={(prompts) => onChange({ prompts: prompts.length ? prompts : undefined })} entry={(p, i) => { const info = about(p.field); const set = (patch: Partial<PromptSpec>) => onChange({ prompts: replaced(d.prompts ?? [], i, patch) }); return { key: p.field, label: info?.label ?? p.field, name: p.label || info?.label || p.field, wrong: info ? undefined : GONE, settings: <>
          <div className="rb-line"><label>Name</label><Input value={p.label} maxLength={80} aria-label="Name" placeholder={info?.shortLabel} onChange={(e) => set({ label: e.target.value || undefined })} /></div>
          {info && <div className="rb-line"><label>Starts with</label><AskValue objects={objects} definition={d} label="Starts with" ask={askOf(objects, d, p)} onChange={(value) => set({ value })} /></div>}</> }; }} />
        {(d.prompts?.length ?? 0) < 20 && <AddField fields={fields.filter((f) => !f.value.startsWith('rel:'))} leaveOut={(d.prompts ?? []).map((p) => p.field)} onAdd={(field) => onChange({ prompts: [...(d.prompts ?? []), { field, op: startOp(objects, d, field) }] })}>Add question</AddField>}
      </Part>
    </> },
    { key: 'chart', label: 'Chart', children: <Part title="Chart">
      <div className="rb-line"><label>Type</label><Select value={d.chart.type} aria-label="Type" showSearch={searchBox(CHART_TYPES.length)} options={CHART_TYPES.map((c) => ({ value: c.value, label: c.label }))} onChange={(type) => setChart({ type })} /></div>
      {chart && <p className="rp-note">{chart.needs}</p>}
      {d.measures.length > 1 && <div className="rb-line"><label>Figure</label><Select allowClear value={d.chart.measure} aria-label="Figure" placeholder={figures[0]?.label} options={figures} onChange={(measure) => setChart({ measure })} /></div>}
      {(d.chart.type === 'scatter' || d.chart.type === 'combo') && <div className="rb-line"><label>{d.chart.type === 'combo' ? 'Line' : 'Second figure'}</label><Select allowClear value={d.chart.measure2} aria-label={d.chart.type === 'combo' ? 'Line' : 'Second figure'} placeholder={figures[1]?.label} options={figures} onChange={(measure2) => setChart({ measure2 })} /></div>}
      {(d.chart.type === 'gauge' || d.chart.type === 'metric') && <div className="rb-line"><label>Target</label><div className="rb-pair"><Select value={d.chart.goal ?? 'at_least'} aria-label="Target" options={[{ value: 'at_least', label: 'At least' }, { value: 'at_most', label: 'At most' }]} onChange={(goal) => setChart({ goal })} /><InputNumber value={d.chart.target} aria-label="Target value" onChange={(target) => setChart({ target: target ?? undefined })} /></div></div>}
      <Checkbox checked={Boolean(d.chart.showLabels)} onChange={(e) => setChart({ showLabels: e.target.checked })}>Values on the chart</Checkbox>
    </Part> },
    { key: 'order', label: 'Order', children: <>
      <Part title="Groups">
        <div className="rb-line"><label>Sorted by</label><div className="rb-pair"><Select value={d.sort?.by ?? 'label'} aria-label="Sorted by" options={[{ value: 'label', label: 'Name' }, ...figures]} onChange={(by) => onChange({ sort: { by, dir: by === 'label' ? 'asc' : 'desc' } })} /><Select value={d.sort?.dir ?? 'asc'} aria-label="Direction" options={[{ value: 'asc', label: 'Ascending' }, { value: 'desc', label: 'Descending' }]} onChange={(dir) => onChange({ sort: { by: d.sort?.by ?? 'label', dir } })} /></div></div>
        <div className="rb-line"><label>Show first</label><InputNumber min={1} max={5000} value={d.limit ?? undefined} placeholder="All" aria-label="Show first" onChange={(limit) => onChange({ limit: limit ?? null })} /></div>
        <Checkbox checked={d.showSubtotals !== false} onChange={(e) => onChange({ showSubtotals: e.target.checked })}>Subtotals</Checkbox><Checkbox checked={d.showTotals !== false} onChange={(e) => onChange({ showTotals: e.target.checked })}>Grand total</Checkbox>
      </Part>
      <Part title="Highlights">
        <Entries<Highlight> fixed items={d.highlights} word="highlight" onChange={(highlights) => onChange({ highlights })} entry={(h, i) => { const set = (patch: Partial<Highlight>) => onChange({ highlights: replaced(d.highlights, i, patch) }); const name = targets.find((t) => t.value === h.target)?.label ?? h.target; return {
          key: String(i), label: name, name, note: <span className={`ss-hl ss-hl-${h.color}`}>{RULES.find((r) => r.value === h.op)?.label} {h.value}{h.op === 'between' ? ` and ${h.value2 ?? ''}` : ''}</span>, settings: <>
            <div className="rb-line"><label>Figure</label><Select value={h.target} aria-label="Figure" options={targets} showSearch={searchBox(targets.length)} onChange={(target) => set({ target })} /></div>
            <div className="rb-line"><label>Is</label><div className="rb-pair"><Select value={h.op} aria-label="Is" options={[...RULES]} onChange={(op) => set({ op })} /><InputNumber value={h.value} aria-label="Value" onChange={(value) => set({ value: value ?? 0 })} />{h.op === 'between' && <InputNumber value={h.value2} aria-label="Second value" onChange={(value2) => set({ value2: value2 ?? undefined })} />}</div></div>
            <div className="rb-line"><label>Color</label><Choose label="Color" value={h.color} options={[...COLORS]} onChange={(color) => set({ color })} /></div></> }; }} />
        <Button icon={<Icon name="plus" />} disabled={!targets.length} onClick={() => onChange({ highlights: [...d.highlights, { target: targets[0]!.value, op: 'gt', value: 0, color: 'gold' }] })}>Add highlight</Button>
      </Part>
    </> },
  ];
  const put = <T extends { id: string }>(list: T[], was: T | null | undefined, item: T) => (was ? list.map((x) => (x.id === was.id ? item : x)) : [...list, item]);
  return (
    <>
      <Tabs className="rb-tabs" activeKey={tab} onChange={onTab} items={items} />
      <CalcDialog open={Boolean(calc)} initial={calc?.item ?? null} definition={d} objects={objects} onClose={() => setCalc(null)} onSave={(item) => { onChange({ calcs: put(d.calcs, calc?.item, item) }); setCalc(null); }} />
      <RangesDialog open={Boolean(ranges)} initial={ranges?.item ?? null} definition={d} objects={objects} onClose={() => setRanges(null)} onSave={(item) => { onChange({ buckets: put(d.buckets, ranges?.item, item) }); setRanges(null); }} />
      <RelatedDialog open={Boolean(related)} initial={related?.item ?? null} definition={d} objects={objects} onClose={() => setRelated(null)} onSave={(item) => { onChange({ related: put(d.related ?? [], related?.item, item) }); setRelated(null); }} />
    </>
  );
}
