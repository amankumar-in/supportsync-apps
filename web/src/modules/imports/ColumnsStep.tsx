// Matching the columns of the file to fields: the field, how dates are written, and what each word stands for.
// Precedents: Airtable CSV import and Flatfile (column beside its sample, words matched under the column they belong to).
import { ArrowRightOutlined, DownOutlined, RightOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Grid, Input, Modal, Popconfirm, Radio, Select, Tag, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { useStep, type ColumnMap, type ColumnView, type Mode, type View } from './data';

const ORDERS = [{ value: 'mdy', label: 'MM/DD/YYYY' }, { value: 'dmy', label: 'DD/MM/YYYY' }, { value: 'ymd', label: 'YYYY-MM-DD' }];
const openWords = (c: ColumnView) => c.words.filter((w) => w.target === undefined).length;
export function ColumnsStep({ view }: { view: View }) {
  const { batch: b, type, columns, options, problems } = view; const { step, busy, problem } = useStep(b.id); const [open, setOpen] = useState<string[]>([]); const [naming, setNaming] = useState<string | null>(null);
  const saved = useQuery({ queryKey: ['import-mappings', b.object], queryFn: () => act<{ mappings: Array<{ id: string; name: string }> }>('list_import_mappings', { object: b.object }) });
  const taken = new Set(b.mapping.map((m) => m.field).filter(Boolean)); const set = (input: Record<string, unknown>) => step('set_import_columns', input);
  const change = (column: string, patch: Partial<ColumnMap>) => void set({ mapping: b.mapping.map((m) => (m.column === column ? (patch.field !== undefined && patch.field !== m.field ? { column, field: patch.field } : { ...m, ...patch }) : m)) });
  const fields = [...type.fields.map((f) => ({ value: f.key, label: f.label, required: f.required && f.default === undefined })), ...(b.mode === 'create' ? [] : type.matchFields.filter((m) => !type.fields.some((f) => f.key === m.key)).map((m) => ({ value: m.key, label: m.label, required: false })))];
  const wide = Boolean(Grid.useBreakpoint().md);
  const words = (c: ColumnView) => {
    const map = c.map[0]!; const field = map.field!; const suggested = c.words.filter((w) => w.target === undefined && w.suggested);
    return (
      <div className="im-words">
        {suggested.length > 1 && <Button size="small" className="ss-gap-bottom" onClick={() => change(c.column, { values: { ...map.values, ...Object.fromEntries(suggested.map((w) => [w.word, w.suggested!])) } })}>Accept {suggested.length} suggestions</Button>}
        {c.words.map((w) => (
          <div key={w.word} className="im-word"><span className="im-word-from">{w.word} <Typography.Text type="secondary">{w.count}</Typography.Text></span><ArrowRightOutlined aria-hidden />
            <Select size="small" showSearch={{ optionFilterProp: 'label' }} status={w.target === undefined ? 'warning' : undefined} aria-label={`Value for ${w.word}`} placeholder="Select" value={w.target === undefined ? undefined : w.target ?? '\u0000'} onChange={(v) => change(c.column, { values: { ...map.values, [w.word]: v === '\u0000' ? null : v } })} options={[{ value: '\u0000', label: 'Leave empty' }, ...(options[field] ?? [])]} />
            {w.target === undefined && w.suggested && <Button size="small" type="link" onClick={() => change(c.column, { values: { ...map.values, [w.word]: w.suggested! } })}>{options[field]?.find((o) => o.value === w.suggested)?.label}</Button>}
          </div>))}
      </div>
    );
  };
  const fieldOf = (c: ColumnView) => <Select className="ss-full" allowClear showSearch={{ optionFilterProp: 'label' }} aria-label={`Field for ${c.column}`} placeholder="Not imported" value={c.map[0]?.field ?? undefined} onChange={(v) => change(c.column, { field: v ?? null })} options={fields.map((f) => ({ ...f, label: f.required ? `${f.label} *` : f.label, disabled: taken.has(f.value) && c.map[0]?.field !== f.value }))} />;
  const formatOf = (c: ColumnView) => {
    const type_ = type.fields.find((f) => f.key === c.map[0]?.field)?.type; const left = openWords(c); const shown = open.includes(c.column) || (left > 0 && !open.includes(`-${c.column}`));
    if (type_ === 'date' || type_ === 'datetime') return <Select aria-label={`Date format of ${c.column}`} className="im-format" status={c.ask_date_order || (c.mixed_dates && !c.map[0]?.date_order) ? 'warning' : undefined} placeholder="Date format" value={c.map[0]?.date_order ?? undefined} onChange={(v) => change(c.column, { date_order: v })} options={ORDERS} />;
    if (!c.words.length) return null;
    return <Button type="link" className="im-values" icon={shown ? <DownOutlined /> : <RightOutlined />} onClick={() => setOpen((o) => [...o.filter((x) => x !== c.column && x !== `-${c.column}`), shown ? `-${c.column}` : c.column])}>{left ? <Tag color="gold">{left} to match</Tag> : `${c.words.length} matched`}</Button>;
  };
  return (
    <>
      <div className="im-bar">
        {type.canUpdate && <Radio.Group optionType="button" value={b.mode} onChange={(e) => void set({ mode: e.target.value as Mode, ...(e.target.value === 'create' ? {} : { match_field: b.match_field ?? null }) })} options={[{ value: 'create', label: 'Add' }, { value: 'update', label: 'Update' }, { value: 'upsert', label: 'Add and update' }]} />}
        {b.mode !== 'create' && <label className="im-inline">Match by <Select className="im-match" placeholder="Select" value={b.match_field ?? undefined} onChange={(v) => void set({ match_field: v })} options={type.matchFields.map((m) => ({ value: m.key, label: m.label }))} /></label>}
        <span className="ss-toolbar-spacer" />
        {Boolean(saved.data?.mappings.length) && <Select className="im-match" placeholder="Saved mappings" aria-label="Saved mappings" value={null} onChange={(v) => void set({ use_mapping: v })} options={saved.data!.mappings.map((m) => ({ value: m.id, label: m.name }))} />}
        <Button onClick={() => setNaming('')}>Save mapping</Button>
      </div>
      {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
      <DataTable<ColumnView> rowKey="column" size="middle" pagination={false} loading={busy === 'set_import_columns'} opens={null} dataSource={columns}
        expandable={{ showExpandColumn: false, expandedRowKeys: columns.filter((c) => c.words.length && (open.includes(c.column) || (openWords(c) > 0 && !open.includes(`-${c.column}`)))).map((c) => c.column), expandedRowRender: words }}
        columns={[
          { title: 'Column', render: (_, c) => <><strong>{c.column}</strong><div className="im-sample">{c.profile.samples.join(', ') || 'Empty'}</div>{!wide && <div className="im-stack">{fieldOf(c)}{formatOf(c)}</div>}</> },
          { title: '', width: 32, responsive: ['md'], render: () => <ArrowRightOutlined aria-hidden className="im-arrow" /> },
          { title: 'Field', width: 300, responsive: ['md'], render: (_, c) => fieldOf(c) },
          { title: 'Format and values', width: 300, responsive: ['md'], render: (_, c) => formatOf(c) },
          { title: 'Filled', align: 'right', width: 90, responsive: ['md'], render: (_, c) => <Tooltip title={`${c.profile.distinct} different`}>{b.row_count ? `${Math.round((100 * c.profile.filled) / b.row_count)}%` : ''}</Tooltip> },
        ]} />
      <div className="im-options">
        <Checkbox checked={b.options.automations} onChange={(e) => void set({ automations: e.target.checked })}>Run workflows and automation rules</Checkbox>
        {b.object === 'calendar_event' && <Checkbox checked={b.options.notify} onChange={(e) => void set({ notify: e.target.checked })}>Send invitations and reminders for future appointments</Checkbox>}
      </div>
      <footer className="im-actions"><Popconfirm title="Cancel this import?" okText="Cancel import" cancelText="Keep" onConfirm={() => void step('control_import', { step: 'cancel' })}><Button>Cancel import</Button></Popconfirm><span className="im-missing">{problems[0]}</span><Button type="primary" disabled={problems.length > 0} loading={busy === 'check_import'} onClick={() => void step('check_import')}>Check {b.row_count.toLocaleString('en-US')} rows</Button></footer>
      <Modal open={naming !== null} title="Save mapping" okText="Save" okButtonProps={{ disabled: !naming?.trim(), loading: busy === 'save_import_mapping' }} onCancel={() => setNaming(null)} onOk={async () => { if (await step('save_import_mapping', { name: naming })) { setNaming(null); void saved.refetch(); } }} width={400} destroyOnHidden><Input aria-label="Name" placeholder="Name" maxLength={80} value={naming ?? ''} onChange={(e) => setNaming(e.target.value)} /></Modal>
    </>
  );
}
