// The columns of a file beside the fields they fill: the field, how dates are written, and what each word stands for.
// Precedents: Airtable CSV import and Flatfile (column beside its sample, words matched under the column they belong to).
import { Button, Grid, Input, Select, Tooltip, Typography } from 'antd';
import { formatNumber } from '../../lib/format';
import { useState, type ReactNode } from 'react';
import { DataTable } from '../../platform/DataTable';
import type { ColumnMap, Word } from './data';
import type { NewFor } from './NewField';
import { Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';

export interface MatchColumn { column: string; samples: string[]; filled: number; distinct: number; map: ColumnMap | null; words: Word[]; ask_date_order: boolean; /** What else uses this column, such as the ID. */ used?: string }
export interface MatchField { value: string; label: string; type: string; required: boolean }
const ORDERS = [{ value: 'mdy', label: 'MM/DD/YYYY' }, { value: 'dmy', label: 'DD/MM/YYYY' }, { value: 'ymd', label: 'YYYY-MM-DD' }]; const EMPTY = '\u0000';
const openWords = (c: MatchColumn) => c.words.filter((w) => w.target === undefined).length;

export function ColumnTable({ columns, fields, options, rows, busy, readOnly, reasons, onChange, onNew }: { columns: MatchColumn[]; fields: MatchField[]; options: Record<string, Array<{ value: string; label: string }>>; rows: number; busy?: boolean; readOnly?: boolean; /** Ask why a column is left out. */ reasons?: boolean; onChange: (column: string, patch: Partial<ColumnMap>) => void; /** Adds a field for a column that has none. Only for people who may add fields. */ onNew?: (from: NewFor) => void }) {
  const [open, setOpen] = useState<string[]>([]); const wide = Boolean(Grid.useBreakpoint().md); const taken = new Set(columns.map((c) => c.map?.field).filter(Boolean)); const isShown = (c: MatchColumn) => c.words.length > 0 && (open.includes(c.column) || (openWords(c) > 0 && !open.includes(`-${c.column}`)));
  const words = (c: MatchColumn) => {
    const map = c.map!; const field = map.field!; const suggested = c.words.filter((w) => w.target === undefined && w.suggested);
    return (
      <div className="im-words">
        {suggested.length > 1 && !readOnly && <Button size="small" className="ss-gap-bottom" onClick={() => onChange(c.column, { values: { ...map.values, ...Object.fromEntries(suggested.map((w) => [w.word, w.suggested!])) } })}>Accept {suggested.length} suggestions</Button>}
        {c.words.map((w) => (
          <div key={w.word} className="im-word"><span className="im-word-from">{w.word} <Typography.Text type="secondary">{formatNumber(w.count)} {w.count === 1 ? 'row' : 'rows'}</Typography.Text></span><Icon name="next" />
            {readOnly ? said(options[field]?.find((o) => o.value === w.target)?.label, w.target === undefined ? 'Not matched' : 'Leave empty') : <Select size="small" showSearch={{ optionFilterProp: 'label' }} status={w.target === undefined ? 'warning' : undefined} aria-label={`Value for ${w.word}`} placeholder="Select" value={w.target === undefined ? undefined : w.target ?? EMPTY} onChange={(v) => onChange(c.column, { values: { ...map.values, [w.word]: v === EMPTY ? null : v } })} options={[{ value: EMPTY, label: 'Leave empty' }, ...(options[field] ?? [])]} />}
            {w.target === undefined && w.suggested && !readOnly && <Button size="small" type="link" onClick={() => onChange(c.column, { values: { ...map.values, [w.word]: w.suggested! } })}>{options[field]?.find((o) => o.value === w.suggested)?.label}</Button>}
          </div>))}
      </div>
    );
  };
  const said = (text: string | null | undefined, none = 'Not imported') => (text ? <span>{text}</span> : <Typography.Text type="secondary">{none}</Typography.Text>);
  const fieldOf = (c: MatchColumn) => (readOnly ? said(fields.find((f) => f.value === c.map?.field)?.label ?? c.used) : <Select className="ss-full" allowClear showSearch={{ optionFilterProp: 'label' }} aria-label={`Field for ${c.column}`} placeholder={c.used ?? 'Not imported'} value={c.map?.field ?? undefined} onChange={(v) => onChange(c.column, { field: v ?? null })} {...(onNew ? { popupRender: (menu: ReactNode) => <>{menu}<div className="im-add"><Button type="text" block icon={<Icon name="plus" />} onMouseDown={(e) => e.preventDefault()} onClick={() => { (document.activeElement as HTMLElement | null)?.blur(); onNew({ column: c.column, samples: c.samples }); }}>New field</Button></div></> } : {})} options={fields.map((f) => ({ value: f.value, label: f.required ? `${f.label} *` : f.label, disabled: taken.has(f.value) && c.map?.field !== f.value }))} />);
  const formatOf = (c: MatchColumn) => {
    const type = fields.find((f) => f.value === c.map?.field)?.type; const left = openWords(c); const shown = isShown(c);
    if (readOnly && !c.words.length) return ['date', 'datetime'].includes(type ?? '') ? said(ORDERS.find((o) => o.value === c.map?.date_order)?.label, 'As is') : c.map?.skip_reason ? said(c.map.skip_reason) : null;
    if (type === 'date' || type === 'datetime') return <Select aria-label={`Date format of ${c.column}`} className="im-format" status={c.ask_date_order ? 'warning' : undefined} placeholder="Date format" value={c.map?.date_order ?? undefined} onChange={(v) => onChange(c.column, { date_order: v })} options={ORDERS} />;
    if (reasons && !c.map?.field && !c.used) return <Input key={c.map?.skip_reason ?? ''} aria-label={`Reason to leave out ${c.column}`} placeholder="Reason to leave out" status={c.map?.skip_reason ? undefined : 'warning'} maxLength={300} defaultValue={c.map?.skip_reason ?? ''} onBlur={(e) => { if (e.target.value.trim() !== (c.map?.skip_reason ?? '')) onChange(c.column, { skip_reason: e.target.value.trim() }); }} onPressEnter={(e) => e.currentTarget.blur()} />;
    if (!c.words.length) return null;
    return <Button type="link" className="im-values" icon={shown ? <Icon name="down" /> : <Icon name="right" />} onClick={() => setOpen((o) => [...o.filter((x) => x !== c.column && x !== `-${c.column}`), shown ? `-${c.column}` : c.column])}>{left ? <Tag tone="warn">{left} to match</Tag> : `${c.words.length} matched`}</Button>;
  };
  return (
    <DataTable<MatchColumn> rowKey="column" size="middle" pagination={false} loading={busy} opens={null} showHeader={wide} dataSource={columns} expandable={{ showExpandColumn: false, expandedRowKeys: columns.filter(isShown).map((c) => c.column), expandedRowRender: words }} columns={[
      { title: 'Column', render: (_, c) => <><strong>{c.column}</strong><div className="im-sample">{c.samples.join(', ') || 'Empty'}</div>{!wide && <div className="im-stack">{fieldOf(c)}{formatOf(c)}</div>}</> },
      ...(wide ? [{ title: '', width: 32, render: () => <Icon name="next" className="im-arrow" /> }, { title: 'Field', width: 300, render: (_: unknown, c: MatchColumn) => fieldOf(c) }, { title: 'Format and values', width: 300, render: (_: unknown, c: MatchColumn) => formatOf(c) }] : []),
      { title: 'Filled', align: 'right', width: 90, responsive: ['md'], render: (_, c) => <Tooltip title={`${c.distinct} different`}>{rows ? `${Math.round((100 * c.filled) / rows)}%` : ''}</Tooltip> },
    ]} />
  );
}
