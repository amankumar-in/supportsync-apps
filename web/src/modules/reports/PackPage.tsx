// A report pack: several reports in one PDF for one period, with a cover page.
import { Button, Select } from 'antd';
import { App } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, download } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { MoreActions } from '../../ui/Page';
import { Sheet } from './Frame';
import { PERIODS, useReportsHome, type SavedReport } from './api';
import { useShelf } from './shelf';

export function PackBody({ report, period }: { report: SavedReport; period: string }) {
  const { can } = useMeta(); const home = useReportsHome(); const shelf = useShelf(); const items = report.definition.items ?? []; const yearly = report.definition.yearItems ?? []; const byId = new Map((home.data?.reports ?? []).map((r) => [r.id, r]));
  const usual = report.definition.period ?? 'last_month'; const save = (next: string[], on = usual) => shelf.run(() => api(`/api/reports/${report.id}`, { method: 'PATCH', json: { definition: { object: 'pack', period: on, items: next, yearItems: yearly } } }), 'Report pack saved');
  const move = (index: number, to: number) => { const next = [...items]; const [item] = next.splice(index, 1); next.splice(to, 0, item!); void save(next); };
  const long = ['this_year', 'last_year', 'last_12_months', 'all_time'].includes(period); const rows = [...items, ...(long ? yearly : [])].map((id, index) => ({ id, index, report: byId.get(id), own: index < items.length }));
  return (
    <Sheet title="Reports" count={rows.length} extra={report.canChange && period !== usual ? <Button size="small" onClick={() => void save(items, period)}>Use this period from now on</Button> : undefined}>
      <DataTable opens={{ to: (r) => (r.report ? `/reports/${r.id}` : null) }} rowKey="id" loading={home.isLoading} dataSource={rows} pagination={false} locale={{ emptyText: 'No reports in this pack' }}
        columns={[
          { title: 'Report', key: 'n', render: (_, r) => (r.report ? <div className="rp-name"><Link to={`/reports/${r.id}`} className="ss-row-link">{r.report.full_name}</Link>{r.report.description && <small>{r.report.description}</small>}</div> : 'A report that was deleted or is not shared with you') },
          { title: 'Page', key: 'p', width: 90, align: 'right', render: (_, r) => r.index + 1 },
          ...(report.canChange ? [{ title: '', key: 'a', width: 56, align: 'right' as const, render: (_: unknown, r: (typeof rows)[number]) => r.own && <MoreActions items={[{ key: 'up', label: 'Move up', disabled: r.index === 0, onClick: () => move(r.index, r.index - 1) }, { key: 'down', label: 'Move down', disabled: r.index === items.length - 1, onClick: () => move(r.index, r.index + 1) }, { type: 'divider' }, { key: 'x', label: 'Take out of the pack', onClick: () => void save(items.filter((x) => x !== r.id)) }]} /> }] : []),
        ]} />
      {report.canChange && can('reports.build') && (
        <Select className="rp-add" value={null} placeholder={<><Icon name="plus" /> Add report</>} aria-label="Add report" showSearch={searchBox((home.data?.reports ?? []).length)}
          options={(home.data?.reports ?? []).filter((r) => r.kind === 'report' && !r.archived_at && r.audience !== 'outside' && ![...items, ...yearly].includes(r.id)).map((r) => ({ value: r.id, label: r.full_name }))} onChange={(id: string | null) => { if (id) void save([...items, id]); }} />
      )}
    </Sheet>
  );
}

/** What stands in the head of a pack: its period and the download. */
export function PackActions({ report, period, onPeriod }: { report: SavedReport; period: string; onPeriod: (p: string) => void }) {
  const { message } = App.useApp(); const { can } = useMeta(); const [busy, setBusy] = useState(false);
  const get = async () => { setBusy(true); try { await download(`/api/reports/${report.id}/export`, { format: 'pdf', dashboard: { date: period } }); } catch (error) { void message.error((error as Error).message); } finally { setBusy(false); } };
  return <><Select className="rp-period" value={period} onChange={onPeriod} options={PERIODS} aria-label="Period" showSearch={searchBox(PERIODS.length)} />{can('data.export') && <Button type="primary" icon={<Icon name="download" />} loading={busy} disabled={!report.definition.items?.length} onClick={() => void get()}>Download PDF</Button>}</>;
}
