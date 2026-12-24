// A saved snippet typed as #name and a space becomes its text, in any box a person of staff writes in: notes,
// messages, activity entries (SCRM-149). The snippets are the text phrases of notes. Precedent: HubSpot snippets.
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { act } from '../modules/cards/data';

let held: Array<{ shortcut: string; text: string }> = [];

/** The snippet just finished at the end of this text: where its "#name " starts, and what takes its place. */
export function snippetAt(before: string): { from: number; text: string } | null {
  const m = /(?:^|\s)#([a-z][a-z0-9_-]*)[ \u00a0]$/i.exec(before); if (!m) return null;
  const found = held.find((s) => s.shortcut === m[1]!.toLowerCase());
  return found ? { from: before.length - m[1]!.length - 2, text: `${found.text} ` } : null;
}

/** The words behind a snippet's name. */
export const wordsOfSnippet = (shortcut: string) => held.find((s) => s.shortcut === shortcut.toLowerCase())?.text;

export function useSnippets(on: boolean): void {
  const list = useQuery({ queryKey: ['text-phrases', 'snippets'], queryFn: () => act<{ phrases: Array<{ shortcut: string; body: string; text: string }> }>('list_text_phrases', {}), enabled: on, staleTime: 60_000 });
  useEffect(() => {
    if (!on) return;
    // One that needs a member's facts is filled in only in a note about that member.
    held = (list.data?.phrases ?? []).filter((p) => !p.text.includes('{{'));
    const typed = (e: Event) => {
      const box = e.target;
      // A note's own phrase box fills the member's facts in by itself.
      if (!(box instanceof HTMLTextAreaElement) || box.readOnly || box.closest('[data-phrases]')) return;
      const at = box.selectionStart; const found = snippetAt(box.value.slice(0, at)); if (!found) return;
      // Set past React's own record of the value, so that the form hears the change with this same keystroke.
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, box.value.slice(0, found.from) + found.text + box.value.slice(at));
      box.setSelectionRange(found.from + found.text.length, found.from + found.text.length);
    };
    document.addEventListener('input', typed, true);
    return () => document.removeEventListener('input', typed, true);
  }, [on, list.data]);
}
