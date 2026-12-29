// Booking opens over the page where the person is, never by going to another page first.
import { useEffect, useRef } from 'react';
import { CalHost, useCalHost } from './host';
import type { Draft } from './types';

function Start({ draft, onDone }: { draft: Partial<Draft>; onDone: () => void }) {
  const { newEntry, editorOpen } = useCalHost(); const begun = useRef(false); const was = useRef(false);
  useEffect(() => { if (!begun.current) { begun.current = true; newEntry(draft); } }, [draft, newEntry]);
  useEffect(() => { if (was.current && !editorOpen) onDone(); was.current = editorOpen; }, [editorOpen, onDone]);
  return null;
}
export function BookHere({ draft, onDone }: { draft: Partial<Draft>; onDone: () => void }) { return <CalHost><Start draft={draft} onDone={onDone} /></CalHost>; }
/** A visit with a member, opened on the choice of a time. */
export const visitDraft = (member: { id: unknown; _name?: unknown }, episodeId?: string) => ({ kind: 'appointment', _tab: 'find', member_id: member.id, episode_id: episodeId, _memberName: member._name }) as unknown as Partial<Draft>;
