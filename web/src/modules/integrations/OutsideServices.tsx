// Which outside services may touch this agency's data, kept by SupportSync. Precedent: the subprocessor lists of Zoom and Twilio.
import { useQuery } from '@tanstack/react-query';
import { act } from '../../lib/act';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Status } from '../../ui/Page';
import '../../styles/integrations.css';

export interface Service { id: string; service: string; name: string; purpose: string; data: string[]; region: string | null; countries: string[]; in_california: boolean; agreement: string | null; approved: boolean; added: string }
const where = (s: Service) => (s.in_california ? [s.region, 'California only'] : [s.region, s.countries.join(', ')]).filter(Boolean).join(', ');
export function ServicesTable({ services, attached, loading, empty }: { services: Service[]; attached: string | null; loading: boolean; empty: string }) {
  return (
    <>
      <DataTable<Service> className="pg-rows" rowKey="id" opens={null} loading={loading} dataSource={services} pagination={false} cards={['Status', 'Data', 'Agreement', 'Region']} scroll={{ x: 'max-content' }} locale={{ emptyText: empty }} columns={[
        { title: 'Name', render: (_, s) => <><b>{s.name}</b><div className="l-quiet l-small l-any">{s.purpose}</div></> }, { title: 'Service', dataIndex: 'service' }, { title: 'Data', render: (_, s) => s.data.join(', ') }, { title: 'Region', render: (_, s) => where(s) },
        { title: 'Agreement', render: (_, s) => (s.agreement ? `Signed ${formatDate(s.agreement)}` : 'Not on file') }, { title: 'Status', render: (_, s) => <Status tone={s.approved ? 'good' : 'warn'}>{s.approved ? 'Approved' : 'Not approved'}</Status> }, { title: 'Added', render: (_, s) => formatDate(s.added) },
      ]} />
      {attached && <p className="ss-gap-top">Attached to your agreement on {formatDate(attached)}.</p>}
    </>
  );
}
export function OutsideServices() {
  const q = useQuery({ queryKey: ['outside-services'], queryFn: () => act<{ attached_on: string | null; services: Service[] }>('list_outside_services', {}) });
  return <ServicesTable services={q.data?.services ?? []} attached={q.data?.attached_on ?? null} loading={q.isLoading} empty={q.isError ? 'The list could not be loaded' : 'No outside services'} />;
}
