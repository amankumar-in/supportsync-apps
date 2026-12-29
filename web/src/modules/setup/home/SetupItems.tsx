// What SupportSync shipped, what the agency changed and what it created, and the way back to the shipped version. Precedent: Salesforce, "Reset to default" on standard items.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Input, Segmented, Select } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { act } from '../../../lib/act';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { Notice, Status } from '../../../ui/Page';

export type Origin = 'shipped' | 'changed' | 'own';
export const ORIGIN: Record<Origin, [string, 'none' | 'info' | 'good']> = { shipped: ['Shipped', 'none'], changed: ['Changed', 'info'], own: ['Yours', 'good'] };
/** What is as shipped is the usual case and stays quiet; what the agency changed or made is marked. */
export const OriginMark = ({ of }: { of: Origin }) => (of === 'shipped' ? <span className="l-quiet">{ORIGIN.shipped[0]}</span> : <Status tone={ORIGIN[of][1]}>{ORIGIN[of][0]}</Status>);
interface Item { key: string; label: string; origin: Origin; from: string | null; can_reset: boolean; to: string }
export interface Group { key: string; label: string; items: Item[]; counts: Record<Origin, number> }
type Row = Item & { group: string; group_label: string };

export function useReset() {
  const { modal, message } = App.useApp(); const client = useQueryClient(); const { refresh } = useMeta();
  return (group: string, item: { key: string; label: string; from?: string | null }) => modal.confirm({
    title: `Reset ${item.label} to the shipped version?`, content: `Your agency’s changes to it are replaced by the version ${item.from ? `of the package ${item.from}` : 'SupportSync shipped'}. The setup history keeps your version, so you can restore it.`, okText: 'Reset to shipped',
    onOk: async () => { try { await act('reset_setup_item', { group, key: item.key }); await Promise.all([client.invalidateQueries(), refresh()]); message.success(`${item.label} is as shipped again`); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not reset.'); } },
  });
}
export function SetupItems() {
  const [params, setParams] = useSearchParams(); const [find, setFind] = useState(''); const reset = useReset(); const show = params.get('show') ?? 'mine'; const kind = params.get('kind');
  const set = (k: string, v: string | null | undefined) => setParams((p) => { if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true });
  const q = useQuery({ queryKey: ['setup-items'], queryFn: () => act<{ groups: Group[] }>('list_setup_items') }); const groups = q.data?.groups ?? [];
  const rows = groups.filter((g) => !kind || g.key === kind).flatMap((g) => g.items.map((i): Row => ({ ...i, group: g.key, group_label: g.label }))).filter((i) => show === 'all' || (show === 'mine' ? i.origin !== 'shipped' : i.origin === show)).filter((i) => i.label.toLowerCase().includes(find.trim().toLowerCase()));
  return <>
    <Notice of={[q.error && { tone: 'bad', title: q.error.message, action: <Button onClick={() => void q.refetch()}>Try again</Button> }]} />
    <section className="pg-sheet"><div className="ss-list-toolbar">
      <Input.Search allowClear placeholder="Search" aria-label="Search items" className="ss-list-search" value={find} onChange={(e) => setFind(e.target.value)} />
      <Select allowClear placeholder="Kind" aria-label="Kind" className="fs-show" value={kind} showSearch={{ optionFilterProp: 'label' }} options={groups.map((g) => ({ value: g.key, label: g.label }))} onChange={(v) => set('kind', v)} />
      <Segmented value={show} onChange={(v) => set('show', v === 'mine' ? null : v)} options={[{ value: 'mine', label: 'Changed or created' }, { value: 'shipped', label: 'Shipped' }, { value: 'all', label: 'All' }]} />
    </div>
    <DataTable<Row> className="pg-rows" rowKey={(r) => `${r.group}:${r.key}`} loading={q.isLoading} dataSource={rows} opens={{ to: (r) => r.to }} cards={['Kind', 'Version']} pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} locale={{ emptyText: show === 'mine' ? 'Everything is as shipped' : 'No items' }} columns={[
      { title: 'Item', key: 'label', render: (_, r) => <strong>{r.label}</strong> }, { title: 'Kind', key: 'kind', render: (_, r) => r.group_label },
      { title: 'Version', key: 'origin', render: (_, r) => <OriginMark of={r.origin} /> }, { title: 'Starter package', key: 'from', render: (_, r) => r.from ?? '' },
      { title: '', key: 'do', render: (_, r) => r.can_reset && <Button size="small" onClick={() => reset(r.group, r)} aria-label={`Reset ${r.label} to shipped`}>Reset to shipped</Button> },
    ]} /></section>
  </>;
}
