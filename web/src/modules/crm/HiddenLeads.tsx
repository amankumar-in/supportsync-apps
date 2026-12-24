// Someone without member access sees that leads about people exist, as a number from 11 up, never one of them.
import { useQuery } from '@tanstack/react-query';
import { formatNumber } from '../../lib/format';
import { act } from '../../lib/act';
import { useMeta } from '../../lib/meta';

export function HiddenLeads() {
  const { can } = useMeta(); const { data } = useQuery({ queryKey: ['hidden-leads'], enabled: !can('member.view'), queryFn: () => act<{ count: number | null }>('get_hidden_lead_count') });
  return data?.count ? <p className="ss-quiet">{formatNumber(data.count)} prospective member leads are visible only to intake staff.</p> : null;
}
