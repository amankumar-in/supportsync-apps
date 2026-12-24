// Text phrases on the page of a note: type a period and a name, choose it, and the text goes in. The same phrases as in every long answer (phrases.tsx).
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { Editor as Core } from '@tiptap/react';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { act } from '../../cards/data';
import { BLANK } from './expand';
import { fromPlain } from './note-doc';
import { phrasesKey, type PhraseList, type TextPhrase } from './phrases';

interface Typing { from: number; to: number; name: string }
interface Hooks { list: () => TextPhrase[]; show: (t: Typing | null) => void; key: (k: string) => boolean }
const typing = (view: EditorView): Typing | null => { const { $from, empty } = view.state.selection; if (!empty || !$from.parent.isTextblock) return null; const m = /(?:^|\s)\.([a-z][a-z0-9_-]{0,30})?$/i.exec($from.parent.textBetween(0, $from.parentOffset, '\n', '\ufffc')); if (!m) return null; const name = m[1] ?? ''; return { from: $from.pos - name.length - 1, to: $from.pos, name: name.toLowerCase() }; };
function put(view: EditorView, at: Typing, words: string, after = ''): void {
  const { state } = view; const [first = [], ...rest] = fromPlain(words).map((b) => b.content ?? []); const text = (c: typeof first) => c.map((t) => t.text ?? '').join(''); const line = state.doc.resolve(at.from).node(1); const one = Boolean(line.attrs.line);
  let tr = state.tr; if (!rest.length || one) tr = tr.insertText(`${words.replace(/\s*\n\s*/g, one ? ' ' : '\n')}${after}`, at.from, at.to);
  else { tr = tr.insertText(text(first), at.from, at.to); let pos = at.from + text(first).length; for (const r of rest) { tr = tr.split(pos); pos += 2; if (r.length) { tr = tr.insertText(text(r), pos); pos += text(r).length; } } tr = tr.setSelection(TextSelection.create(tr.doc, pos)); }
  view.dispatch(tr.scrollIntoView()); if (words.includes(BLANK)) toBlank(view, at.from);
}
/** Selects the next place to fill in, from a position on, and starts again at the top. False when there is none. */
function toBlank(view: EditorView, from: number): boolean {
  const spots: number[] = []; view.state.doc.descendants((n, pos) => { if (n.isText) for (let i = n.text!.indexOf(BLANK); i >= 0; i = n.text!.indexOf(BLANK, i + BLANK.length)) spots.push(pos + i); });
  const spot = spots.find((p) => p >= from) ?? spots[0]; if (spot === undefined) return false; view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, spot, spot + BLANK.length)).scrollIntoView()); return true;
}
const kit = (hooks: { current: Hooks }) => Extension.create({
  name: 'phrases', priority: 1200,
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey('phrases'), view: () => ({ update: (view) => hooks.current.show(view.editable && view.hasFocus() ? typing(view) : null) }),
      props: {
        handleTextInput: (view, _from, _to, text) => { if (text !== ' ') return false; const at = typing(view); const p = at && hooks.current.list().find((x) => x.shortcut === at.name); if (!p) return false; put(view, at, p.text, ' '); return true; },
        handleKeyDown: (view, e) => {
          if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key) || e.isComposing) return false;
          if (hooks.current.key(e.key) || (e.key === 'Tab' && !e.shiftKey && view.editable && toBlank(view, view.state.selection.to))) { e.preventDefault(); return true; } return false;
        },
      },
    })];
  },
});

/** The extension for the editor and the list that opens under the cursor. */
export function usePhraseKit(memberId: string | null | undefined, core: Core | null) {
  const q = useQuery({ queryKey: phrasesKey(memberId), queryFn: () => act<PhraseList>('list_text_phrases', { member_id: memberId }), enabled: Boolean(memberId), staleTime: 60_000 }); const phrases = useMemo(() => q.data?.phrases ?? [], [q.data]);
  const [at, setAt] = useState<Typing | null>(null); const [pick, setPick] = useState(0); const [shut, setShut] = useState(-1); const found = at && at.from !== shut ? phrases.filter((p) => p.shortcut.startsWith(at.name)).slice(0, 6) : [];
  const take = (p: TextPhrase | undefined) => { if (p && at && core && !core.isDestroyed) { put(core.view, at, p.text); core.view.focus(); } setAt(null); };
  const hooks = useRef<Hooks>({ list: () => [], show: () => undefined, key: () => false });
  useEffect(() => { hooks.current = { list: () => phrases, show: (t) => { setAt((was) => (JSON.stringify(was) === JSON.stringify(t) ? was : t)); if (!t) setShut(-1); }, key: (k) => { if (!found.length) return false; if (k === 'ArrowDown' || k === 'ArrowUp') setPick((n) => (n + (k === 'ArrowDown' ? 1 : -1) + found.length) % found.length); else if (k === 'Escape') setShut(at!.from); else take(found[Math.min(pick, found.length - 1)]); return true; } }; });
  // eslint-disable-next-line react-hooks/refs -- read when a key is pressed, never while drawing
  const [extension] = useState(() => kit(hooks)); const box = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => { const el = box.current; if (!el || !at || !core || core.isDestroyed) return; const c = core.view.coordsAtPos(at.from); const below = window.innerHeight - c.bottom > 240; el.style.setProperty('--nt-x', `${Math.max(12, Math.min(c.left, window.innerWidth - el.offsetWidth - 12))}px`); el.style.setProperty('--nt-y', `${below ? c.bottom + 6 : c.top - el.offsetHeight - 6}px`); });
  const list = found.length > 0 ? <ul ref={box} className="nt-phrases" role="listbox" aria-label="Text phrases">{found.map((p, i) => <li key={p.id} role="option" aria-selected={i === Math.min(pick, found.length - 1)} onMouseDown={(e) => { e.preventDefault(); take(p); }}><b>.{p.shortcut}</b><span>{p.text}</span></li>)}</ul> : null;
  return { extension, list };
}
