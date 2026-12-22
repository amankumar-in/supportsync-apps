import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { act } from '../cards/data';

export const ASSISTANT_MARK = 'Filled in by the assistant. Check it.';
/** The answers the assistant wrote on this record that nobody has changed since. `stamp` is the record's last change. */
export function useAssistantAnswers(recordType: 'note' | 'form_response' | 'plan_form', id: string | undefined, stamp?: string | null): Set<string> {
  const q = useQuery({ queryKey: ['assistant', 'answers', recordType, id, stamp ?? null], queryFn: () => act<{ fields: string[] }>('get_assistant_answers', { record_type: recordType, id }), enabled: Boolean(id), staleTime: 30_000, placeholderData: (before) => before });
  return useMemo(() => new Set(q.data?.fields ?? []), [q.data]);
}
