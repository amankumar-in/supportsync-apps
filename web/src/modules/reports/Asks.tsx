// What a report asks its reader: the filters its author offers, each with the answer it starts with. Precedent: prompts in Tableau and Power BI, filters on a Looker report.
import { Button, Select } from 'antd';
import { useState } from 'react';
import type { FieldDef, Filter } from '../../lib/types';
import { ValueInput } from '../../platform/FilterBuilder';
import type { DashboardFilters, FilterDimension, PromptSpec, ReportDefinition, ReportFilter } from './api';
import { startOp, useReportObjects, type ReportObjects } from './build/objects';
import { pathInfo } from './fields';

/** The value of one filter, typed or chosen the way its field asks for. */
export function AskValue({ objects, definition, ask, onChange, label }: { objects: ReportObjects; definition: Pick<ReportDefinition, 'object' | 'calcs' | 'buckets' | 'related'>; ask: ReportFilter; onChange: (value: unknown) => void; label: string }) {
  const info = pathInfo(objects.getObject, definition, ask.field); if (!info) return null;
  const field = info.field ?? ({ key: 'x', label, type: info.kind === 'number' ? 'number' : info.kind === 'date' ? 'date' : 'text' } as FieldDef); const list = field.picklist ? objects.lists[field.picklist] : undefined;
  if (list) return <Select mode="multiple" allowClear maxTagCount="responsive" className="ss-full" placeholder="All" aria-label={label} value={(ask.value as string[] | undefined) ?? []} options={list} showSearch={{ optionFilterProp: 'label' }} onChange={onChange} />;
  return <ValueInput field={field} filter={ask as Filter} onChange={onChange} />;
}
export const askOf = (objects: ReportObjects, definition: ReportDefinition, p: PromptSpec, given?: ReportFilter[]): ReportFilter => given?.find((a) => a.field === p.field) ?? { field: p.field, op: p.op ?? startOp(objects, definition, p.field), value: p.value };

const FIRST = 4;
const filled = (a: ReportFilter) => ['is_empty', 'is_not_empty'].includes(a.op) || (Array.isArray(a.value) ? a.value.some((v) => v !== null && v !== undefined && v !== '') : a.value !== undefined && a.value !== null && a.value !== '');

/** The first filters stand on the page. The rest open with a button; one that is in use always stays, so that nobody reads a narrowed report without seeing why. */
const IN_BAR = ['program', 'payer', 'careManager'] as const;
/** What the bar above already filters by is not asked twice, unless the report starts with an answer of its own. */
export function AskBar({ definition, value, onChange, bar }: { bar?: Partial<Record<FilterDimension, string | null>>; definition: ReportDefinition; value: DashboardFilters; onChange: (next: DashboardFilters) => void }) {
  const objects = useReportObjects(); const [all, setAll] = useState(false); const prompts = definition.prompts ?? []; if (!prompts.length || !objects.ready) return null;
  const set = (ask: ReportFilter) => onChange({ ...value, asks: [...(value.asks ?? []).filter((a) => a.field !== ask.field), ask] });
  const above = new Set(IN_BAR.map((d) => bar?.[d]).filter(Boolean));
  const asks = prompts.filter((p) => !above.has(p.field) || filled(askOf(objects, definition, p, value.asks))).flatMap((p) => { const info = pathInfo(objects.getObject, definition, p.field); return info ? [{ field: p.field, label: p.label || info.shortLabel, ask: askOf(objects, definition, p, value.asks) }] : []; });
  const shown = asks.filter((a, i) => all || i < FIRST || filled(a.ask)); const rest = asks.length - asks.filter((a, i) => i < FIRST || filled(a.ask)).length;
  if (!asks.length) return null;
  return (
    <div className="rp-asks ss-no-print" role="group" aria-label="Filters of this report">
      {shown.map(({ field, label, ask }) => <div className="rp-ask" key={field}><span>{label}</span><AskValue objects={objects} definition={definition} ask={ask} label={label} onChange={(v) => set({ ...ask, value: v })} /></div>)}
      {rest > 0 && <Button type="text" className="rp-ask-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Fewer filters' : 'More filters'}</Button>}
    </div>
  );
}
