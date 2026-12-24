// What can be done with a report, a pack or a dashboard from a list or from its own page. One menu, so that both say the same.
import { App } from 'antd';
import type { MenuProps } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { act } from '../../lib/act';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';

import { count } from './format';

export interface ShelfItem { kind: 'report' | 'pack' | 'dashboard'; id: string; name: string; favorite: boolean; archived: boolean; official: boolean; shared: boolean; library: boolean; canChange: boolean; isHome?: boolean; /** A view that holds only filters: it is renamed and deleted, nothing else. */ filtersOnly?: boolean }
export const pathOf = (item: Pick<ShelfItem, 'kind' | 'id'>) => (item.kind === 'dashboard' ? `/dashboards/${item.id}` : `/reports/${item.id}`);
const table = (item: ShelfItem) => (item.kind === 'dashboard' ? 'dashboard' : 'report');
const base = (item: ShelfItem) => `/api/${table(item)}s/${item.id}`;

/** `after` runs when the item itself is gone (deleted), so that its page can leave. */
export function useShelf(after?: () => void) {
  const { message, modal } = App.useApp(); const client = useQueryClient(); const navigate = useNavigate(); const { can } = useMeta();
  const refresh = () => client.invalidateQueries({ queryKey: ['reports'] });
  const run = async (work: () => Promise<unknown>, done?: string) => { try { await work(); if (done) void message.success(done); await refresh(); } catch (error) { void message.error((error as Error).message); } };
  const word = (item: ShelfItem) => (item.kind === 'dashboard' ? 'Dashboard' : item.kind === 'pack' ? 'Report pack' : 'Report');
  const archive = (item: ShelfItem, archived: boolean) => run(async () => { const r = await act<{ paused: number }>('archive_report', { kind: table(item), id: item.id, archived }); if (r.paused) void message.info(`${count(r.paused, 'schedule')} paused`); }, `${word(item)} ${archived ? 'archived' : 'restored'}`);
  /** `more`: the page's or the list's own entries, between the everyday ones and the ones that put it away. */
  const items = (item: ShelfItem, more: NonNullable<MenuProps['items']> = []): NonNullable<MenuProps['items']> => {
    const build = can('reports.build');
    return [
      { key: 'favorite', label: item.favorite ? 'Remove from favorites' : 'Add to favorites', onClick: () => void run(() => api(`${base(item)}/favorite`, { json: { on: !item.favorite } })) },
      ...(item.kind === 'dashboard' ? [{ key: 'home', label: item.isHome ? 'Remove from my Home' : 'Show on my Home', onClick: () => void run(() => api('/api/dashboards/home', { json: { dashboardId: item.isHome ? null : item.id } }), item.isHome ? 'Removed from Home' : 'Shown on Home') }] : []),
      ...(build && !item.filtersOnly ? [{ key: 'copy', label: 'Make a copy', onClick: () => void run(async () => { const copy = await api<{ id: string }>(`${base(item)}/duplicate`, { json: {} }); navigate(pathOf({ kind: item.kind, id: copy.id })); }, 'Copy created') }] : []),
      ...more,
      ...(can('setup.customize') && item.shared && !item.filtersOnly ? [{ key: 'official', label: item.official ? 'Remove official mark' : 'Mark as official', onClick: () => void run(() => act('mark_report_official', { kind: table(item), id: item.id, official: !item.official }), item.official ? 'Official mark removed' : 'Marked as official') }] : []),
      ...(item.library && item.kind === 'dashboard' && item.canChange ? [{ key: 'reset', label: 'Reset to ready-made version', onClick: () => void modal.confirm({ title: `Reset “${item.name}”?`, content: 'The agency’s layout stays in the version history.', okText: 'Reset dashboard', onOk: () => run(() => act('reset_library_dashboard', { id: item.id }), 'Dashboard reset') }) }] : []),
      ...(item.library && item.kind === 'report' && item.canChange ? [{ key: 'reset', label: 'Reset to ready-made version', onClick: () => void modal.confirm({ title: `Reset “${item.name}”?`, content: 'The agency’s changes stay in the version history.', okText: 'Reset report', onOk: () => run(() => act('reset_library_report', { id: item.id }), 'Report reset') }) }] : []),
      ...(item.canChange ? [
        { type: 'divider' as const },
        ...(item.filtersOnly ? [] : [{ key: 'archive', label: item.archived ? 'Restore from archive' : 'Archive', onClick: () => void archive(item, !item.archived) }]),
        { key: 'delete', label: 'Delete', danger: true, onClick: () => void modal.confirm({ title: `Delete “${item.name}”?`, content: item.kind === 'dashboard' ? 'People who have it on Home go back to the dashboard of their role. Its schedules stop.' : item.filtersOnly ? 'Its schedules stop. The report stays.' : `It’s removed from dashboards and packs. Its schedules stop.${item.kind === 'report' ? ' Its views are deleted too.' : ''}`, okText: `Delete ${item.filtersOnly ? 'view' : word(item).toLowerCase()}`, okButtonProps: { danger: true }, onOk: () => run(async () => { await api(base(item), { method: 'DELETE' }); after?.(); }, `${item.filtersOnly ? 'View' : word(item)} deleted`) }) },
      ] : []),
    ];
  };
  return { items, run, refresh, archive };
}
