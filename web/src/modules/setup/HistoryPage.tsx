// Every change of setup: what, who, when, before and after, and an earlier version put back. Precedent: Salesforce "View Setup Audit Trail" for the list, and
// a document's version history for the panel.
import { FilterFold } from '../../platform/Views';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { App, Button, Drawer, Input, Select, Skeleton, Space } from 'antd';
import type { Dayjs } from 'dayjs';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { act } from '../../lib/act';
import { DATE_FORMATS } from '../../lib/dates-input';
import { formatDateTime, formatNumber } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DatePicker } from '../../platform/pickers';
import '../../styles/setup.css';
import { useSize } from '../../ui/size';
import { Facts, Head, MoreActions, Notice, Page, Status } from '../../ui/Page';

interface Line { field: string; label: string; from: string | null; to: string | null; inside?: string[] }
interface Entry { id: string; kind: string; kind_label: string; item: string; label: string; number: number; what: 'added' | 'changed' | 'deleted' | 'restored'; lines: Line[]; words: string; note: string | null; user_name: string | null; at: string; can_restore: { before: boolean; after: boolean }; to: string | null }
interface Answer { entries: Entry[]; total: number; kinds: Array<{ value: string; label: string }>; people: Array<{ id: string; name: string }> }
const WHAT = { added: ['Added', 'good'], changed: ['Changed', 'info'], deleted: ['Deleted', 'bad'], restored: ['Restored', 'warn'] } as const;

export function HistoryPage() {
  const { can } = useMeta(); const { message } = App.useApp(); const [params, setParams] = useSearchParams(); const [page, setPage] = useState(1); const [open, setOpen] = useState<Entry | null>(null); const [range, setRange] = useState<[Dayjs | null, Dayjs | null] | null>(null); const [busy, setBusy] = useState(false);
  const filter = { kind: params.get('kind'), user_id: params.get('user'), q: params.get('q'), item: params.get('item'), from: range?.[0]?.format('YYYY-MM-DD') ?? null, to: range?.[1]?.format('YYYY-MM-DD') ?? null };
  const query = useQuery({ queryKey: ['setup-history', filter, page], queryFn: () => act<Answer>('list_setup_changes', { ...filter, page }), placeholderData: keepPreviousData }); const d = query.data;
  const set = (key: string, value: string | null | undefined) => { setPage(1); setParams((p) => { if (value) p.set(key, value); else p.delete(key); return p; }, { replace: true }); };
  const download = async () => {
    setBusy(true); try { const file = await act<{ name: string; csv: string; lines: number; total: number }>('export_setup_history', filter); const url = URL.createObjectURL(new Blob([file.csv], { type: 'text/csv;charset=utf-8' })); const a = document.createElement('a'); a.href = url; a.download = file.name; a.click(); URL.revokeObjectURL(url); if (file.lines < file.total) message.info(`The file holds the newest ${formatNumber(file.lines)} changes.`); }
    catch (e) { message.error(e instanceof Error ? e.message : 'Could not export.'); } finally { setBusy(false); }
  };
  const phone = useSize() === 'phone';
  return <Page cards parts>
    <Head title="Setup history" tab="Setup history" actions={can('data.export') && <MoreActions items={[]}><Button loading={busy} disabled={!d?.total} onClick={() => void download()}>Export</Button></MoreActions>} />
    <Notice of={[query.error && { tone: 'bad', title: (query.error as Error).message }]} />
    <section className="pg-sheet"><div className="ss-list-toolbar">
      <Input.Search key={params.get('q') ?? ''} allowClear defaultValue={params.get('q') ?? ''} placeholder="Search" aria-label="Search setup history" className="ss-list-search" onSearch={(q) => set('q', q.trim())} />
      <FilterFold active={[params.get('kind'), params.get('user'), range?.[0] || range?.[1]].filter(Boolean).length}>
      <Select allowClear aria-label="Kind" placeholder="Kind" className="fs-show" value={params.get('kind')} showSearch={{ optionFilterProp: 'label' }} options={d?.kinds ?? []} onChange={(v) => set('kind', v)} />
      <Select allowClear aria-label="User" placeholder="User" className="fs-show" value={params.get('user')} showSearch={{ optionFilterProp: 'label' }} options={(d?.people ?? []).map((p) => ({ value: p.id, label: p.name }))} onChange={(v) => set('user', v)} />
      <DatePicker.RangePicker allowEmpty={[true, true]} format={DATE_FORMATS} value={range} onChange={(v) => { setPage(1); setRange(v as [Dayjs | null, Dayjs | null] | null); }} />
      </FilterFold>
    </div>
    <DataTable<Entry> className="pg-rows" rowKey="id" loading={query.isFetching} dataSource={d?.entries ?? []} cards={['What changed', 'By']} opens={{ run: setOpen }} locale={{ emptyText: 'No changes' }} pagination={{ current: page, pageSize: 50, total: d?.total ?? 0, showSizeChanger: false, hideOnSinglePage: true, onChange: setPage }} columns={[
      { title: 'Item', key: 'label', width: phone ? undefined : '26%', render: (_, e) => <><strong>{e.label}</strong>{phone && <small className="l-quiet l-block">{e.kind_label}</small>}</> },
      { title: 'Kind', dataIndex: 'kind_label' },
      { title: 'What changed', key: 'words', width: '38%', render: (_, e) => <span className="l-clamp">{e.words || WHAT[e.what][0]}</span> },
      { title: 'By', key: 'by', render: (_, e) => e.user_name ?? 'SupportSync' },
      { title: 'When', key: 'at', className: 'l-nowrap', render: (_, e) => formatDateTime(e.at) },
    ]} /></section>
    {open && <ChangePanel key={open.id} entry={open} onClose={() => setOpen(null)} onRestored={async () => { setOpen(null); await query.refetch(); }} />}
  </Page>;
}

function ChangePanel({ entry: e, onClose, onRestored }: { entry: Entry; onClose: () => void; onRestored: () => Promise<unknown> }) {
  const { refresh } = useMeta(); const { modal, message } = App.useApp(); const [older, setOlder] = useState(e.number - 1); const [problem, setProblem] = useState<string | null>(null); const versioned = e.number > 0;
  const compared = useQuery({ queryKey: ['setup-compare', e.kind, e.item, older, e.number], queryFn: () => act<{ lines: Line[] }>('compare_setup_versions', { kind: e.kind, item: e.item, older, newer: e.number }), enabled: versioned && older !== e.number - 1 }); const lines = older === e.number - 1 ? e.lines : compared.data?.lines ?? [];
  const restore = (state: 'before' | 'after') => modal.confirm({
    title: state === 'after' ? `Restore version ${e.number} of ${e.label}?` : `Undo this change to ${e.label}?`, content: `${state === 'before' && e.what === 'added' && e.kind === 'field' ? 'The field is deleted. It can be restored.' : 'Later changes to the same item are replaced.'} This creates a new version in history.`, okText: state === 'after' ? 'Restore' : 'Undo change',
    onOk: async () => { setProblem(null); try { await act('restore_setup_change', { change_id: e.id, state }); await Promise.all([refresh(), onRestored()]); message.success(state === 'after' ? 'Version restored' : 'Change undone'); } catch (x) { setProblem(x instanceof Error ? x.message : 'Could not restore.'); } },
  });
  return <Drawer open size={640} className="ss-form-drawer" title={e.label} onClose={onClose} footer={<Space className="l-end ss-full"><Button onClick={onClose}>Close</Button>{e.can_restore.after && <Button onClick={() => restore('after')}>Restore this version</Button>}{e.can_restore.before && <Button type="primary" onClick={() => restore('before')}>Undo this change</Button>}</Space>}>
    <Notice of={[problem && { tone: 'bad', title: problem }, compared.error && { tone: 'bad', title: (compared.error as Error).message }]} />
    <Facts items={[['Kind', e.kind_label], ['Change', <Status key="s" tone={WHAT[e.what][1]}>{WHAT[e.what][0]}</Status>], ['By', e.user_name ?? 'SupportSync'], ['When', formatDateTime(e.at)], versioned && ['Version', String(e.number)], e.note && ['Note', e.note], e.to && ['Record', <Link key="r" to={e.to}>{e.label}</Link>]]} />
    {versioned && e.number > 1 && <label className="fs-compare l-mid l-flex l-g8 ss-gap-top"><span>Compared with</span><Select value={older} onChange={setOlder} options={Array.from({ length: e.number }, (_, i) => e.number - 1 - i).map((n) => ({ value: n, label: n ? `Version ${n}` : 'Before the first change' }))} /></label>}
    {compared.isFetching ? <Skeleton active /> : lines.length ? <dl className="fs-lines">{lines.map((l) => <div key={l.field}><dt>{l.label}</dt><dd>{l.inside ? <ul>{l.inside.map((x, i) => <li key={i}>{x}</li>)}</ul> : <><span><small>Before</small>{l.from ?? 'Empty'}</span><span><small>After</small>{l.to ?? 'Empty'}</span></>}</dd></div>)}</dl> : <p className="fs-none ss-gap-top">{e.what === 'added' ? 'Added' : 'No details'}</p>}
  </Drawer>;
}
