// “Eligible (checked Dec 22, 2026)” beside a member, in the appointment form and on the member's page (ELIG-109). Precedent: the
// eligibility flag on an athenaOne appointment: a word and the day, leading to the answer.
import { Fragment } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { Status } from '../../ui/Page';

interface Mark { state: 'eligible' | 'not_eligible' | 'failed' | 'unverified'; on: string | null; check_id: string | null; /** Named when the member has more than one coverage. */ payer: string | null }
interface Marker extends Mark { covered: boolean; /** Other coverages that are not known to be active. */ others: Mark[] }
const WORDS = { eligible: ['good', 'Eligible'], not_eligible: ['bad', 'Not eligible'], failed: ['warn', 'Check failed'], unverified: ['warn', 'Eligibility unverified'] } as const;

/** `bannerSays`: the page also carries the coverage notice, which says "not checked" with the button to check. It is not said twice. */
export function EligibilityMarker({ memberId, bannerSays }: { memberId: string; bannerSays?: boolean }) {
  const { can } = useMeta();
  const q = useQuery({ queryKey: ['eligibility-marker', memberId], queryFn: () => act<Marker>('get_eligibility_marker', { member_id: memberId }), enabled: can('eligibility_check.view'), retry: false });
  if (!q.data) return null;
  // Under a member's head only a state to act on has a place; a good one needs none.
  const { others, covered, ...lead } = q.data;
  return <>{[lead, ...others].filter((m) => !(bannerSays && ((covered && m.state === 'unverified') || WORDS[m.state][0] === 'good'))).map((m) => {
    const [tone, word] = WORDS[m.state]; const text = m.payer ? `${m.payer}: ${word.charAt(0).toLowerCase()}${word.slice(1)}` : word;
    // Only the payer of the member's care is a warning in red; another payer's answer is a fact to know.
    return <Fragment key={m === lead ? 'lead' : `${m.payer}${m.check_id}`}><Link to={m.check_id ? `/o/eligibility_check/${m.check_id}` : `/eligibility?member=${memberId}`}><Status tone={m === lead ? tone : 'warn'}>{m.on ? `${text} (checked ${formatDate(m.on)})` : text}</Status></Link>{' '}</Fragment>;
  })}</>;
}
