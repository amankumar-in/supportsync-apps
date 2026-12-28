// How an access review stands, in the one line a phone row has under its number: when it started and whether it is signed. A computer has these as columns.
import { useQuery } from '@tanstack/react-query';
import { formatDate } from '../../lib/format';
import { listRecords } from '../../lib/records';
import { useSize } from '../../ui/size';

export function useReviewState(ids: string[]) {
  const phone = useSize() === 'phone';
  const q = useQuery({ queryKey: ['records', 'access_review', 'all'], enabled: phone && ids.length > 0, queryFn: () => listRecords('access_review', { pageSize: 200 }) });
  return (id: string) => {
    const r = phone ? q.data?.records.find((x) => x.id === id) : undefined; if (!r) return null;
    return `Started ${formatDate(r.started_on)}, ${r.signed_at ? `signed ${formatDate(r.signed_at)}` : 'not signed yet'}`;
  };
}
