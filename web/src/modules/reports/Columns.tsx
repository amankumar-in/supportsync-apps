// The reader's own view of the records in a report: which columns, in which order, how many stay in view, how wide, and whether long text wraps. It is theirs and changes the report for nobody else.
// Precedent: the column menu of Google Sheets and Looker's table options.
import { Button, Checkbox, InputNumber } from 'antd';
import { usePreference } from '../../lib/preference';
import { Drop } from '../../ui/Drop';
import { Icon } from '../../ui/Icon';
import type { DetailColumn } from './api';

export interface ColumnView { order?: string[]; hidden?: string[]; freeze?: number; wrap?: boolean; widths?: Record<string, number> }
/** Kept for the reports looked at last, so that a person's settings do not grow without end. */
const KEPT = 40;
export function useColumnView(id: string | undefined): [ColumnView, (patch: ColumnView | null) => void] {
  const [all = {}, setAll] = usePreference<Record<string, ColumnView>>('report_columns'); const mine = (id && all[id]) || {};
  return [mine, (patch) => { if (!id) return; const { [id]: _was, ...rest } = all; setAll(patch === null ? rest : Object.fromEntries([...Object.entries(rest).slice(1 - KEPT), [id, { ...mine, ...patch }]])); }];
}
/** The columns of a result as this reader keeps them. A column that the report gained since stands at the end. */
export function arranged(columns: DetailColumn[], view: ColumnView): DetailColumn[] {
  const at = (c: DetailColumn) => { const i = view.order?.indexOf(c.field) ?? -1; return i < 0 ? 1000 + columns.indexOf(c) : i; };
  const shown = [...columns].sort((a, b) => at(a) - at(b)).filter((c) => !view.hidden?.includes(c.field)); return shown.length ? shown : columns;
}
export const isOwn = (view: ColumnView) => Boolean(view.order || view.hidden?.length || view.freeze || view.wrap || Object.keys(view.widths ?? {}).length);

export function ColumnsMenu({ columns, view, onChange }: { columns: DetailColumn[]; view: ColumnView; onChange: (patch: ColumnView | null) => void }) {
  const all = arranged(columns, { ...view, hidden: [] }); const hidden = view.hidden ?? []; const shown = all.length - hidden.filter((h) => all.some((c) => c.field === h)).length;
  const move = (i: number, by: number) => { const next = all.map((c) => c.field); const [field] = next.splice(i, 1); next.splice(i + by, 0, field!); onChange({ order: next }); };
  return (
    <Drop end title="Columns" content={
      <div className="ss-column-chooser">
        <div className="ss-column-list">
          {all.map((c, i) => (
            <div className="ss-column-item" key={c.field}>
              <Checkbox checked={!hidden.includes(c.field)} disabled={shown === 1 && !hidden.includes(c.field)} onChange={(e) => onChange({ hidden: e.target.checked ? hidden.filter((h) => h !== c.field) : [...hidden, c.field] })}>{c.label}</Checkbox>
              <span className="ss-column-move">
                <Button size="small" type="text" disabled={i === 0} aria-label={`Move ${c.label} left`} onClick={() => move(i, -1)}>↑</Button>
                <Button size="small" type="text" disabled={i === all.length - 1} aria-label={`Move ${c.label} right`} onClick={() => move(i, 1)}>↓</Button>
              </span>
            </div>
          ))}
        </div>
        <label className="rp-freeze">Keep in view when scrolling<InputNumber size="small" min={0} max={Math.min(4, all.length - 1)} precision={0} value={view.freeze ?? 0} onChange={(n) => onChange({ freeze: n ?? 0 })} /></label>
        <Checkbox checked={Boolean(view.wrap)} onChange={(e) => onChange({ wrap: e.target.checked })}>Wrap long text</Checkbox>
        <div><Button type="text" disabled={!isOwn(view)} onClick={() => onChange(null)}>Reset columns</Button></div>
      </div>}>
      <Button icon={<Icon name="columns" />}>Columns</Button>
    </Drop>
  );
}
