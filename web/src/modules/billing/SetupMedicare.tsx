// Medicare Part B setup: enrollments, who may bill directly, and each payer's coding rules.
import { useQuery } from '@tanstack/react-query';
import { billingPost } from './data';
import { RecordsCard } from './RecordsCard';

export function SetupMedicare({ readOnly }: { readOnly: boolean }) {
  // The starting list of practitioner types is added once, before the lists load.
  const ready = useQuery({ queryKey: ['billing', 'medicare-starting-types'], queryFn: () => billingPost<{ ok: boolean }>('/medicare/starting-types'), staleTime: Infinity });
  if (ready.isPending) return null;
  return (
    <div className="bl-stack">
      <RecordsCard object="medicare_enrollment" title="Medicare enrollments" addText="Add enrollment" empty="No Medicare enrollments" readOnly={readOnly} columns={['scope', 'user_id', 'billing_provider_id', 'practitioner_type', 'npi', 'ptan', 'mac_name', 'effective_from', 'effective_to', 'status']} />
      <RecordsCard object="payer_coding_rule" title="Payer coding rules" addText="Add rule" empty="No payer coding rules" readOnly={readOnly} columns={['payer_id', 'kind', 'place_of_service', 'modifiers', 'effective_from', 'effective_to', 'source']} />
      <RecordsCard object="medicare_billing_type" title="Medicare billing practitioner types" addText="Add type" empty="No practitioner types" readOnly={readOnly} columns={['practitioner_type', 'may_bill_from', 'may_bill_until', 'source', 'confirmed']} />
    </div>
  );
}
