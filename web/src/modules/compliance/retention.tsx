// What a retention period is counted from and where it comes from, in one column of the schedule, so that neither is cut off or left out.
import { useQuery } from '@tanstack/react-query';
import { listRecords } from '../../lib/records';
import { useSize } from '../../ui/size';

export function useRetentionBasis(ids: string[]) {
  const phone = useSize() === 'phone';
  const q = useQuery({ queryKey: ['records', 'retention_rule', 'all'], enabled: ids.length > 0, queryFn: () => listRecords('retention_rule', { pageSize: 200 }) });
  return (id: string) => {
    const r = q.data?.records.find((x) => x.id === id); if (!r) return null;
    return (
      <span className="cp-stack">
        {phone && <span>Kept {String(r.period ?? '').replace(/^Permanently$/, 'permanently')}</span>}
        <span>{String(r.counted_from ?? '')}</span>{Boolean(r.requirement_source) && <small>{String(r.requirement_source)}</small>}
      </span>
    );
  };
}
