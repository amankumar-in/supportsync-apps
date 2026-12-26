// The same flag on the charge and on the claim: a grant counts or pays for a service that the health plan is billed for.
import { Link } from 'react-router';
import { useMeta } from '../../../lib/meta';
import type { Situation } from '../../../ui/Page';
import { fundingPaths, useFunding, type FlagList } from './data';

export function useFundingFlag(of: { service?: string; claim?: string }): Situation | null {
  const { can } = useMeta(); const [key, id] = of.service ? ['service', of.service] : ['claim', of.claim]; const f = useFunding<FlagList>(['flags', key, id], `/flags?status=all&${key}=${id}`, can('funding_flag.view') && Boolean(id)).data?.flags.find((x) => ['open', 'proposed', 'approved'].includes(x.status));
  if (!f) return null; const link = <Link className="ant-btn ant-btn-default ant-btn-sm" to={`${fundingPaths.flags}&flag=${f.id}`}>Review</Link>;
  if (f.status === 'approved') return { tone: 'bad', title: 'Void this claim: the grant pays for the service', why: `Two people approved this for ${f.grant_name}.`, action: link };
  return { tone: f.level === 'review' ? 'bad' : 'warn', title: 'This service may be paid twice', why: `${f.grant_name} ${f.allocation_kind === 'charged_to' ? 'pays for it' : 'counts it'} too.${f.status === 'proposed' ? ' An outcome is pending second approval.' : ''}`, action: link };
}
