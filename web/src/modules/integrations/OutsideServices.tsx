// Which outside services may touch this agency's data, kept by SupportSync. Precedent: the subprocessor lists of Zoom and Twilio.
import { useQuery } from '@tanstack/react-query';
import { act } from '../../lib/act';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Status } from '../../ui/Page';

interface Service { id: string; service: string; name: string; purpose: string; data: string[]; region: string | null; countries: string[]; agreement: string | null; approved: boolean; added: string }
export function OutsideServices() {
  const q = useQuery({ queryKey: ['outside-services'], queryFn: () => act<{ attached_on: string | null; services: Service[] }>('list_outside_services', {}) });
  return (
    <>
      <DataTable<Service> rowKey="id" opens={null} loading={q.isLoading} dataSource={q.data?.services ?? []} pagination={false} cards={['Status', 'Data', 'Agreement', 'Region']} scroll={{ x: 'max-content' }} locale={{ emptyText: q.isError ? 'The list could not be loaded' : 'No outside services' }} columns={[
        { title: 'Name', render: (_, s) => <><b>{s.name}</b><div className="ig-does">{s.purpose}</div></> }, { title: 'Service', dataIndex: 'service' }, { title: 'Data', render: (_, s) => s.data.join(', ') }, { title: 'Region', render: (_, s) => [s.region, s.countries.join(', ')].filter(Boolean).join(', ') },
        { title: 'Agreement', render: (_, s) => (s.agreement ? `Signed ${formatDate(s.agreement)}` : 'Not on file') }, { title: 'Status', render: (_, s) => <Status tone={s.approved ? 'good' : 'warn'}>{s.approved ? 'Approved' : 'Not approved'}</Status> }, { title: 'Added', render: (_, s) => formatDate(s.added) },
      ]} />
      {q.data?.attached_on && <p className="ss-gap-top">Attached to your agreement on {formatDate(q.data.attached_on)}.</p>}
    </>
  );
}
