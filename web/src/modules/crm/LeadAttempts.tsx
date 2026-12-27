// Progress against the attempts the lead's program asks for, beside the lead (SCRM-082).
import { ApiError } from '../../lib/api';
import { LoadError } from '../clinical/shared';
import { useQuery } from '@tanstack/react-query';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { Facts, Side } from '../../ui/Page';
import { act } from '../../lib/act';

export function LeadAttempts({ lead }: { lead: RecordRow }) {
  const { can } = useMeta();
  const q = useQuery({ queryKey: ['lead-attempts', lead.id, lead.updated_at], enabled: can('lead.view') && Boolean(lead.program_id), queryFn: () => act<{ done: number; required: number | null; next_after: string | null }>('lead_outreach_progress', { lead_id: lead.id }) });
  if (q.error && !(q.error instanceof ApiError && q.error.status === 403)) return <Side title="Contact attempts"><LoadError error={q.error} onRetry={() => void q.refetch()} /></Side>;
  if (!q.data?.required) return null;
  return <Side title="Contact attempts"><Facts items={[['Made', `${q.data.done} of ${q.data.required}`], ...(q.data.next_after ? [['Next from', formatDate(q.data.next_after)] as [string, string]] : [])]} /></Side>;
}
