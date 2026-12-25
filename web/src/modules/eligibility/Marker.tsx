// “Eligible (checked Dec 22, 2026)” beside a member, in the appointment form and on the member's page (ELIG-109). Precedent: the
// eligibility flag on an athenaOne appointment: a word and the day, leading to the answer.
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { Status } from '../../ui/Page';

interface Marker { state: 'eligible' | 'not_eligible' | 'failed' | 'unverified'; on: string | null; check_id: string | null; covered?: boolean }
const WORDS = { eligible: ['good', 'Eligible'], not_eligible: ['bad', 'Not eligible'], failed: ['warn', 'Check failed'], unverified: ['warn', 'Eligibility unverified'] } as const;

/** `bannerSays`: the page also carries the coverage notice, which says "not checked" with the button to check. It is not said twice. */
export function EligibilityMarker({ memberId, bannerSays }: { memberId: string; bannerSays?: boolean }) {
  const { can } = useMeta();
  const q = useQuery({ queryKey: ['eligibility-marker', memberId], queryFn: () => act<Marker>('get_eligibility_marker', { member_id: memberId }), enabled: can('eligibility_check.view'), retry: false });
  // Under a member's head only a bad state has a place; a good one needs none.
  if (!q.data || (bannerSays && ((q.data.state === 'unverified' && q.data.covered) || WORDS[q.data.state][0] === 'good'))) return null;
  const [tone, word] = WORDS[q.data.state];
  const tag = <Status tone={tone}>{q.data.on ? `${word} (checked ${formatDate(q.data.on)})` : word}</Status>;
  return <Link to={q.data.check_id ? `/o/eligibility_check/${q.data.check_id}` : `/eligibility?member=${memberId}`}>{tag}</Link>;
}
