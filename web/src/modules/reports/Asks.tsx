// What a report asks its reader: the filters its author offers, each with the answer it starts with. Precedent: prompts in Tableau and Power BI, filters on a Looker report.
import { Select } from 'antd';
import type { FieldDef, Filter } from '../../lib/types';
import { ValueInput } from '../../platform/FilterBuilder';
import type { DashboardFilters, PromptSpec, ReportDefinition, ReportFilter } from './api';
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

export function AskBar({ definition, value, onChange }: { definition: ReportDefinition; value: DashboardFilters; onChange: (next: DashboardFilters) => void }) {
  const objects = useReportObjects(); const prompts = definition.prompts ?? []; if (!prompts.length || !objects.ready) return null;
  const set = (ask: ReportFilter) => onChange({ ...value, asks: [...(value.asks ?? []).filter((a) => a.field !== ask.field), ask] });
  return (
    <div className="rp-asks ss-no-print" role="group" aria-label="Filters of this report">
      {prompts.map((p) => { const info = pathInfo(objects.getObject, definition, p.field); if (!info) return null; const label = p.label || info.shortLabel; const ask = askOf(objects, definition, p, value.asks); return <div className="rp-ask" key={p.field}><span>{label}</span><AskValue objects={objects} definition={definition} ask={ask} label={label} onChange={(v) => set({ ...ask, value: v })} /></div>; })}
    </div>
  );
}
