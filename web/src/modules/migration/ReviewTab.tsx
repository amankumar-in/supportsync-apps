// What the import could not decide: the row beside the record it may be, and a decision with a name on it.
// Precedent: Salesforce duplicate record sets (compare, then choose). Research PL-224.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Drawer, Dropdown, Form, Input, Modal, Radio, Segmented, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { LookupInput } from '../../platform/FieldInput';
import { FieldValue } from '../../platform/FieldValue';
import { act } from '../cards/data';
import { Loadable, LoadError } from '../clinical/shared';
import { DECISION, sourceId, useMigration, type CellRow, type Detail, type Item, type View } from './data';
import { FileView } from './FileView';
import { Status as Tag } from '../../ui/Page';

interface List { items: Item[]; total: number; reasons: Array<{ reason: string; n: number; label: string }> }
interface Opened { item: Item & { candidates: Array<{ id: string; name: string; reasons: string[]; open: boolean }>; reason_label: string }; file: { id: string; name: string; kind: string; mime: string }; original: { id: string; name: string; mime: string } | null; row: CellRow[]; sensitivities: Array<{ value: string; label: string }> }
type Ask = { do: string; ids?: string[]; n: number };

export function ReviewTab({ view, detail }: { view: View; detail: Detail }) {
  const id = view.project.id; const { step, busy, problem, clear } = useMigration(id); const [state, setState] = useState<'open' | 'decided'>('open'); const [reason, setReason] = useState<string | null>(null); const [owner, setOwner] = useState<string | null>(null); const [page, setPage] = useState(1); const [picked, setPicked] = useState<string[]>([]); const [all, setAll] = useState(false); const [open, setOpen] = useState<string | null>(null); const [ask, setAsk] = useState<Ask | null>(null); const [giving, setGiving] = useState(false); const [to, setTo] = useState<string | null>(null);
  const filters = { reason, owner_id: owner }; const list = useQuery({ queryKey: ['migration', id, 'items', state, reason, owner, page], queryFn: () => act<List>('list_migration_items', { migration_id: id, state, ...filters, page }) }); const people = [...new Map([...view.slots.filter((s) => s.user_id).map((s) => [s.user_id!, s.name!] as const), ...view.people.filter((p) => p.state === 'approved').map((p) => [p.user_id, p.name] as const)])].map(([value, label]) => ({ value, label }));
  if (list.error) return <LoadError error={list.error} onRetry={() => void list.refetch()} />; const items = list.data?.items ?? []; const chosen = items.filter((i) => picked.includes(i.id)); const answers = all ? items[0]?.answers ?? [] : (chosen[0]?.answers ?? []).filter((a) => chosen.every((c) => c.answers.includes(a))); const which = all ? filters : { ids: picked }; const many = all ? list.data?.total ?? 0 : picked.length;
  const reset = () => { setPicked([]); setAll(false); setPage(1); }; const editable = !view.project.closed_at;
  return (
    <>
      {problem && !ask && !giving && !open && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
      <div className="im-bar"><Segmented value={state} onChange={(v) => { setState(v as 'open'); reset(); }} options={[{ value: 'open', label: 'Open' }, { value: 'decided', label: 'Decided' }]} /><Select allowClear className="im-filter" placeholder="Reason" aria-label="Reason" value={reason} onChange={(v) => { setReason(v ?? null); reset(); }} options={detail.review.map((r) => ({ value: r.reason, label: `${r.label} (${r.n})` }))} /><Select allowClear className="im-match" placeholder="Owner" aria-label="Owner" value={owner} onChange={(v) => { setOwner(v ?? null); reset(); }} options={people} /></div>
      {picked.length > 0 && state === 'open' && <Space wrap className="ss-gap-bottom"><Typography.Text strong>{many} selected</Typography.Text>{!all && reason && list.data!.total > items.length && picked.length === items.length && <Button type="link" onClick={() => setAll(true)}>Select all {formatNumber(list.data!.total)}</Button>}<Dropdown trigger={['click']} disabled={!answers.length} menu={{ items: answers.filter((a) => a !== 'link').map((a) => ({ key: a, label: DECISION[a] })), onClick: ({ key }) => { clear(); setAsk({ do: key, n: many }); } }}><Button type="primary">Decide</Button></Dropdown><Button onClick={() => { clear(); setGiving(true); }}>Assign</Button><Button type="text" onClick={reset}>Clear</Button></Space>}
      <DataTable<Item> cards={['Reason', 'Detail', 'Owner', 'Opened']} rowKey="id" loading={list.isLoading} dataSource={items} opens={{ run: (i) => { clear(); setOpen(i.id); } }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No items' }} rowSelection={state === 'open' && editable ? { selectedRowKeys: picked, onChange: (k) => { setPicked(k as string[]); setAll(false); } } : undefined} pagination={{ current: page, pageSize: 50, total: list.data?.total ?? 0, hideOnSinglePage: true, showSizeChanger: false, onChange: (p) => { setPage(p); setPicked([]); setAll(false); } }} columns={[
        { title: 'Item', render: (_, i) => <><Space size={4}><strong>{i.object_label} {sourceId(i.external_id)}</strong>{i.critical && <Tag tone="bad">Critical</Tag>}{i.restricted && <Tag tone="none">Restricted</Tag>}</Space>{i.n > 0 && <div className="im-sample">{i.file}, row {i.n + 1}</div>}</> }, { title: 'Reason', render: (_, i) => detail.review.find((r) => r.reason === i.reason)?.label ?? list.data?.reasons.find((r) => r.reason === i.reason)?.label }, { title: 'Detail', render: (_, i) => <div className="im-why">{i.detail}</div> }, { title: 'Owner', render: (_, i) => i.owner ?? 'Unassigned' }, state === 'open' ? { title: 'Opened', render: (_: unknown, i: Item) => formatDate(i.first_seen) } : { title: 'Decision', render: (_: unknown, i: Item) => [DECISION[i.decision?.do ?? ''], i.decision?.reason, i.decided_by_name].filter(Boolean).join(', ') },
      ]} />
      {open && <ItemDrawer id={id} item={open} editable={editable} onClose={() => setOpen(null)} privacy={view.my_slots.includes('privacy')} />}
      {ask && <DecisionDialog ask={ask} busy={busy !== null} problem={problem} id={id} onClose={() => setAsk(null)} onSave={async (v) => { if (await step('decide_migration_items', { ...which, ...v })) { setAsk(null); reset(); } }} />}
      <Modal open={giving} title={`Assign ${many} ${many === 1 ? 'item' : 'items'}`} okText="Assign" okButtonProps={{ disabled: !to, loading: busy !== null }} onCancel={() => setGiving(false)} onOk={async () => { if (await step('assign_migration_items', { ...which, user_id: to })) { setGiving(false); reset(); } }} width={440} destroyOnHidden>{problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}<Form layout="vertical"><Form.Item label="Owner" required><Select value={to} onChange={setTo} options={people} /></Form.Item></Form></Modal>
    </>
  );
}
function DecisionDialog({ ask, busy, problem, id, onClose, onSave }: { ask: Ask; busy: boolean; problem: string | null; id: string; onClose: () => void; onSave: (v: Record<string, unknown>) => Promise<void> }) {
  const [form] = Form.useForm(); const { picklist } = useMeta(); void id;
  return <Modal open title={ask.n === 1 ? DECISION[ask.do] : `${DECISION[ask.do]}: ${ask.n} items`} okText="Save" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} width={480} destroyOnHidden>{problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}<Form form={form} layout="vertical" onFinish={(v) => void onSave({ do: ask.do, why: v.why || null, sensitivity: v.sensitivity ?? null })}>
    {ask.do === 'release' && <Form.Item name="sensitivity" label="Sensitivity" rules={[{ required: true, message: 'Sensitivity is required.' }]}><Select options={(picklist('legacy_sensitivity')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>}
    <Form.Item name="why" label="Reason" rules={ask.do === 'skip' ? [{ required: true, whitespace: true, message: 'Reason is required.' }] : []}><Input.TextArea rows={3} maxLength={500} /></Form.Item></Form></Modal>;
}
function ItemDrawer({ id, item, editable, privacy, onClose }: { id: string; item: string; editable: boolean; privacy: boolean; onClose: () => void }) {
  const q = useQuery({ queryKey: ['migration', id, 'item', item], queryFn: () => act<Opened>('get_migration_item', { migration_id: id, item_id: item }) }); const { step, busy, problem, clear } = useMigration(id); const [pick, setPick] = useState<string | null>(null); const [ask, setAsk] = useState<string | null>(null); const i = q.data?.item;
  const object = i?.reason === 'orphan' ? 'member' : i?.object ?? ''; const candidates = i?.candidates ?? []; const other = pick === 'other' || (pick !== null && !candidates.some((c) => c.id === pick)) || !candidates.length; const target = i?.reason === 'conflict' ? candidates[0]?.id ?? null : pick === 'other' ? null : pick ?? (candidates.length === 1 ? candidates[0]!.id || null : null); const linkable = Boolean(i?.answers.includes('link'));
  const decide = async (v: Record<string, unknown>) => { if (await step('decide_migration_items', { ids: [item], ...v })) onClose(); }; const press = (d: string) => { clear(); if (d === 'link') void decide({ do: 'link', record_id: target }); else if (['skip', 'release', 'export'].includes(d)) setAsk(d); else void decide({ do: d }); }; const can = editable && (i?.reason !== 'restriction' || privacy);
  return (
    <Drawer open title={i ? `${i.object_label} ${sourceId(i.external_id)}` : ''} size={820} onClose={onClose} destroyOnHidden footer={i && can ? <Space className="im-compare-foot" wrap>{i.state === 'open' ? [...i.answers].sort((a, b) => Number(a === 'link') - Number(b === 'link')).map((a) => <Button key={a} loading={busy !== null} type={a === 'link' && target ? 'primary' : 'default'} disabled={a === 'link' && !target} onClick={() => press(a)}>{DECISION[a]}</Button>) : i.state === 'decided' ? <Button loading={busy !== null} onClick={async () => { if (await step('reopen_migration_item', { item_id: item })) onClose(); }}>Reopen</Button> : null}</Space> : undefined}>
      {problem && !ask && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
      <Loadable query={q}>{(d) => <>
        <Alert type={d.item.critical ? 'warning' : 'info'} showIcon className="ss-gap-bottom" title={d.item.reason_label} description={d.item.detail} />
        {linkable && candidates.length > 0 && <Radio.Group className="im-candidates ss-gap-bottom" value={other ? 'other' : target} onChange={(e) => setPick(e.target.value as string)}>{candidates.map((c, k) => <Radio key={c.id || k} value={c.id || `same-${k}`} disabled={!c.id || !c.open}><strong>{c.name}</strong> {candidates.length > 1 && <Typography.Text type="secondary">{c.reasons.join(', ')}</Typography.Text>}</Radio>)}<Radio value="other">Another record</Radio></Radio.Group>}
        {linkable && other && <div className="ss-gap-bottom"><LookupInput object={object} value={target ?? undefined} onChange={(v) => setPick(v ?? 'other')} /></div>}
        {d.row.length > 0 && <Compare row={d.row} object={object} record={target} differs={d.item.reason === 'conflict' ? d.item.candidates[0]?.reasons ?? [] : []} />}
        {d.original && <div className="ss-gap-top"><FileView path={`/api/migrations/${id}/items/${item}/original`} mime={d.original.mime} /></div>}
      </>}</Loadable>
      {ask && i && <DecisionDialog id={id} ask={{ do: ask, n: 1 }} busy={busy !== null} problem={problem} onClose={() => setAsk(null)} onSave={(v) => decide(v)} />}
    </Drawer>
  );
}
/** The row as it came beside a record here. */
export function Compare({ row, object, record, differs = [], dates }: { row: CellRow[]; object: string; record: string | null; differs?: string[]; dates?: Record<string, string> }) {
  const { object: find } = useMeta(); const def = find(object); const r = useQuery({ queryKey: ['migration-compare', object, record], queryFn: () => api<RecordRow>(`/api/o/${object}/${record}`), enabled: Boolean(record), retry: false });
  return <DataTable<CellRow> rowKey="column" size="small" pagination={false} opens={null} loading={r.isLoading} dataSource={row.filter((c) => c.value || c.field)} rowClassName={(c) => (c.field && differs.includes(c.field) ? 'im-differs' : '')} columns={[{ title: 'Column', width: 200, render: (_, c) => c.column }, { title: 'Export', render: (_, c) => c.value }, ...(record ? [{ title: 'SupportSync', key: 'here', render: (_: unknown, c: CellRow) => { const f = def?.fields.find((x) => x.key === c.field); return f && r.data ? <><FieldValue field={f} record={r.data} />{dates?.[f.key] && <div className="im-sample">{dates[f.key]}</div>}</> : null; } }] : [])]} />;
}
