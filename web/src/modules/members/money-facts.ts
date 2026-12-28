// Coverage and balance in the member's key facts (MEMB-028). Money shows only to a person whose role shows member accounts.
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { agencyToday, formatMoney } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { useMemberHistory } from '../eligibility/data';
import { coverageIsCurrent } from '../eligibility/shared';

/** The plan, its number and what the member owes, as facts beside the first place. */
export function useMoneyFacts(member: RecordRow): Array<[string, string]> {
  const { can } = useMeta(); const history = useMemberHistory(member.id); const money = can('service_line.view') || can('billing.post');
  const account = useQuery({ queryKey: ['billing', 'member-account', member.id], queryFn: () => api<{ balance: number }>(`/api/billing/member-accounts/${member.id}`), enabled: money });
  const current = (history.data?.coverage ?? []).filter((c) => coverageIsCurrent(c, agencyToday()));
  const first = [...current].sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9))[0];
  const items: Array<[string, string]> = [];
  if (first) {
    items.push(['Health plan', first.payer_name ?? first.plan_name ?? 'Payer not named']);
    // Medi-Cal plans use the CIN as their member ID, which is already listed.
    if (first.member_number_text && first.member_number_text !== member.cin) items.push(['Plan member ID', first.member_number_text]);
    // When coverage was last checked stands in the eligibility mark under the head ("Eligible, checked Dec 18"), and never checked in the notice: it is not said again here.
  } else if (history.data) items.push(['Health plan', 'None on file']);
  if (account.data && account.data.balance !== 0) items.push(['Owes', formatMoney(account.data.balance)]);
  return items;
}
