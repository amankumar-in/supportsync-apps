/* Suggestions that can always be taken back exactly. The library turns an edit into marks; for some changes to the structure (a
   paragraph into a list, a heading into text) its marks do not lead back to the same document. So every suggestion is checked
   before it is shown: accepted, it must give what the person typed, and rejected, what stood there before. When either fails, the
   blocks that changed are kept struck and the new ones stand beside them, which always works. */
import { isSuggestChangesEnabled, suggestChangesKey, transformToSuggestionTransaction } from '@handlewithcare/prosemirror-suggest-changes';
import { Fragment, type Mark, type Node, type Schema } from '@tiptap/pm/model';
import { EditorState, type Command, type Transaction } from '@tiptap/pm/state';

export type SuggestionId = string | number;
const KINDS = ['insertion', 'deletion', 'modification'];
/** The library holds a place with a zero-width space where a paragraph was split or joined. It never stays in the text. */
const HOLD = '\u200b';

export const isSuggestionMark = (mark: Mark) => KINDS.includes(mark.type.name);
export const suggestionIds = (doc: Node): SuggestionId[] => {
  const ids = new Set<SuggestionId>();
  doc.descendants((node) => { for (const mark of node.marks) if (isSuggestionMark(mark)) ids.add(mark.attrs.id as SuggestionId); });
  return [...ids];
};

interface Range { from: number; to: number }
/** Whether nothing but the edges of paragraphs, items and cells lies between two places. */
const touching = (doc: Node, from: number, to: number) => { let leaf = false; if (to > from) doc.nodesBetween(from, to, (node, pos) => { if (node.isLeaf && pos >= from && pos < to) leaf = true; }); return !leaf; };

/** Settles one suggestion, or all of them. The library's own commands also settle a neighbor's suggestion, take a space with a
 *  word, and fail at the end of a document, so the settling is ours; the marks are the library's. */
function settle(state: EditorState, taken: boolean, id?: SuggestionId): Transaction | null {
  const { doc } = state; const tr = state.tr;
  const goes = taken ? 'deletion' : 'insertion'; const out: Range[] = []; const changed: Array<{ pos: number; node: Node; mark: Mark }> = []; let found = false;
  doc.descendants((node, pos) => {
    const own = node.marks.filter((m) => isSuggestionMark(m) && (id === undefined || m.attrs.id === id));
    if (!own.length) return true;
    found = true;
    if (own.some((m) => m.type.name === goes)) {
      const mark = own.find((m) => m.type.name === goes)!; const last = out.at(-1) as (Range & { id?: unknown }) | undefined;
      // A split or joined paragraph is one suggestion on both sides of the edge: taken out in one piece, so the halves join.
      if (last && last.id === mark.attrs.id && node.isInline && touching(doc, last.to, pos)) last.to = pos + node.nodeSize; else out.push({ from: pos, to: pos + node.nodeSize, id: mark.attrs.id } as Range);
      return false;
    }
    for (const mark of own) changed.push({ pos, node, mark });
    return true;
  });
  if (!found) return null;
  for (const { pos, node, mark } of changed) {
    if (node.isInline) tr.removeMark(pos, pos + node.nodeSize, mark); else tr.removeNodeMark(pos, mark);
    if (taken || mark.type.name !== 'modification') continue;
    const { type, attrName, previousValue } = mark.attrs as { type: string; attrName: string | null; previousValue: unknown };
    const now = tr.doc.nodeAt(pos)!;
    if (type === 'nodeType') tr.setNodeMarkup(pos, node.type.schema.nodes[String(previousValue)], node.attrs, now.marks);
    else if (type === 'attr' && attrName) tr.setNodeAttribute(pos, attrName, previousValue);
    else if (type === 'mark') { const was = mark.attrs.newValue as object | null; if (was) tr.removeMark(pos, pos + node.nodeSize, node.type.schema.markFromJSON(was)); if (previousValue) tr.addMark(pos, pos + node.nodeSize, node.type.schema.markFromJSON(previousValue)); }
  }
  for (const { from, to } of out.reverse()) tr.delete(from, to);
  const holds: number[] = [];
  tr.doc.descendants((node, pos) => { if (node.isText && !node.marks.some(isSuggestionMark)) for (let i = node.text!.indexOf(HOLD); i >= 0; i = node.text!.indexOf(HOLD, i + 1)) holds.push(pos + i); });
  for (const at of holds.reverse()) tr.delete(at, at + 1);
  return tr.setMeta(suggestChangesKey, { skip: true });
}
const command = (taken: boolean, id?: SuggestionId): Command => (state, dispatch) => { const tr = settle(state, taken, id); if (tr) dispatch?.(tr); return Boolean(tr); };
export const accept = (id: SuggestionId): Command => command(true, id);
export const reject = (id: SuggestionId): Command => command(false, id);
export const acceptAll: Command = command(true);
export const rejectAll: Command = command(false);

const bare = (doc: Node): EditorState => EditorState.create({ doc, schema: doc.type.schema });
/** The document as it reads once every suggestion is accepted, or rejected. */
const settled = (doc: Node, taken: boolean) => settle(bare(doc), taken)?.doc ?? doc;
export const ifAccepted = (doc: Node) => settled(doc, true);
export const ifRejected = (doc: Node) => settled(doc, false);

/** One block as it reads once its suggestions are accepted, or nothing when they take it away. */
const settledBlock = (block: Node): Node | null => { const type = block.type.schema.topNodeType; const alone = ifAccepted(type.create(null, block)); return alone.childCount === 1 ? alone.child(0) : null; };

function changedPart(old: Node, target: Node): { old: Node; target: Node; base: number } {
  if (old.type.name !== 'doc' || !['part', 'slot'].includes(old.firstChild?.type.name ?? '') || old.childCount !== target.childCount) return { old, target, base: 0 };
  let at = -1; let pos = 0; let base = 0; for (let i = 0; i < old.childCount; i += 1) { if (!old.child(i).eq(target.child(i))) { if (at >= 0) throw new Error('Only one part can be changed at a time'); at = i; base = pos + 1; } pos += old.child(i).nodeSize; }
  return at < 0 ? { old, target, base: 0 } : { old: old.child(at), target: target.child(at), base };
}

/** The changed blocks struck, the new ones beside them, under one id. */
function asWholeBlocks(state: EditorState, wanted: Node, id: SuggestionId): Transaction {
  // Only the blocks this change touched: the suggestions in all the others stay as they are.
  // In a document made of parts (parts.ts) the parts themselves never change, only the blocks in one of them.
  const { old, target, base } = changedPart(state.doc, wanted); const { insertion, deletion } = marksOf(old.type.schema);
  let first = 0; while (first < old.childCount && first < target.childCount && old.child(first).eq(target.child(first))) first += 1;
  let tail = 0; while (tail < old.childCount - first && tail < target.childCount - first && old.child(old.childCount - 1 - tail).eq(target.child(target.childCount - 1 - tail))) tail += 1;
  let from = base; for (let i = 0; i < first; i += 1) from += old.child(i).nodeSize;
  const kept: Node[] = []; let to = from;
  for (let i = first; i < old.childCount - tail; i += 1) {
    const block = old.child(i); to += block.nodeSize;
    // A block that was itself only suggested is replaced, not struck: rejecting must not bring it back.
    if (!block.marks.some((m) => m.type.name === 'insertion')) kept.push(block.mark(deletion.create({ id }).addToSet(block.marks.filter((m) => !isSuggestionMark(m)))));
  }
  const fresh: Node[] = []; for (let i = first; i < target.childCount - tail; i += 1) { const block = settledBlock(target.child(i)); if (block) fresh.push(block.mark([insertion.create({ id })])); }
  return state.tr.replaceWith(from, to, Fragment.from([...kept, ...fresh]));
}
const marksOf = (schema: Schema) => ({ insertion: schema.marks.insertion!, deletion: schema.marks.deletion! });

const reads = (doc: Node) => JSON.stringify(doc.toJSON()).replaceAll(HOLD, '');
function leadsBack(made: Node, before: Node, wanted: Node): boolean {
  try { return reads(ifAccepted(made)) === reads(ifAccepted(wanted)) && reads(ifRejected(made)) === reads(ifRejected(before)); } catch { return false; }
}

/** A line break that was only suggested, taken back with Backspace (at the start of the second line) or Delete (at the end of the first):
 *  the two lines are one again. The library would hold on to its invisible mark and suggest the change of a change. */
export const joinOwnBreak = (forward: boolean): Command => (state, dispatch) => {
  const { $from, empty } = state.selection; if (!empty || !$from.parent.isTextblock || !isSuggesting(state)) return false;
  const here = $from.parent.textContent; const beside = forward ? here.slice($from.parentOffset) : here.slice(0, $from.parentOffset); if (beside.replaceAll(HOLD, '')) return false;
  let from = -1; let to = -1;
  if (forward) { const end = $from.end(); state.doc.nodesBetween(end, state.doc.content.size, (n, pos) => { if (to < 0 && n.isTextblock && pos >= end) to = pos + 1; return to < 0; }); from = end; }
  else { const start = $from.start(); state.doc.nodesBetween(0, start - 1, (n, pos) => { if (n.isTextblock && pos + n.nodeSize < start) from = pos + n.nodeSize - 1; return !n.isTextblock; }); to = start; }
  if (from < 0 || to < 0) return false;
  // Never across the edge of a part: what stands there belongs to another record.
  if ($from.depth > 0 && $from.node(1).type.name === 'part' && (from < $from.before(1) || to > $from.after(1))) return false;
  while (from > 0 && state.doc.textBetween(from - 1, from) === HOLD) from -= 1; while (state.doc.textBetween(to, Math.min(to + 1, state.doc.content.size)) === HOLD) to += 1;
  let tr: Transaction; try { tr = state.tr.delete(from, to); if (reads(ifRejected(tr.doc)) !== reads(ifRejected(state.doc))) return false; } catch { return false; }
  dispatch?.(tr.setMeta(suggestChangesKey, { skip: true }).scrollIntoView()); return true;
};

/** A phone's keyboard sends no Backspace key: it takes away the letter beside the caret, and at a suggested line break that is the
 *  invisible mark. What the person meant is the break, so the break goes. */
function meantBreak(tr: Transaction, state: EditorState): Transaction | null {
  const was = state.doc.textContent; const is = tr.doc.textContent;
  if (is.length >= was.length || was.replaceAll(HOLD, '') !== is.replaceAll(HOLD, '') || state.doc.childCount !== tr.doc.childCount) return null;
  const at = state.doc.content.findDiffStart(tr.doc.content); if (at === null) return null;
  let joined: Transaction | null = null; joinOwnBreak(at >= state.selection.from)(state, (t) => { joined = t.setMeta('phoneJoin', true); }); return joined;
}

/** The transaction a person made, as a suggestion. */
export function asSuggestion(tr: Transaction, state: EditorState, id: SuggestionId): Transaction {
  const joined = meantBreak(tr, state); if (joined) return joined;
  // Taking back what was itself only suggested leaves the document as it was: it needs no new suggestion.
  try { if (reads(ifRejected(tr.doc)) === reads(ifRejected(state.doc))) return tr; } catch { /* decided below */ }
  let made: Transaction | null = null;
  try { made = transformToSuggestionTransaction(tr, state, () => id); } catch { made = null; }
  if (made && leadsBack(made.doc, state.doc, tr.doc)) return made;
  const whole = asWholeBlocks(state, tr.doc, id);
  if (!leadsBack(whole.doc, state.doc, tr.doc)) throw new Error('This change cannot be suggested');
  return whole;
}

/** Undo, redo, accept and reject pass through as they are. */
export const isOwn = (tr: Transaction) => Boolean(tr.getMeta('history$')) || Boolean(tr.getMeta('collab$')) || 'skip' in ((tr.getMeta(suggestChangesKey) as object | undefined) ?? {});
export const isSuggesting = (state: EditorState) => isSuggestChangesEnabled(state);
