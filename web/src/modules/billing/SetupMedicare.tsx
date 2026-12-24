// Medicare: the enrollments of the agency and its practitioners, and which practitioner types may bill. How Medicare wants a service reported stands under Payer rules.
import { useQuery } from '@tanstack/react-query';
import { Skeleton } from 'antd';
import { billingPost } from './data';
import { RecordsCard } from './RecordsCard';
import { LoadError } from './shared';
import { SetupPage } from './setupShared';

export function SetupMedicare() {
  // The starting list of practitioner types is added once, before the lists load.
  const ready = useQuery({ queryKey: ['billing', 'medicare-starting-types'], queryFn: () => billingPost<{ ok: boolean }>('/medicare/starting-types'), staleTime: Infinity });
  return (
    <SetupPage title="Medicare">
      {ready.isPending ? <Skeleton active /> : ready.error ? <LoadError error={ready.error} onRetry={() => void ready.refetch()} title="Could not load the Medicare setup" /> : <>
        <RecordsCard object="medicare_enrollment" title="Enrollments" addText="Add enrollment" empty="No Medicare enrollments" columns={['scope', 'user_id', 'billing_provider_id', 'practitioner_type', 'npi', 'ptan', 'mac_name', 'effective_from', 'effective_to', 'status']} />
        <RecordsCard object="medicare_mac" title="Medicare contractors (MAC)" addText="Add contractor" empty="No Medicare contractors" columns={['name', 'state', 'counties', 'payer_identifier', 'receiver_id', 'effective_from', 'effective_to', 'status']} />
        <RecordsCard object="medicare_billing_type" title="Practitioner types that may bill" addText="Add type" empty="No practitioner types" columns={['practitioner_type', 'may_bill_from', 'may_bill_until', 'source', 'confirmed']} />
      </>}
    </SetupPage>
  );
}
