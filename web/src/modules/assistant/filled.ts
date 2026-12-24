import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { act } from '../cards/data';
import type { Situation } from '../../ui/Page';

export const ASSISTANT_MARK = 'Filled in by the assistant. Check it.';
/** The answers the assistant wrote on this record that nobody has changed since. `stamp` is the record's last change. */
export function useAssistantAnswers(recordType: 'note' | 'form_response' | 'plan_form', id: string | undefined, stamp?: string | null): Set<string> {
  const q = useQuery({ queryKey: ['assistant', 'answers', recordType, id, stamp ?? null], queryFn: () => act<{ fields: string[] }>('get_assistant_answers', { record_type: recordType, id }), enabled: Boolean(id), staleTime: 30_000, placeholderData: (before) => before });
  return useMemo(() => new Set(q.data?.fields ?? []), [q.data]);
}
/** The banner of a record that holds words of the assistant which nobody has changed (TELE-213). It goes when the last of them is changed, or when the record is signed. */
export const proposedSituation = (n: number): Situation | false => n > 0 && { tone: 'info', title: 'AI draft, not reviewed', why: `The assistant filled in ${n === 1 ? '1 answer' : `${n} answers`}, marked below.` };
