// What changed in the API and how long a version keeps working. The words come from the server, which also sends them to other systems.
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Section, Status } from '../../ui/Page';
import type { Api } from './data';

const KIND: Record<string, string> = { added: 'Added', changed: 'Changed', deprecated: 'Ends soon', removed: 'Removed' };
export const Versions = ({ api }: { api: Api }) => (
  <div className="dv-read">
    <Section title="Versions"><DataTable<Api['versions'][number]> className="pg-rows" rowKey="version" opens={null} pagination={false} dataSource={api.versions} cards={['Status']} columns={[{ title: 'Version', key: 'v', render: (_, v) => <b>{v.version}</b> }, { title: 'Since', key: 'f', width: 160, render: (_, v) => formatDate(v.from) }, { title: 'Status', key: 's', width: 240, render: (_, v) => (v.ends ? <Status tone="warn">Ends {formatDate(v.ends)}</Status> : <Status tone="good">Current</Status>) }]} /></Section>
    <Section title="Changes"><DataTable<Api['changes'][number]> className="pg-rows" rowKey={(c) => `${c.date}${c.what}`} opens={null} pagination={false} dataSource={api.changes} cards={['Type', 'Date']} columns={[{ title: 'Change', dataIndex: 'what' }, { title: 'Type', key: 'k', width: 110, render: (_, c) => KIND[c.kind] ?? c.kind }, { title: 'Version', dataIndex: 'version', width: 90 }, { title: 'Date', key: 'd', width: 140, render: (_, c) => formatDate(c.date) }]} /></Section>
    <Section title="When a version changes">{api.policy.map((p) => <p key={p}>{p}</p>)}</Section>
  </div>
);
