/* What a document can hold: headings, text, lists, tables, and marks for suggestions and comments. The editor, the read view and
   the signed copy all use this one list, so a document looks the same wherever it is shown. */
import { Extension, Mark, mergeAttributes, type AnyExtension, type Extensions } from '@tiptap/core';
import Blockquote from '@tiptap/extension-blockquote';
import Document from '@tiptap/extension-document';
import { BulletList, ListItem, OrderedList } from '@tiptap/extension-list';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import StarterKit from '@tiptap/starter-kit';
import { deletion, insertion, modification, suggestChanges } from '@handlewithcare/prosemirror-suggest-changes';
import { asSuggestion, isOwn, isSuggesting, joinOwnBreak } from './suggest';
import type { MarkSpec } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';

/** A suggestion's id names its record (who proposed it, why, from which source), so the text carries no more than the id. */
const suggestion = (name: string, spec: MarkSpec, tag: string) => Mark.create({
  name, inclusive: false, excludes: String(spec.excludes),
  addAttributes() {
    const attrs = Object.fromEntries(Object.keys(spec.attrs ?? {}).map((key) => [key, { default: null, rendered: false }]));
    return attrs;
  },
  parseHTML() { return [{ tag: `${tag}[data-suggestion]`, getAttrs: (node) => { try { return JSON.parse((node as HTMLElement).dataset.suggestion!) as Record<string, unknown>; } catch { return false; } } }]; },
  renderHTML({ mark, HTMLAttributes }) { return [tag, mergeAttributes(HTMLAttributes, { class: `dc-${name}`, 'data-suggestion': JSON.stringify(mark.attrs) }), 0]; },
});

export const SuggestionMarks: AnyExtension[] = [suggestion('insertion', insertion, 'ins'), suggestion('deletion', deletion, 'del'), suggestion('modification', modification, 'span')];

/** Nodes whose blocks can be suggested whole (a new row, a removed item, a paragraph that becomes a heading) must allow the marks. */
const holds = <T extends { extend: (config: { marks: string }) => AnyExtension }>(node: T): AnyExtension => node.extend({ marks: 'insertion modification deletion' });

/** While suggesting, every change a person makes becomes a suggestion with its own id. */
export const Suggesting = Extension.create<{ newId: () => string; onRefused: () => void }>({
  name: 'suggesting',
  addOptions() { return { newId: () => crypto.randomUUID(), onRefused: () => undefined }; },
  priority: 1000,
  addKeyboardShortcuts() { const join = (forward: boolean) => () => joinOwnBreak(forward)(this.editor.state, (tr) => this.editor.view.dispatch(tr)); return { Backspace: join(false), Delete: join(true) }; },
  addProseMirrorPlugins() { return [suggestChanges()]; },
  dispatchTransaction({ transaction, next }) {
    const { state } = this.editor;
    if (!transaction.docChanged || !isSuggesting(state) || isOwn(transaction)) { next(transaction); return; }
    // A change that cannot be suggested is refused rather than made silently.
    let made; try { made = asSuggestion(transaction, state, this.options.newId()); } catch { this.options.onRefused(); return; }
    next(made);
    if (!made.getMeta('phoneJoin')) return;
    // The keyboard still holds the two lines and would put the caret back where it thinks it was: it starts afresh, with the caret at the join.
    const { view } = this.editor; const at = made.selection.from; const doc = made.doc;
    setTimeout(() => {
      if (view.isDestroyed || !view.state.doc.eq(doc)) return;
      view.dom.blur(); view.focus(); view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
    }, 20);
  },
});

/** A comment is a mark with an id; its words live in the record, never in the document. */
export const CommentMark = Mark.create({
  name: 'comment', inclusive: false, excludes: '',
  addAttributes() { return { id: { default: null, parseHTML: (el) => el.getAttribute('data-comment'), renderHTML: (a) => ({ 'data-comment': a.id as string }) } }; },
  parseHTML() { return [{ tag: 'mark[data-comment]' }]; },
  renderHTML({ HTMLAttributes }) { return ['mark', mergeAttributes(HTMLAttributes, { class: 'dc-comment' }), 0]; },
});

export const documentExtensions = (own: Extensions = []): Extensions => [
  StarterKit.configure({ document: false, blockquote: false, bulletList: false, orderedList: false, listItem: false, heading: { levels: [2, 3] }, codeBlock: false, code: false, link: { openOnClick: false, protocols: ['https', 'mailto', 'tel'] }, trailingNode: false }),
  ...[Document, Blockquote, BulletList, OrderedList, ListItem, Table.configure({ resizable: false }), TableRow, TableHeader, TableCell].map((n) => holds(n as never)),
  ...SuggestionMarks, CommentMark, Suggesting, ...own,
];

/** The same words with only the parts an email can hold: no headings, tables, suggestions or comments. */
export const messageExtensions = (placeholder = ''): Extensions => [
  StarterKit.configure({ heading: false, code: false, codeBlock: false, horizontalRule: false, trailingNode: false, link: { openOnClick: false, autolink: true, defaultProtocol: 'https', protocols: ['mailto', 'tel'], HTMLAttributes: { rel: 'noreferrer', target: '_blank' } } }),
  Placeholder.configure({ placeholder }),
];
