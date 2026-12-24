// Every upload, look, download and deletion in staging. For the privacy approver.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Input } from 'antd';
import { useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { LoadError } from '../clinical/shared';
import { fetchBytes, saveBytes } from '../documents/api';
import { errorText } from '../imports/data';
import { Icon } from '../../ui/Icon';

interface Entry { id: number; at: string; user_name: string; action: string; file_name: string | null; detail: string | null; ip: string | null }
const ACTION: Record<string, string> = { refused: 'Refused', upload: 'Uploaded', view_row: 'Opened a row', preview: 'Opened a file', download: 'Downloaded', download_rows: 'Downloaded rows', export_report: 'Exported a report', export_log: 'Exported the log', dispose: 'Deleted', postpone: 'Postponed', decide: 'Review decision', reopen: 'Reopened', sign: 'Approved', snapshot: 'Saved a report', sample: 'Sample', exception: 'Exception', check: 'Checklist', ask_person: 'Requested access', billing: 'Billing', cut_over: 'Cutover' };
const words = (a: string) => ACTION[a] ?? a.charAt(0).toUpperCase() + a.slice(1).replace(/_/g, ' ');
export function LogTab({ id }: { id: string }) {
  const { message } = App.useApp(); const [q, setQ] = useState(''); const [page, setPage] = useState(1); const log = useQuery({ queryKey: ['migration', id, 'log', q, page], queryFn: () => act<{ entries: Entry[]; total: number }>('list_migration_log', { migration_id: id, q: q || null, page }) });
  const get = async () => { try { const f = await fetchBytes(`/api/migrations/${id}/log`); saveBytes(f.data, f.type, f.name); } catch (e) { void message.error(errorText(e)); } }; if (log.error) return <LoadError error={log.error} onRetry={() => void log.refetch()} />;
  return (
    <>
      <div className="im-bar"><Input.Search allowClear className="im-filter" placeholder="Search" aria-label="Search the log" onSearch={(v) => { setQ(v); setPage(1); }} /><span className="ss-toolbar-spacer" /><Button icon={<Icon name="download" />} onClick={() => void get()}>Export CSV</Button></div>
      <DataTable<Entry> rowKey="id" size="small" opens={null} loading={log.isLoading} dataSource={log.data?.entries ?? []} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No entries' }} pagination={{ current: page, pageSize: 100, total: log.data?.total ?? 0, hideOnSinglePage: true, showSizeChanger: false, onChange: setPage }} columns={[{ title: 'Action', render: (_, e) => <strong>{words(e.action)}</strong> }, { title: 'User', dataIndex: 'user_name' }, { title: 'File', dataIndex: 'file_name' }, { title: 'Detail', dataIndex: 'detail' }, { title: 'IP address', dataIndex: 'ip', render: (at: string | null) => (at && /[.:]/.test(at) ? at : null) }, { title: 'Date', render: (_, e) => formatDateTime(e.at) }]} />
    </>
  );
}
