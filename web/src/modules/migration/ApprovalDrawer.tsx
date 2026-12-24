// One approval as it was signed: the report, the mapping, every exception with its decision, every file with its fingerprint. Nothing here can be edited.
// Precedent: FloQast sign-off detail and DocuSign certificate of completion.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Drawer } from 'antd';
import { formatDateTime, formatNumber } from '../../lib/format';
import { download } from '../../lib/api';
import { DataTable } from '../../platform/DataTable';
import { Notice, Section, Status as Tag } from '../../ui/Page';
import { act } from '../cards/data';
import { Facts, Loadable } from '../clinical/shared';
import { errorText } from '../imports/data';
import type { Approval } from './data';

type Exc = Approval['approval']['exceptions'][number]; type File = Approval['approval']['files'][number];
export function ApprovalDrawer({ id, approval, label, onClose }: { id: string; approval: string; label: string; onClose: () => void }) {
  const query = useQuery({ queryKey: ['migration', id, 'approval', approval], queryFn: () => act<Approval>('get_migration_approval', { migration_id: id, approval_id: approval }) }); const { message } = App.useApp(); const a = query.data?.approval;
  const report = async () => { try { await download(`/api/migrations/${id}/reports/${a!.report_id}/pdf`); } catch (e) { void message.error(errorText(e)); } };
  return (
    <Drawer open title={`${label} approval`} size={820} onClose={onClose} destroyOnHidden extra={a?.report_id && <Button onClick={() => void report()}>Download report</Button>}>
      <Loadable query={query}>{({ approval: x }) => <>
        <Notice of={[!x.unchanged && { tone: 'bad', title: 'The report no longer matches what was signed' }, x.withdrawn_at && { tone: 'warn', title: `Withdrawn ${formatDateTime(x.withdrawn_at)}` }]} />
        <Facts columns={2} items={[{ label: 'Signed by', value: x.name }, { label: 'Date', value: formatDateTime(x.at) }, ...(x.wave ? [{ label: 'Wave', value: x.wave }] : []), { label: 'Report', value: `Report ${x.report}` }, { label: 'Field mapping', value: x.mapping ? `Version ${x.mapping.version}, ${x.mapping.author}${x.mapping.published_at ? `, ${formatDateTime(x.mapping.published_at)}` : ''}` : null }, ...(x.one_person ? [{ label: 'Reason one person holds two approvals', value: x.one_person }] : []), { label: 'Report fingerprint', value: <span className="im-print">{x.fingerprint}</span> }]} />
        <Section title={`Exceptions (${x.exceptions.length})`}><DataTable<Exc> rowKey={(e) => e.title} size="small" pagination={{ pageSize: 20, hideOnSinglePage: true }} opens={null} dataSource={x.exceptions} cards={['Decision', 'Decided by']} locale={{ emptyText: 'No exceptions' }} columns={[{ title: 'Exception', render: (_, e) => <><strong>{e.title}</strong>{e.critical && <> <Tag tone="bad">Critical</Tag></>}</> }, { title: 'Decision', render: (_, e) => e.decision ?? (e.state === 'open' ? 'Open' : 'Closed') }, { title: 'Decided by', render: (_, e) => [e.decided_by_name, e.decided_at ? formatDateTime(e.decided_at) : null].filter(Boolean).join(', ') }]} /></Section>
        <Section title={`Files (${x.files.length})`}><DataTable<File> rowKey={(f) => `${f.folder}/${f.name}/${f.version}/${f.sha256}`} size="small" pagination={{ pageSize: 20, hideOnSinglePage: true }} opens={null} dataSource={x.files} cards={['Version', 'Rows']} locale={{ emptyText: 'No files' }} columns={[{ title: 'File', render: (_, f) => <><strong>{f.name}</strong><div className="im-print">{f.sha256}</div></> }, { title: 'Version', dataIndex: 'version', align: 'right' }, { title: 'Rows', align: 'right', render: (_, f) => (f.rows === null ? '' : formatNumber(f.rows)) }]} /></Section>
      </>}</Loadable>
    </Drawer>
  );
}
