/* A document made of parts: each piece of text belongs to a field of a record, and between the pieces stand the page's own controls (a status, a
   date, a menu). The words are edited like one page; which parts there are is decided by the records alone, so no key press, paste or undo can take
   a goal away or run two of them together. Precedent: Notion (properties in the text), Epic's problem-based charting. */
import { Extension, Node, mergeAttributes, type Extensions, type JSONContent } from '@tiptap/core';
import { Slice, Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { suggestChangesKey } from '@handlewithcare/prosemirror-suggest-changes';
import { documentExtensions } from './schema';

export type Look = 'own' | 'text' | 'title' | 'objective' | 'row';
const coarse = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
/** Changes to the parts themselves say so; every other change that would touch them is refused. */
const PARTS = 'parts';
export const PartNode = Node.create({
  name: 'part', content: 'block+', isolating: true, defining: true, marks: 'insertion modification deletion',
  // `line`: one paragraph and no more. `hint` stands in an empty part. `before` is written in front of it and is not part of the words.
  addAttributes() { return { key: { default: '' }, look: { default: 'text' }, line: { default: false }, hint: { default: '' }, before: { default: '' } }; },
  parseHTML() { return []; },
  renderHTML({ node, HTMLAttributes: _h }) { const a = node.attrs as { key: string; look: Look; before: string; hint: string }; return ['section', mergeAttributes({ class: `dc-part is-${a.look}`, 'data-part': a.key, ...(a.before ? { 'data-before': a.before } : {}), ...(a.hint ? { 'data-hint': a.hint } : {}) }), 0]; },
});

const partsOf = (doc: PMNode) => { const out: string[] = []; doc.forEach((n) => out.push(n.type.name === 'part' ? `p${n.attrs.key as string}` : `s${n.attrs.kind as string}:${n.attrs.id as string}`)); return out.join('|'); };
const wellFormed = (doc: PMNode) => { let ok = true; doc.forEach((n) => { if (n.type.name === 'part' && n.attrs.line && (n.childCount !== 1 || n.child(0).type.name !== 'paragraph')) ok = false; }); return ok; };
/** The part the cursor is in. */
export const partAt = (state: EditorState): { node: PMNode; from: number; key: string; line: boolean } | null => { const { $from } = state.selection; if ($from.depth < 1) return null; const node = $from.node(1); return node.type.name === 'part' ? { node, from: $from.before(1), key: node.attrs.key as string, line: Boolean(node.attrs.line) } : null; };

/** Takes the selected words out of every part they lie in; the parts stay. */
function clearAcross(state: EditorState): Transaction | null {
  const { from, to } = state.selection; const tr = state.tr; const cuts: Array<{ a: number; b: number; from: number; to: number }> = [];
  state.doc.forEach((n, pos) => { if (n.type.name !== 'part') return; const a = pos + 1; const b = pos + n.nodeSize - 1; const cut = { a, b, from: Math.max(from, a), to: Math.min(to, b) }; if (cut.from < cut.to) cuts.push(cut); });
  if (cuts.length < 2) return null;
  for (const c of cuts.reverse()) if (c.from <= c.a + 1 && c.to >= c.b - 1) tr.replaceWith(c.a, c.b, state.schema.nodes.paragraph!.create()); else tr.delete(c.from, c.to);
  return tr;
}

export const Parts = Extension.create<{ onLineEnd: (key: string) => boolean }>({
  name: 'parts', priority: 1100,
  addOptions() { return { onLineEnd: () => false }; },
  addProseMirrorPlugins() {
    const enter = (key: string) => this.options.onLineEnd(key);
    return [new Plugin({
      key: new PluginKey('parts'),
      // Under a finger a selection stays in the part it started in: the page moves up when the keyboard opens, and the finger would drag the selection
      // over the parts below. With a mouse it may span them.
      appendTransaction: (trs, _old, state) => {
        if (!coarse || !trs.some((t) => t.selectionSet) || state.selection.empty) return null; const { $anchor, $head } = state.selection; if ($anchor.depth < 1 || $anchor.node(1).type.name !== 'part' || $anchor.index(0) === $head.index(0)) return null;
        const edge = $head.pos > $anchor.pos ? $anchor.end(1) : $anchor.start(1); return state.tr.setSelection(TextSelection.between($anchor, state.doc.resolve(edge), $head.pos > $anchor.pos ? -1 : 1));
      },
      filterTransaction: (tr, state) => !tr.docChanged || Boolean(tr.getMeta(PARTS)) || (partsOf(tr.doc) === partsOf(state.doc) && wellFormed(tr.doc)),
      props: {
        // The hint of an empty part, and the parts that only a person of another role may write.
        decorations: (state) => { const out: Decoration[] = []; state.doc.forEach((n, pos) => { if (n.type.name === 'part' && !n.textContent.replaceAll('\u200b', '')) { const first = n.firstChild!; out.push(Decoration.node(pos + 1, pos + 1 + first.nodeSize, { class: 'is-empty', 'data-hint': n.attrs.hint as string })); } }); return DecorationSet.create(state.doc, out); },
        handleKeyDown: (view, e) => {
          const { state } = view; const part = partAt(state);
          if (e.key === 'Enter' && part?.line && !e.isComposing) { e.preventDefault(); if (!enter(part.key)) toNextPart(state, view.dispatch); return true; }
          if ((e.key === 'Backspace' || e.key === 'Delete') && !state.selection.empty) { const tr = clearAcross(state); if (tr) { e.preventDefault(); view.dispatch(tr.scrollIntoView()); return true; } }
          return false;
        },
        // Several paragraphs pasted into a line become one line.
        transformPasted: (slice, view) => { const part = partAt(view.state); if (!part?.line) return slice; const words: string[] = []; slice.content.descendants((n) => { if (n.isTextblock) words.push(n.textContent); return !n.isTextblock; }); const text = (words.length ? words : [slice.content.textBetween(0, slice.content.size, ' ')]).join(' ').replace(/\s+/g, ' ').trim(); return text ? new Slice(Fragment.from(view.state.schema.text(text)), 0, 0) : Slice.empty; },
      },
    })];
  },
});
function toNextPart(state: EditorState, dispatch: (tr: Transaction) => void) { const here = partAt(state); if (!here) return; let at = -1; state.doc.forEach((n, pos) => { if (at < 0 && pos > here.from && n.type.name === 'part') at = pos; }); if (at >= 0) dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(at + 1))).scrollIntoView()); }

export const partExtensions = (slot: Extensions, own: Extensions = []): Extensions => [
  ...documentExtensions().flatMap((e) => (e.name === 'doc' ? [e.extend({ content: '(part | slot)+' })] : e.name === 'starterKit' ? [e.configure({ ...(e.options as object), heading: false, horizontalRule: false, gapcursor: false })] : [e])),
  PartNode, ...slot, Parts, ...own,
];

export interface PartJSON { key: string; doc: JSONContent[] }
export const partsIn = (doc: PMNode): PartJSON[] => { const out: PartJSON[] = []; doc.forEach((n) => { if (n.type.name === 'part') out.push({ key: n.attrs.key as string, doc: (n.toJSON() as JSONContent).content ?? [] }); }); return out; };

/** Brings the page up to what the records say now. Parts this window has not saved yet keep the words typed here; `was` names the part a new record
 *  was typed in, so that typing goes on where it is. */
export function bringIn(state: EditorState, next: JSONContent, mine: (key: string) => boolean, was: (key: string) => string | undefined = () => undefined): Transaction | null {
  const target = state.schema.nodeFromJSON(next); const here = new Map<string, PMNode>(); state.doc.forEach((n) => { if (n.type.name === 'part') here.set(n.attrs.key as string, n); });
  const nodes: PMNode[] = []; target.forEach((n) => { const key = n.attrs.key as string; const old_ = n.type.name === 'part' ? was(key) : undefined; const own = n.type.name !== 'part' ? undefined : old_ && here.has(old_) ? here.get(old_) : mine(key) ? here.get(key) : undefined; nodes.push(own ? n.type.create(n.attrs, own.content) : n); });
  const old = state.doc; let first = 0; while (first < old.childCount && first < nodes.length && old.child(first).eq(nodes[first]!)) first += 1; if (first === old.childCount && first === nodes.length) return null;
  let tail = 0; while (tail < old.childCount - first && tail < nodes.length - first && old.child(old.childCount - 1 - tail).eq(nodes[nodes.length - 1 - tail]!)) tail += 1;
  let from = 0; for (let i = 0; i < first; i += 1) from += old.child(i).nodeSize; let to = from; for (let i = first; i < old.childCount - tail; i += 1) to += old.child(i).nodeSize;
  // The cursor stays in its part at its place, even when that part was drawn again.
  const part = partAt(state); const inside = part ? state.selection.from - part.from : 0;
  const tr = partsChange(state.tr.replaceWith(from, to, nodes.slice(first, nodes.length - tail)));
  if (part && part.from >= from && part.from < to) { let at = -1; tr.doc.forEach((n, pos) => { if (n.type.name === 'part' && (n.attrs.key === part.key || was(n.attrs.key as string) === part.key)) at = Math.min(pos + inside, pos + n.nodeSize - 1); }); if (at >= 0) tr.setSelection(TextSelection.near(tr.doc.resolve(at))); }
  return tr;
}
export const partsChange = (tr: Transaction): Transaction => tr.setMeta(PARTS, true).setMeta('preventUpdate', true).setMeta('addToHistory', false).setMeta(suggestChangesKey, { skip: true });
