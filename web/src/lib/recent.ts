// The records a person opened last, across the product and per record type.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { act } from './act';
import { useMeta } from './meta';
import { usePrivacy } from './privacy';

export interface Recent { object: string; label: string; id: string; name: string; seen_at: string }
export function useRecent(object: string | undefined, enabled: boolean, limit = 8) {
  const [initials] = usePrivacy();
  return useQuery({ queryKey: ['recent', object ?? '', limit, initials], enabled, queryFn: async () => (await act<{ records: Recent[] }>('list_recent_records', { object, limit, initials })).records });
}

/** Says that a record was opened, once each time its page opens. */
export function useSeen(object: string | undefined, id: string | undefined): void {
  const client = useQueryClient(); const support = Boolean(useMeta().meta.support);
  useEffect(() => { if (object && id && !support) void act('remember_record', { object, id }).then(() => client.invalidateQueries({ queryKey: ['recent'] })).catch(() => undefined); }, [object, id, client, support]);
}
