// The rows of the file as a sheet: a wrong cell is marked and corrected in place, a possible duplicate is compared with
// the record it looks like. Precedent: Flatfile's review sheet; Salesforce's compare for duplicates.
import { recordPath } from '../../platform/FieldValue';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Drawer, Grid, Input, Radio, Space, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { FieldValue } from '../../platform/FieldValue';
import { act } from '../cards/data';
import { ROW_STATE, useStep, type Row, type RowState, type View } from './data';
import { Status as Tag } from '../../ui/Page';
import { toneOf } from '../../ui/tone';

export function RowsTable({ view, states, editable }: { view: View; states: RowState[]; editable: boolean }) {
  const wide = Boolean(Grid.useBreakpoint().md); const { object } = useMeta(); const def = object(view.batch.object);
  const { batch: b } = view; const [page, setPage] = useState(1); const [comparing, setComparing] = useState<Row | null>(null); const { step, busy, problem } = useStep(b.id); const [cell, setCell] = useState<{ n: number; column: string; text: string } | null>(null);
  const rows = useQuery({ queryKey: ['import-rows', b.id, states.join(), page], queryFn: () => act<{ rows: Row[]; total: number }>('list_import_rows', { import_id: b.id, states, page, page_size: 50 }), refetchInterval: ['running', 'undoing'].includes(b.status) ? 3000 : false });
  const list = b.source === 'list'; const shown = list ? [] : b.headers.filter((h) => b.mapping.some((m) => m.field && (m.column === h || m.join?.includes(h)))); const text = (r: Row, h: string) => r.fixes[h] ?? r.raw[b.headers.indexOf(h)] ?? '';
  const save = async () => { if (!cell) return; const c = cell; setCell(null); const r = rows.data?.rows.find((x) => x.n === c.n); if (r && text(r, c.column) !== c.text) await step('fix_import_row', { row: c.n, values: { [c.column]: c.text } }); };
  const said = (r: Row) => (r.decision && r.state !== 'duplicate' && editable ? { skip: 'Skip', update: 'Update existing', create: 'Add as new' }[r.decision.do] : ROW_STATE[r.state]?.[0]);
  const why = (r: Row) => (!r.issues.length && !(editable && r.state === 'duplicate') ? null : (
        <div className="im-why">
          {r.issues.map((i, k) => <div key={k} className={i.level === 'error' ? 'im-why-bad' : undefined}>{i.message}</div>)}
          {editable && r.state === 'duplicate' && r.candidates[0] && <div>{r.candidates[0].name}: {r.candidates[0].reasons.join(', ').toLowerCase()}</div>}
          {editable && r.state === 'duplicate' && !r.candidates.length && <Space size={4}><Button size="small" onClick={() => void step('decide_import_rows', { rows: [r.n], decision: 'skip' })}>Skip</Button><Button size="small" onClick={() => void step('decide_import_rows', { rows: [r.n], decision: 'create' })}>Add as new</Button></Space>}
        </div>
  ));
  /** What a finished row saved in this column's field, else the text of the file. */
  const saved = (r: Row, h: string) => { const m = b.mapping.find((x) => x.column === h && x.field); const field = m && (def?.fields.find((x) => x.key === m.field) ?? (m.field === 'owner_id' ? view.type.fields.find((x) => x.key === m.field) : undefined)); return r.record && field && field.key in r.record ? <FieldValue field={field} record={r.record} /> : null; };
  return (
    <>
      {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
      <DataTable<Row> rowKey="n" size="small" className="im-sheet" loading={rows.isLoading || busy === 'fix_import_row'} dataSource={rows.data?.rows ?? []} opens={editable ? { run: setComparing, when: (r) => r.candidates.length > 0 } : b.object === 'staff' ? null : { to: (r) => (r.record_id && r.state !== 'undone' ? recordPath(b.object, r.record_id) : null) }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No rows' }} pagination={{ current: page, pageSize: 50, total: rows.data?.total ?? 0, hideOnSinglePage: true, showSizeChanger: false, onChange: setPage }} columns={[
        ...(list ? [{ title: view.type.label, key: 'who', render: (_: unknown, r: Row) => <strong>{r.record?._name ?? 'Not available'}</strong> }] : []),
        ...(list ? [] : [{ title: 'Row', width: 64, align: 'right' as const, render: (_: unknown, r: Row) => (!wide ? `Row ${r.n + 1}` : r.n + 1) }]),
        { title: 'Result', width: 170, render: (_, r) => <><Tag tone={toneOf(ROW_STATE[r.state]?.[1])}>{said(r)}</Tag>{!wide && why(r)}</> },
        ...(wide && (rows.data?.rows ?? []).some((r) => why(r)) ? [{ title: 'Comments', key: 'why', render: (_: unknown, r: Row) => why(r) }] : []),
        ...(list ? view.set.map((s) => { const f = def?.fields.find((x) => x.key === s.key) ?? view.type.fields.find((x) => x.key === s.key)!; return { title: editable ? `${f.label}, now` : f.label, key: s.key, render: (_: unknown, r: Row) => (r.record ? <FieldValue field={f} record={r.record} /> : null) }; }) : []),
        ...shown.map((h) => ({ title: h, key: h, render: (_: unknown, r: Row) => {
          const kept = saved(r, h); if (kept) return kept; const issue = r.issues.find((i) => i.column === h); const v = text(r, h); const on = cell?.n === r.n && cell.column === h;
          if (on) return <Input size="small" autoFocus className="im-cell-input" aria-label={h} value={cell.text} onChange={(e) => setCell({ ...cell, text: e.target.value })} onPressEnter={() => void save()} onBlur={() => void save()} onKeyDown={(e) => { if (e.key === 'Escape') setCell(null); }} />;
          const body = <span className={issue ? 'im-cell im-cell-bad' : r.fixes[h] !== undefined ? 'im-cell im-cell-fixed' : 'im-cell'}>{v || (issue ? 'Empty' : '')}</span>;
          return editable && (issue || r.state === 'error') ? <Tooltip title={issue?.message}><button type="button" className="im-cell-button" onClick={() => setCell({ n: r.n, column: h, text: v })}>{body}</button></Tooltip> : issue ? <Tooltip title={issue.message}>{body}</Tooltip> : body;
        } })),
      ]} />
      {comparing && <Compare view={view} row={comparing} onClose={() => setComparing(null)} />}
    </>
  );
}

function Compare({ view, row, onClose }: { view: View; row: Row; onClose: () => void }) {
  const { batch: b, type } = view; const { object } = useMeta(); const def = object(b.object); const { step, busy, problem } = useStep(b.id); const [id, setId] = useState(row.decision?.id ?? row.candidates[0]!.id);
  const record = useQuery({ queryKey: ['import-compare', b.object, id], queryFn: () => api<RecordRow>(`/api/o/${b.object}/${id}`), retry: false }); const differs = useQuery({ queryKey: ['import-differs', b.id, row.n, id], queryFn: () => act<{ changed: string[]; sure: boolean }>('compare_import_row', { import_id: b.id, row: row.n, record_id: id }), retry: false }); const sure = differs.data?.sure ?? false; const taken = row.issues.some((i) => /already has this value/.test(i.message));
  const decide = async (decision: 'skip' | 'update' | 'create') => { if (await step('decide_import_rows', { rows: [row.n], decision, ...(decision === 'update' ? { record_id: id } : {}) })) onClose(); };
  const lines = b.mapping.filter((m) => m.field && type.fields.some((f) => f.key === m.field)).map((m) => ({ key: m.field!, field: type.fields.find((f) => f.key === m.field)!, text: row.fixes[m.column] ?? row.raw[b.headers.indexOf(m.column)] ?? '' }));
  return (
    <Drawer open title={`Row ${row.n + 1}`} size={720} onClose={onClose} destroyOnHidden footer={<Space className="im-compare-foot"><Button loading={busy !== null} onClick={() => void decide('skip')}>Skip</Button><Tooltip title={taken ? row.issues[0]?.message : undefined}><Button disabled={taken} onClick={() => void decide('create')}>Add as new</Button></Tooltip>{type.canUpdate && <Button type={sure ? 'primary' : 'default'} disabled={!record.data} onClick={() => void decide('update')}>Update existing</Button>}</Space>}>
      {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
      <Radio.Group className="im-candidates ss-gap-bottom" value={id} onChange={(e) => setId(e.target.value as string)}>{row.candidates.map((c) => <Radio key={c.id} value={c.id}><strong>{c.name}</strong> <Typography.Text type="secondary">{c.reasons.join(', ')}</Typography.Text></Radio>)}</Radio.Group>
      <DataTable rowKey="key" size="small" pagination={false} opens={null} loading={record.isLoading} dataSource={lines} rowClassName={(l) => (differs.data?.changed.includes(l.key) ? 'im-differs' : '')} columns={[
        { title: 'Field', width: 170, render: (_, l) => l.field.label }, { title: 'File', render: (_, l) => l.text }, { title: 'Existing record', render: (_, l) => (record.data ? <FieldValue field={def?.fields.find((f) => f.key === l.key) ?? l.field} record={record.data} /> : null) },
      ]} />
    </Drawer>
  );
}
