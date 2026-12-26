/* The document editor: a page to write on, a toolbar over it, and the margin with a card for every suggestion and comment beside its words.
   Precedents: Google Docs (suggestions, comments), Epic NoteWriter (sign and lock). The document never holds more than ids: who suggested
   something and why, and what a comment says, come from the records that `suggestions` and `comments` bring.
   On an upright tablet and a phone the margin has no room: a card opens under the page when its words are tapped, and a line counts them. */
import { EditorContent, useEditor, useEditorState, type Editor as Core } from '@tiptap/react';
import { BubbleMenu, FloatingMenu } from '@tiptap/react/menus';
import type { Extensions, JSONContent } from '@tiptap/core';
import { disableSuggestChanges, enableSuggestChanges, suggestChangesKey } from '@handlewithcare/prosemirror-suggest-changes';
import { Button, Dropdown, Input, Tooltip, type MenuProps } from 'antd';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSize } from '../size';
import { useCanDictate, useDictation } from '../../platform/dictation';
import { Icon, type IconName } from '../Icon';
import { bringIn, partAt, partExtensions, partsIn, type PartJSON } from './parts';
import { documentExtensions } from './schema';
import { accept, acceptAll, reject, rejectAll, suggestionIds, type SuggestionId } from './suggest';
import { SnippetKeys } from '../../platform/snippet-keys';
import '../../styles/document.css';

/** Who proposed a change and why. One made by AI needs its reason and its source: without both it never reaches the page. */
export interface SuggestionInfo { id: SuggestionId; by: string; ai?: boolean; /** Why, in a sentence. */ why?: string; /** The words it rests on, and where they stand. */ quote?: string; source?: { label: string; to: string }; part?: string; at?: string }
export interface CommentInfo { id: string; by: string; at: string; text: ReactNode; replies?: Array<{ id: string; by: string; at: string; text: ReactNode }>; mayResolve?: boolean }
/** A card beside a place on the page that is neither a suggestion in the words nor a comment: a change an AI draft proposes to a status, a row or a goal. The place carries `data-note="<key>"`. */
export interface NoteCard { key: string; part?: string; node: ReactNode }
/** A document made of parts (parts.ts): each belongs to a field of a record, with the page's own controls between them. */
export interface PartsKit { slot: Extensions; /** Parts typed here and not saved yet. */ mine: (key: string) => boolean; was?: (key: string) => string | undefined; onLineEnd?: (key: string) => boolean; insert?: NonNullable<MenuProps['items']>; ready?: (editor: Core) => void; /** The page after the records' own changes came in. */ brought?: (doc: JSONContent) => void }
export interface DocumentEditorProps {
  /** A page that is written, like a note or a care plan: with room, nothing stands over the words (a plus beside an empty line, tools over marked words). Without it the tools are one row, as in an email. */
  quiet?: boolean;
  parts?: PartsKit; notes?: NoteCard[]; /** What to do next: over the cards beside the page, and over the page on a small screen. */ about?: ReactNode; /** The rest about the document: beside the page while no card needs the place, else under it. */ rest?: ReactNode; /** Over the page: what waits for a decision. */ bar?: ReactNode;
  value: JSONContent; label: string; editable: boolean; /** Every change becomes a suggestion. */ suggesting?: boolean; lang?: string;
  onChange?: (doc: JSONContent) => void; onSettled?: (ids: SuggestionId[], taken: boolean) => void;
  /** Whose suggestions these are when this person writes, and where each new one is kept. */ me: string; onSuggested?: (info: SuggestionInfo) => void; onReason?: (id: SuggestionId, why: string) => Promise<void>;
  suggestions?: SuggestionInfo[]; comments?: CommentInfo[]; /** Saves a comment. Its place is already marked in the document with this id. */ onComment?: (words: string, quote: string, id: string, part: PartJSON | null) => Promise<void>; onReply?: (id: string, words: string) => Promise<void>; onResolve?: (id: string) => Promise<void>;
  /** At the right of the toolbar: saved, saving. */ state?: ReactNode; tools?: ReactNode; /** Over the words: the head of the paper. */ head?: ReactNode; /** Under the words: signatures. */ foot?: ReactNode;
}
type Card = { key: string; kind: 'note'; info: NoteCard } | { key: string; kind: 'suggestion'; id: SuggestionId; info: SuggestionInfo | null } | { key: string; kind: 'comment'; info: CommentInfo };
const GAP = 12;

const settle = (editor: Core, what: 'one' | 'all', taken: boolean, id?: SuggestionId) => {
  const run = what === 'all' ? (taken ? acceptAll : rejectAll) : taken ? accept(id!) : reject(id!);
  return run(editor.state, (tr) => editor.view.dispatch(tr));
};

const founded = (s: SuggestionInfo) => !s.ai || Boolean(s.why?.trim() && s.source);
/** What a suggestion does, in words, from the page itself. */
function whatItDoes(editor: Core, id: SuggestionId): string {
  let added = ''; let gone = '';
  editor.state.doc.descendants((node) => { for (const m of node.marks) if (String(m.attrs.id) === String(id)) { const words = node.isText ? node.text! : node.isBlock ? `${node.textContent} ` : ''; if (m.type.name === 'insertion') added += words; else if (m.type.name === 'deletion') gone += words; } });
  const short = (t: string) => { const w = t.replaceAll('\u200b', '').trim(); return w.length > 90 ? `${w.slice(0, 88).trimEnd()}…` : w; }; const a = short(added); const g = short(gone);
  return a && g ? `Replaces “${g}” with “${a}”` : a ? `Adds “${a}”` : g ? `Removes “${g}”` : 'Changes the format';
}

/** A tap on a button leaves the cursor in the field: on a phone the keyboard would close and the button move away before the tap lands. */
const stay = (e: React.MouseEvent) => { if ((e.target as HTMLElement).closest('button')) e.preventDefault(); };
/** A button of a formatting toolbar; without an icon it shows its first letter. */
export function Tool({ icon, label, on, off, run }: { icon?: IconName; label: string; on?: boolean; off?: boolean; run: () => void }) {
  return <Tooltip title={label}><button type="button" className="dc-tool" aria-label={label} aria-pressed={on} disabled={off} onMouseDown={(e) => e.preventDefault()} onClick={run}>{icon ? <Icon name={icon} /> : <b className={`dc-letter is-${label.toLowerCase()}`}>{label[0]}</b>}</button></Tooltip>;
}
/** The name of the plus beside a line, by which Alt and F10 brings it to any line. */
const PLUS = 'dcPlus';
/** The tools of a document. With room (`at` 'text') nothing stands over the words: an empty line offers a plus with what can be put in, marked words bring bold, italic, bullets and Comment.
 *  On a phone (`at` 'row') the same tools are one row over the keyboard. Alt and F10 reaches whichever is shown; undo and redo stand in both. */
function Toolbar({ editor, onComment, state, tools, parts, at }: { editor: Core; onComment?: () => void; state?: ReactNode; tools?: ReactNode; parts?: PartsKit; at: 'text' | 'row' }) {
  const s = useEditorState({ editor, selector: ({ editor: e }) => ({ bold: e.isActive('bold'), italic: e.isActive('italic'), bullet: e.isActive('bulletList'), number: e.isActive('orderedList'), table: e.isActive('table'), style: e.isActive('heading', { level: 2 }) ? 'Heading' : e.isActive('heading', { level: 3 }) ? 'Small heading' : 'Text', undo: e.can().undo(), redo: e.can().redo(), some: !e.state.selection.empty, line: Boolean(partAt(e.state)?.line), inside: !parts || Boolean(partAt(e.state)) }) });
  const c = () => editor.chain().focus(); const mayDictate = useCanDictate();
  const voice = useDictation((words) => { const before = editor.state.doc.textBetween(Math.max(0, editor.state.selection.from - 1), editor.state.selection.from); c().insertContent(`${before && !/\s/.test(before) ? ' ' : ''}${words}`).run(); });
  const styles = !parts && <Dropdown trigger={['click']} menu={{ items: [{ key: 't', label: 'Text', onClick: () => c().setParagraph().run() }, { key: 'h', label: 'Heading', onClick: () => c().setHeading({ level: 2 }).run() }, { key: 's', label: 'Small heading', onClick: () => c().setHeading({ level: 3 }).run() }] }}><button type="button" className="dc-tool dc-style">{s.style}<Icon name="down" size={12} /></button></Dropdown>;
  const marks = <><Tool label="Bold" on={s.bold} run={() => c().toggleBold().run()} /><Tool label="Italic" on={s.italic} run={() => c().toggleItalic().run()} /><Tool icon="list" label="Bullets" on={s.bullet} off={s.line} run={() => c().toggleBulletList().run()} /></>;
  const insert = (
    <Dropdown trigger={['click']} menu={{ items: [
      ...(parts?.insert?.length ? [...parts.insert, { type: 'divider' as const }] : []),
      { key: 'n', label: 'Numbered list', disabled: s.line || !s.inside, onClick: () => c().toggleOrderedList().run() }, { key: 'table', label: 'Table', disabled: s.table || s.line || !s.inside, onClick: () => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
      ...(s.table ? [{ key: 'row', label: 'Row below', onClick: () => c().addRowAfter().run() }, { key: 'col', label: 'Column to the right', onClick: () => c().addColumnAfter().run() }, { key: 'delrow', label: 'Delete row', onClick: () => c().deleteRow().run() }, { key: 'delcol', label: 'Delete column', onClick: () => c().deleteColumn().run() }] : []),
      ...(parts ? [] : [{ key: 'line', label: 'Line', onClick: () => c().setHorizontalRule().run() }]),
      ...(at === 'text' ? [{ type: 'divider' as const }, { key: 'undo', label: 'Undo', disabled: !s.undo, onClick: () => c().undo().run() }, { key: 'redo', label: 'Redo', disabled: !s.redo, onClick: () => c().redo().run() }] : []),
    ] }}><button type="button" className="dc-tool dc-style" aria-label="Insert" onMouseDown={(e) => e.preventDefault()}><Icon name="plus" />{at === 'row' && 'Insert'}</button></Dropdown>
  );
  const comment = onComment && <button type="button" className="dc-tool dc-style" disabled={!s.some} onMouseDown={(e) => e.preventDefault()} onClick={onComment}><Icon name="chat" />Comment</button>;
  const mic = mayDictate && <Tool icon="mic" label={voice.listening ? 'Stop dictating' : 'Dictate'} on={voice.listening} run={() => (voice.listening ? voice.stop() : void voice.start())} />;
  const steps = <><Tool icon="undo" label="Undo" off={!s.undo} run={() => c().undo().run()} /><Tool icon="refresh" label="Redo" off={!s.redo} run={() => c().redo().run()} /></>;
  const back = (e: React.KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); editor.commands.focus(); } };
  if (at === 'row') return <div className="dc-bar" role="toolbar" aria-label="Formatting">{styles}{marks}{insert}{mic}{comment}{steps}{tools}<span className="dc-state" role="status">{state}</span></div>;
  return (
    <>
      {state && <p className="dc-state is-line" role="status">{state}</p>}
      <BubbleMenu editor={editor} className="dc-menu" options={{ placement: 'top' }}><div role="toolbar" aria-label="Formatting" onMouseDown={stay} onKeyDown={back}>{styles}{marks}{comment}{steps}</div></BubbleMenu>
      <FloatingMenu editor={editor} pluginKey={PLUS} className="dc-menu is-plus" options={{ placement: 'left', offset: 4 }} shouldShow={({ editor: e, state }) => e.isEditable && e.isFocused && state.selection.empty && state.selection.$from.parent.isTextblock && state.selection.$from.parent.content.size === 0}><div role="toolbar" aria-label="Insert" onMouseDown={stay} onKeyDown={back}>{insert}{mic}{tools}</div></FloatingMenu>
    </>
  );
}

function SuggestionCard({ info, does, editable, mine, onSettle, onReason }: { info: SuggestionInfo | null; does: string; editable: boolean; mine: boolean; onSettle: (taken: boolean) => void; onReason?: (why: string) => Promise<void> }) {
  const [why, setWhy] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  // Nobody stands behind it: it can only be taken out.
  if (!info) return <><header><Icon name="warning" /><b>Author not recorded</b></header><p>{does}</p><p>This suggestion can’t be accepted, because its author isn’t recorded.</p>{editable && <div className="dc-do"><Button size="small" onClick={() => onSettle(false)}>Remove</Button></div>}</>;
  const keep = async () => { setBusy(true); try { await onReason!(why!.trim()); setWhy(null); } finally { setBusy(false); } };
  return (
    <>
      <header>{info.ai && <Icon name="ai" />}<b>{info.ai ? 'Suggested by AI' : info.by}</b><span>{info.part ?? info.at}</span></header>
      <p>{does}</p>
      {info.why && <p>{info.why}</p>}
      {mine && !info.why && onReason && (why === null ? <Button size="small" type="link" className="dc-why" onClick={() => setWhy('')}>Add a reason</Button> : <><Input.TextArea autoFocus autoSize={{ minRows: 2, maxRows: 5 }} value={why} onChange={(e) => setWhy(e.target.value)} maxLength={500} aria-label="Reason" /><div className="dc-do"><Button size="small" type="primary" loading={busy} disabled={!why.trim()} onClick={() => void keep()}>Save reason</Button><Button size="small" type="text" onClick={() => setWhy(null)}>Cancel</Button></div></>)}
      {(info.quote || info.source) && <p className="dc-quote">{info.quote && `“${info.quote}” `}{info.source && <a href={info.source.to}>{info.source.label}</a>}</p>}
      {editable && <div className="dc-do"><Button size="small" onClick={() => onSettle(true)}>Accept</Button><Button size="small" type="text" onClick={() => onSettle(false)}>Reject</Button></div>}
    </>
  );
}
function CommentCard({ info, onReply, onResolve }: { info: CommentInfo; onReply?: (words: string) => Promise<void>; onResolve?: () => Promise<void> }) {
  const [words, setWords] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<void>) => { setBusy(true); try { await work(); setWords(null); } finally { setBusy(false); } };
  return (
    <>
      <header className="is-comment"><Icon name="chat" /><b>{info.by}</b><span>{info.at}</span></header><p>{info.text}</p>
      {info.replies?.map((r) => <div key={r.id} className="dc-reply"><b>{r.by}</b> <span>{r.at}</span><p>{r.text}</p></div>)}
      {words !== null && <Input.TextArea autoFocus autoSize={{ minRows: 2, maxRows: 6 }} value={words} onChange={(e) => setWords(e.target.value)} maxLength={2000} aria-label="Reply" />}
      <div className="dc-do">
        {words !== null ? <><Button size="small" type="primary" loading={busy} disabled={!words.trim()} onClick={() => void run(() => onReply!(words.trim()))}>Send</Button><Button size="small" type="text" onClick={() => setWords(null)}>Cancel</Button></>
          : <>{onReply && <Button size="small" type="text" onClick={() => setWords('')}>Reply</Button>}{onResolve && info.mayResolve !== false && <Button size="small" type="text" loading={busy} onClick={() => void run(onResolve)}>Resolve</Button>}</>}
      </div>
    </>
  );
}

const extensionsFor = (slot: Extensions | undefined, on: { onLineEnd: (key: string) => boolean; newId: () => string; onRefused: () => void }) => [SnippetKeys, ...(slot ? partExtensions(slot) : documentExtensions()).map((e) => (e.name === 'parts' ? e.configure({ onLineEnd: on.onLineEnd }) : e.name === 'suggesting' ? e.configure({ newId: on.newId, onRefused: on.onRefused }) : e))];
const NONE: NoteCard[] = [];
export function DocumentEditor({ value, label, editable, suggesting = false, lang, onChange, onSettled, suggestions = [], comments = [], onComment, onReply, onResolve, state, tools, head, foot, me, onSuggested, onReason, parts, notes = NONE, about, rest, bar, quiet }: DocumentEditorProps) {
  // The margin needs room beside the page: by the window, and by the place the document stands in (a tab of a record is narrower).
  const size = useSize(); const root = useRef<HTMLDivElement>(null); const [narrow, setNarrow] = useState(false); const margin = (size === 'web' || size === 'tablet') && !narrow;
  useLayoutEffect(() => { const el = root.current; if (!el) return undefined; const see = new ResizeObserver(() => setNarrow(el.clientWidth < 860)); setNarrow(el.clientWidth < 860); see.observe(el); return () => see.disconnect(); }, []);
  const said = useRef(onChange); useEffect(() => { said.current = onChange; });
  const [notice, setNotice] = useState<string | null>(null); const [active, setActive] = useState<string | null>(null); const [at, setAt] = useState<string | null>(null); const [ids, setIds] = useState<SuggestionId[]>([]); const [draft, setDraft] = useState<{ from: number; to: number; quote: string; words: string; busy: boolean } | null>(null);
  // What this person suggests now is theirs from the first letter, and is handed over to be kept.
  const [own, setOwn] = useState<SuggestionInfo[]>([]); const made = useRef(new Map<string, SuggestionInfo>()); const told = useRef({ me, onSuggested, onSettled }); useEffect(() => { told.current = { me, onSuggested, onSettled }; });
  const known = useMemo(() => [...suggestions, ...own.filter((o) => !suggestions.some((s) => String(s.id) === String(o.id)))], [suggestions, own]);
  const kit = useRef(parts); useEffect(() => { kit.current = parts; });
  // eslint-disable-next-line react-hooks/refs -- read when a key is pressed, never while drawing
  const [extensions] = useState(() => extensionsFor(parts?.slot, { onLineEnd: (key) => kit.current?.onLineEnd?.(key) ?? false, newId: () => { const id = crypto.randomUUID(); made.current.set(id, { id, by: told.current.me }); return id; }, onRefused: () => setNotice('This change can’t be shown as a suggestion. Nothing was changed.') }));
  const editor = useEditor({
    extensions, content: value, editable, immediatelyRender: true,
    editorProps: { attributes: { class: 'dc-words', role: 'textbox', 'aria-multiline': 'true', 'aria-label': label, ...(lang ? { lang } : {}), spellcheck: 'true' } },
    onCreate: ({ editor: e }) => { setIds(suggestionIds(e.state.doc)); },
    onUpdate: ({ editor: e }) => {
      setNotice(null); const now = suggestionIds(e.state.doc); setIds(now);
      const fresh = now.flatMap((id) => { const info = made.current.get(String(id)); if (info) made.current.delete(String(id)); return info ? [info] : []; }); if (fresh.length) { setOwn((was) => [...was, ...fresh]); for (const f of fresh) told.current.onSuggested?.(f); } said.current?.(e.getJSON());
    },
  });
  useEffect(() => { kit.current?.ready?.(editor); kit.current?.brought?.(editor.getJSON()); }, [editor]);
  useEffect(() => { editor.setEditable(editable, false); }, [editor, editable]);
  // Moving the cursor into suggested or commented words opens their card and says it aloud, so that nobody needs a mouse to find it.
  useEffect(() => {
    const moved = () => {
      const { $from } = editor.state.selection; const marks = [...($from.nodeAfter?.marks ?? []), ...($from.nodeBefore?.marks ?? [])]; const s = marks.find((m) => ['insertion', 'deletion', 'modification'].includes(m.type.name)); const c = marks.find((m) => m.type.name === 'comment');
      setAt(s ? `s:${String(s.attrs.id)}` : c ? `c:${String(c.attrs.id)}` : null);
    };
    editor.on('selectionUpdate', moved); return () => { editor.off('selectionUpdate', moved); };
  }, [editor]);
  useEffect(() => { (suggesting ? enableSuggestChanges : disableSuggestChanges)(editor.state, (tr) => editor.view.dispatch(tr)); }, [editor, suggesting]);
  // A saved copy from outside (another person, a restored version) comes in only while this window does not write.
  useEffect(() => { if (!parts) return; const tr = bringIn(editor.state, value, parts.mine, parts.was); if (tr) { editor.view.dispatch(tr); setIds(suggestionIds(editor.state.doc)); parts.brought?.(editor.getJSON()); } // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, value]);
  useEffect(() => { if (!parts && !editable && JSON.stringify(editor.getJSON()) !== JSON.stringify(value)) { editor.commands.setContent(value, { emitUpdate: false }); setIds(suggestionIds(editor.state.doc)); } // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, editable, value]);

  // An AI proposal without a reason and a source is taken off the page before anyone sees it.
  useLayoutEffect(() => {
    const loose = suggestions.filter((s) => !founded(s) && ids.some((id) => String(id) === String(s.id))); if (!loose.length) return;
    for (const s of loose) settle(editor, 'one', false, s.id); setIds(suggestionIds(editor.state.doc)); told.current.onSettled?.(loose.map((s) => s.id), false);
  }, [editor, suggestions, ids]);

  const cards = useMemo<Card[]>(() => [
    ...ids.map((id): Card => ({ key: `s:${String(id)}`, kind: 'suggestion', id, info: known.find((s) => String(s.id) === String(id)) ?? null })),
    ...comments.map((c): Card => ({ key: `c:${c.id}`, kind: 'comment', info: c })), ...notes.map((n): Card => ({ key: `n:${n.key}`, kind: 'note', info: n })),
  ], [ids, known, comments, notes]);
  const paper = useRef<HTMLDivElement>(null); const column = useRef<HTMLDivElement>(null); const over = useRef<HTMLDivElement>(null); const [tops, setTops] = useState<Record<string, number>>({}); const [tall, setTall] = useState(0);
  const wordsOf = useCallback((key: string) => {
    const id = key.slice(2); if (key.startsWith('n:')) return [...(paper.current?.querySelectorAll<HTMLElement>(`[data-note="${CSS.escape(id)}"]`) ?? [])]; const all = [...(paper.current?.querySelectorAll<HTMLElement>(key.startsWith('c:') ? '[data-comment]' : '[data-suggestion]') ?? [])];
    return all.filter((el) => (key.startsWith('c:') ? el.dataset.comment === id : (() => { try { return String((JSON.parse(el.dataset.suggestion!) as { id: unknown }).id) === id; } catch { return false; } })()));
  }, []);
  // Each card beside its words; the open one exactly, the others pushed apart from it.
  const place = useCallback(() => {
    if (!margin || !paper.current || !column.current) return; const zero = column.current.getBoundingClientRect().top;
    const list = cards.map((c) => ({ key: c.key, want: (wordsOf(c.key)[0]?.getBoundingClientRect().top ?? zero) - zero, h: column.current!.querySelector<HTMLElement>(`[data-card="${CSS.escape(c.key)}"]`)?.offsetHeight ?? 90 })).sort((a, b) => a.want - b.want);
    const at = Math.max(0, list.findIndex((c) => c.key === active)); const top: Record<string, number> = {};
    if (list[at]) { top[list[at]!.key] = Math.max(0, list[at]!.want); for (let i = at + 1; i < list.length; i++) { const p = list[i - 1]!; top[list[i]!.key] = Math.max(list[i]!.want, top[p.key]! + p.h + GAP); } for (let i = at - 1; i >= 0; i--) { const n = list[i + 1]!; top[list[i]!.key] = Math.min(list[i]!.want, top[n.key]! - list[i]!.h - GAP); } }
    // The column's own part stands over the cards.
    const floor = over.current ? over.current.offsetHeight + 24 : 0; let min = floor; for (const c of list) { top[c.key] = Math.max(top[c.key]!, min); min = top[c.key]! + c.h + GAP; }
    setTops((was) => (JSON.stringify(was) === JSON.stringify(top) ? was : top)); setTall(Math.max(0, ...list.map((c) => top[c.key]! + c.h - (over.current?.offsetHeight ?? 0))));
  }, [cards, active, margin, wordsOf]);
  useLayoutEffect(() => { place(); });
  useEffect(() => { const see = new ResizeObserver(() => place()); if (paper.current) see.observe(paper.current); return () => see.disconnect(); }, [place]);
  useEffect(() => { for (const el of paper.current?.querySelectorAll('.is-open') ?? []) el.classList.remove('is-open'); if (active) for (const el of wordsOf(active)) el.classList.add('is-open'); }, [active, ids, wordsOf]);

  const tapped = (e: React.MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-comment], [data-suggestion], [data-note]'); if (!el) { setActive(null); return; } if (el.dataset.note) { setActive(`n:${el.dataset.note}`); return; }
    if (el.dataset.comment) { setActive(`c:${el.dataset.comment}`); return; } try { setActive(`s:${String((JSON.parse(el.dataset.suggestion!) as { id: unknown }).id)}`); } catch { /* not a suggestion of ours */ }
  };
  const settleOne = (id: SuggestionId, taken: boolean) => { if (settle(editor, 'one', taken, id)) { onSettled?.([id], taken); setActive(null); } };
  const settleAll = (taken: boolean) => { const all = ids; if (taken && cards.some((c) => c.kind === 'suggestion' && !c.info)) { setNotice('One suggestion has no author on record. Remove it first, then accept the others.'); return; } if (settle(editor, 'all', taken)) { onSettled?.(all, taken); setActive(null); } };
  // While the page is locked the browser keeps the selection, not the editor.
  const picked = useCallback((): { from: number; to: number } | null => {
    if (editable) { const { from, to } = editor.state.selection; return from === to ? null : { from, to }; }
    const g = window.getSelection(); if (!g || g.isCollapsed || !g.anchorNode || !g.focusNode || !editor.view.dom.contains(g.anchorNode) || !editor.view.dom.contains(g.focusNode)) return null;
    const a = editor.view.posAtDOM(g.anchorNode, g.anchorOffset); const b = editor.view.posAtDOM(g.focusNode, g.focusOffset); return a === b ? null : { from: Math.min(a, b), to: Math.max(a, b) };
  }, [editor, editable]);
  const startComment = () => {
    let at_ = picked(); if (!at_) return;
    // A comment is about words of one part.
    if (parts) { const $a = editor.state.doc.resolve(at_.from); if ($a.depth < 1 || $a.node(1).type.name !== 'part') return; at_ = { from: at_.from, to: Math.min(at_.to, $a.end(1)) }; }
    setMay(false); setDraft({ ...at_, quote: editor.state.doc.textBetween(at_.from, at_.to, ' ').slice(0, 300), words: '', busy: false });
  };
  const [may, setMay] = useState(false);
  useEffect(() => { if (editable || !onComment) return undefined; const look = () => setMay(Boolean(picked())); document.addEventListener('selectionchange', look); return () => document.removeEventListener('selectionchange', look); }, [editable, onComment, picked]);
  const saveComment = async () => {
    if (!draft || !onComment) return; setDraft({ ...draft, busy: true }); const id = crypto.randomUUID(); const mark = editor.schema.marks.comment!.create({ id });
    // A comment is about the words, it is not a change to them: it is never itself a suggestion, nor something to undo.
    const put = (on: boolean) => { const tr = editor.state.tr; if (on) tr.addMark(draft.from, draft.to, mark); else editor.state.doc.descendants((n, pos) => { if (n.isInline && mark.isInSet(n.marks)) tr.removeMark(pos, pos + n.nodeSize, mark); }); editor.view.dispatch(tr.setMeta(suggestChangesKey, { skip: true }).setMeta('addToHistory', false)); };
    put(true);
    try {
      const key = parts ? (editor.state.doc.resolve(draft.from).node(1).attrs.key as string) : null;
      await onComment(draft.words.trim(), draft.quote, id, key === null ? null : partsIn(editor.state.doc).find((x) => x.key === key)!); setDraft(null); setActive(`c:${id}`);
    } catch { put(false); setDraft({ ...draft, busy: false }); }
  };
  const draw = (c: Card) => (c.kind === 'note' ? c.info.node : c.kind === 'suggestion' ? <SuggestionCard info={c.info} does={whatItDoes(editor, c.id)} editable={editable} mine={c.info?.by === me && !c.info.ai} onSettle={(t) => settleOne(c.id, t)} onReason={onReason && (async (why) => { await onReason(c.id, why); setOwn((was) => was.map((o) => (o.id === c.id ? { ...o, why } : o))); })} /> : <CommentCard info={c.info} onReply={onReply && ((w) => onReply(c.info.id, w))} onResolve={onResolve && (() => onResolve(c.info.id))} />);
  // On a phone the card stands over the on-screen keyboard, not behind it, and the toolbar at the top of what is still seen.
  useEffect(() => {
    const seen = window.visualViewport; if (margin || !seen) return undefined;
    const lift = () => { root.current?.style.setProperty('--dc-lift', `${Math.max(0, Math.round(window.innerHeight - seen.height - seen.offsetTop))}px`); root.current?.style.setProperty('--dc-pan', `${Math.max(0, Math.round(seen.offsetTop))}px`); };
    lift(); seen.addEventListener('resize', lift); seen.addEventListener('scroll', lift); return () => { seen.removeEventListener('resize', lift); seen.removeEventListener('scroll', lift); };
  }, [margin]);
  const near = cards.find((c) => c.key === at);
  const aloud = !near || near.kind === 'note' ? '' : near.kind === 'comment' ? `Comment by ${near.info.by}. Press Alt and Enter to go to it.` : `Suggestion${near.info ? ` by ${near.info.ai ? 'AI' : near.info.by}` : ', author not recorded'}. ${whatItDoes(editor, near.id)}. Press Alt and Enter to go to it.`;
  const toCard = (key: string) => { setActive(key); requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(key)}"]`)?.focus()); };
  // Alt and F10 leads to the tools from any place in the text: to the row on a phone, else to the tools that show, else it brings the plus to the line the cursor is in.
  const toTools = () => {
    const bar = root.current?.querySelector<HTMLElement>('.dc-bar button'); if (bar) { bar.focus(); return; }
    const seen = () => [...document.querySelectorAll<HTMLElement>('.dc-menu button')].find((b) => b.getClientRects().length > 0 && getComputedStyle(b).visibility !== 'hidden');
    const now = seen(); if (now) { now.focus(); return; }
    editor.view.dispatch(editor.state.tr.setMeta(PLUS, 'show')); window.setTimeout(() => seen()?.focus(), 60);
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.altKey && e.key === 'Enter' && at) { e.preventDefault(); toCard(at); } else if (e.altKey && e.key === 'F10') { e.preventDefault(); toTools(); }
    else if (e.key === 'Escape' && !(e.target as HTMLElement).closest('.dc-words, textarea')) { e.preventDefault(); setActive(null); editor.commands.focus(); }
  };
  const open = cards.find((c) => c.key === active);
  return (
    <div ref={root} className={`dc${narrow ? ' is-narrow' : ''}${margin && (cards.length || about) ? ' has-margin' : ''}${parts ? ' is-parts' : ''}`} onKeyDown={keys}>
      <span className="ss-sr-only" role="status">{aloud}</span>
      {editable && <Toolbar editor={editor} onComment={onComment && startComment} state={state} tools={tools} parts={parts} at={quiet && size !== 'phone' ? 'text' : 'row'} />}
      {notice && <p className="dc-notice" role="alert"><Icon name="warning" />{notice}</p>}
      {draft && (
        <div className={margin ? 'dc-draft' : 'dc-draft dc-sheet'} onMouseDown={stay}><p className="dc-quote">“{draft.quote}”</p><Input.TextArea autoFocus autoSize={{ minRows: 2, maxRows: 6 }} value={draft.words} onChange={(e) => setDraft({ ...draft, words: e.target.value })} maxLength={2000} placeholder="Comment" aria-label="Comment" />
          <div className="dc-do"><Button type="primary" size="small" loading={draft.busy} disabled={!draft.words.trim()} onClick={() => void saveComment()}>Comment</Button><Button type="text" size="small" onClick={() => setDraft(null)}>Cancel</Button></div></div>
      )}
      {bar}
      {ids.length > 0 && (
        <div className="dc-count"><Icon name={known.some((k) => k.ai && ids.some((id) => String(id) === String(k.id))) ? 'ai' : 'edit'} /><b>{ids.length} {ids.length === 1 ? 'suggestion' : 'suggestions'}</b>{editable && <span className="dc-do"><Button size="small" type="text" onClick={() => settleAll(false)}>Reject all</Button><Button size="small" onClick={() => settleAll(true)}>Accept all</Button></span>}</div>
      )}
      {!margin && about && <div className="dc-first pg-side">{about}</div>}
      <div className="dc-cols">
        <div className="dc-paper" ref={paper} onClick={tapped}>{head}<EditorContent editor={editor} />{foot}{may && !draft && <Button className="dc-ask" icon={<Icon name="chat" />} onMouseDown={(e) => e.preventDefault()} onClick={startComment}>Comment</Button>}</div>
        {margin && (cards.length > 0 || about) && (
          <div className="dc-margin" ref={column} aria-label="Suggestions and comments">
            {about && <div className="dc-about pg-side" ref={over}>{about}{!cards.length && rest}</div>}
            <svg className="dc-spacer" width="1" height={tall} aria-hidden />
            {cards.map((c) => <Placed key={c.key} card={c.key} top={tops[c.key] ?? 0} open={active === c.key} onOpen={() => setActive(c.key)}>{draw(c)}</Placed>)}
          </div>
        )}
      </div>
      {rest && (!margin || cards.length > 0) && <div className="dc-under pg-side">{rest}</div>}
      {!margin && open && !draft && <div className="dc-sheet" onMouseDown={stay} role="dialog" tabIndex={-1} data-card={open.key} aria-label={open.kind === 'comment' ? 'Comment' : open.kind === 'note' ? open.info.part ?? 'Suggestion' : 'Suggestion'}><button type="button" className="dc-shut" aria-label="Close" onClick={() => setActive(null)}><Icon name="close" /></button>{draw(open)}</div>}
    </div>
  );
}

/** A card at its place in the margin. The place is measured, so it is set on the element and not in a stylesheet. */
function Placed({ card, top, open, onOpen, children }: { card: string; top: number; open: boolean; onOpen: () => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null); useLayoutEffect(() => { ref.current?.style.setProperty('--dc-top', `${top}px`); }, [top]);
  return <article ref={ref} data-card={card} tabIndex={-1} className={open ? 'is-open' : undefined} onClick={onOpen}>{children}</article>;
}
