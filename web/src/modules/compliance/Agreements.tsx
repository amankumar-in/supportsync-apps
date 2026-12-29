// The agreements with SupportSync and the outside services behind the product. Precedent: the trust pages of Box and the vendor list of Vanta.
import { useQuery } from '@tanstack/react-query';
import { act } from '../../lib/act';
import { ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Notice, Section, Status } from '../../ui/Page';
import { ServicesTable, type Service } from '../integrations/OutsideServices';

interface Agreement { key: string; name: string; reference: string | null; signed_on: string | null; exhibits: string | null }
interface Data { practice: boolean; agreements: Agreement[]; attached_on: string | null; services: Service[] }

export function Agreements() {
  const q = useQuery({ queryKey: ['compliance', 'agreements'], queryFn: () => act<Data>('show_agreements', {}) }); const d = q.data; const said = q.error instanceof ApiError ? q.error.message : 'The list could not be loaded';
  const some = d?.agreements.some((a) => a.exhibits);
  return (
    <>
      <Notice of={[d?.practice && { tone: 'info', title: 'This is a demo or practice agency', why: 'It holds made-up records and needs no agreement.' }]} />
      <Section title="With SupportSync">
        <DataTable<Agreement> rowKey="key" loading={q.isLoading} dataSource={d?.agreements ?? []} opens={null} pagination={false} scroll={d?.practice ? undefined : { x: 'max-content' }} cards={['Signed', 'Reference']} locale={{ emptyText: said }} columns={[
          { title: 'Agreement', render: (_, a) => <strong>{a.name}</strong> }, ...(d?.practice ? [{ title: 'Signed', render: () => <Status tone="none">Not required</Status> }] : [{ title: 'Reference', render: (_: unknown, a: Agreement) => a.reference ?? 'Not recorded' }, { title: 'Signed', render: (_: unknown, a: Agreement) => (a.signed_on ? formatDate(a.signed_on) : <Status tone={a.key === 'part2' ? 'none' : 'warn'}>Not recorded</Status>) }]),
          ...(some ? [{ title: 'Exhibits', render: (_: unknown, a: Agreement) => a.exhibits }] : []),
        ]} />
      </Section>
      <Section title="Outside services" count={d?.services.length || undefined}><ServicesTable services={d?.services ?? []} attached={d?.attached_on ?? null} loading={q.isLoading} empty={q.isError ? said : 'No outside services'} /></Section>
    </>
  );
}
