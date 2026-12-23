// Coverage and balance in the member's key facts (MEMB-028). Money shows only to a person whose role shows member accounts.
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { agencyToday, formatDate, formatMoney } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { Facts } from '../../ui/Page';
import { useMemberHistory } from '../eligibility/data';
import { coverageIsCurrent } from '../eligibility/shared';

export function MemberCoverageFacts({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const history = useMemberHistory(member.id); const money = can('service_line.view') || can('billing.post');
  const account = useQuery({ queryKey: ['billing', 'member-account', member.id], queryFn: () => api<{ balance: number }>(`/api/billing/member-accounts/${member.id}`), enabled: money });
  const current = (history.data?.coverage ?? []).filter((c) => coverageIsCurrent(c, agencyToday()));
  const first = [...current].sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9))[0];
  const items: Array<[string, string]> = [];
  if (first) {
    items.push(['Coverage', first.payer_name ?? first.plan_name ?? 'Payer not named']);
    // Medi-Cal plans use the CIN as their member ID, which is already listed.
    if (first.member_number_text && first.member_number_text !== member.cin) items.push(['Plan member ID', first.member_number_text]);
    // Never checked is what the notice over the page says.
    if (first.last_verified_on) items.push(['Last checked', `${formatDate(first.last_verified_on)}${first.last_verified_result ? `, ${first.last_verified_result}` : ''}`]);
  } else if (history.data) items.push(['Coverage', 'None on file']);
  if (account.data && account.data.balance !== 0) items.push(['Member balance', formatMoney(account.data.balance)]);
  return items.length ? <Facts items={items} /> : null;
}
