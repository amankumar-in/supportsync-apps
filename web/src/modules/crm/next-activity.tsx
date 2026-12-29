// What is planned next on each row of a list, and what is late (precedent: "Next activity" of HubSpot and Pipedrive).
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { act } from '../../lib/act';
import { formatDate } from '../../lib/format';
import { Status } from '../../ui/Page';

interface Facts { next: { subject: string; on: string | null; overdue: boolean } | null; stale: boolean; quiet_days: number; late?: boolean }

function useNext(object: string, ids: string[]) {
  const { data } = useQuery({ queryKey: ['board-facts', object, ids], enabled: ids.length > 0, placeholderData: keepPreviousData, queryFn: () => act<{ cards: Record<string, Facts> }>('get_board_facts', { object, record_ids: ids }) });
  // The row already says who or what it is, so the step does not say it again.
  const short = (subject: string, name?: string) => (name ? subject.replace(`: ${name}`, '') : subject).replace(/ with [^,]+, lead [A-Z]+-\d+$/, '');
  return (id: string, name?: string) => {
    const f = data?.cards[id]; if (!f) return null;
    if (f.late) return <Status tone="bad">First response is late</Status>;
    if (f.next) return <span className="crm-next">{short(f.next.subject, name)}{f.next.on && <small className={f.next.overdue ? 'is-late' : undefined}>{f.next.overdue ? 'Due ' : ''}{formatDate(f.next.on)}</small>}</span>;
    return f.stale ? <Status tone="warn">No activity for {f.quiet_days} days</Status> : <span className="ss-empty">—</span>;
  };
}
export const useLeadNext = (ids: string[]) => useNext('lead', ids);
export const useDealNext = (ids: string[]) => useNext('opportunity', ids);
