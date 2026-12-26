// A code a payer or the state gave, with what it means in the table the agency loaded (ELIG-136, ELIG-150). The product ships no
// table for these: until one is loaded the meaning is not confirmed, and a code the table lacks is shown as received.
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';

interface Found { edition: string | null; codes: Array<{ code: string; description: string; ended: boolean }> }

export function CodeWords({ set, code }: { set: 'medi_cal_aid' | 'medi_cal_ohc'; code: string }) {
  const known = useQuery({ queryKey: ['code-words', set, code], queryFn: () => api<Found>(`/api/billing/code-sets/${set}/codes?q=${encodeURIComponent(code)}`), staleTime: 300_000 });
  const found = known.data?.codes.find((c) => c.code.toUpperCase() === code.toUpperCase());
  const words = !known.data ? '' : found ? `${found.description}${found.ended ? ' (ended)' : ''}` : known.data.edition ? 'Unrecognized code' : 'Meaning not confirmed';
  return <>{code}{words && <span className="elig-source l-quiet l-block"> {words}</span>}</>;
}
