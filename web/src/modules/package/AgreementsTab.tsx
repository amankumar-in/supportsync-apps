// The papers that this agency and SupportSync both signed, for the agency's administrator. Precedent: Stripe's documents page.
import { useQuery } from '@tanstack/react-query';
import { App, Button } from 'antd';
import { api, download } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Loadable } from '../clinical/shared';
import { errorText } from '../imports/data';

interface Agreement { key: string; name: string; number: string; signed_at: string }
export function AgreementsTab() {
  const { message } = App.useApp(); const query = useQuery({ queryKey: ['agreements'], queryFn: () => api<{ agreements: Agreement[] }>('/api/package/agreements') });
  const get = (a: Agreement) => void download(`/api/package/agreements/${a.key}`).catch((e: unknown) => message.error(errorText(e)));
  return (
    <Loadable query={query}>{(d) => <DataTable<Agreement> rowKey="key" pagination={false} opens={null} dataSource={d.agreements} cards={['Number', 'Signed']} locale={{ emptyText: 'No signed agreements' }} columns={[
      { title: 'Agreement', render: (_, a) => <strong>{a.name}</strong> }, { title: 'Number', dataIndex: 'number' }, { title: 'Signed', render: (_, a) => formatDate(a.signed_at) },
      { title: '', key: 'do', render: (_, a) => <Button size="small" aria-label={`Download the ${a.name}`} onClick={() => get(a)}>Download</Button> },
    ]} />}</Loadable>
  );
}
