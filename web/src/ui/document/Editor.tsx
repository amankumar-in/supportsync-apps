/* The document editor: a page to write on, a toolbar over it, and the margin with a card for every suggestion and comment beside its words.
   Precedents: Google Docs (suggestions, comments), Epic NoteWriter (sign and lock). The document never holds more than ids: who suggested
   something and why, and what a comment says, come from the records that `suggestions` and `comments` bring.
   On an upright tablet and a phone the margin has no room: a card opens under the page when its words are tapped, and a line counts them. */
import { EditorContent, useEditor, useEditorState, type Editor as Core } from '@tiptap/react';
import type { JSONContent } from '@tiptap/core';
import { disableSuggestChanges, enableSuggestChanges, suggestChangesKey } from '@handlewithcare/prosemirror-suggest-changes';
import { Button, Dropdown, Input, Tooltip } from 'antd';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSize } from '../size';
import { Icon, type IconName } from '../Icon';
import { documentExtensions } from './schema';
import { accept, acceptAll, reject, rejectAll, suggestionIds, type SuggestionId } from './suggest';
import '../../styles/document.css';

export interface SuggestionInfo { id: SuggestionId; by: string; ai?: boolean; /** Why, in a sentence. */ why?: string; /** The words it rests on, and where they stand. */ quote?: string; source?: { label: string; to: string }; part?: string; at?: string }
export interface CommentInfo { id: string; by: string; at: string; text: ReactNode; replies?: Array<{ id: string; by: string; at: string; text: ReactNode }>; mayResolve?: boolean }
export interface DocumentEditorProps {
  value: JSONContent; label: string; editable: boolean; /** Every change becomes a suggestion. */ suggesting?: boolean; lang?: string;
  onChange?: (doc: JSONContent) => void; onSettled?: (ids: SuggestionId[], taken: boolean) => void;
  suggestions?: SuggestionInfo[]; comments?: CommentInfo[]; /** Saves a comment and answers its id. */ onComment?: (words: string, quote: string) => Promise<string>; onReply?: (id: string, words: string) => Promise<void>; onResolve?: (id: string) => Promise<void>;
  /** At the right of the toolbar: saved, saving. */ state?: ReactNode; tools?: ReactNode; /** Over the words: the head of the paper. */ head?: ReactNode; /** Under the words: signatures. */ foot?: ReactNode;
}
type Card = { key: string; kind: 'suggestion'; info: SuggestionInfo } | { key: string; kind: 'comment'; info: CommentInfo };
const GAP = 12;

const settle = (editor: Core, what: 'one' | 'all', taken: boolean, id?: SuggestionId) => {
  const run = what === 'all' ? (taken ? acceptAll : rejectAll) : taken ? accept(id!) : reject(id!);
  return run(editor.state, (tr) => editor.view.dispatch(tr));
};

function Tool({ icon, label, on, off, run }: { icon?: IconName; label: string; on?: boolean; off?: boolean; run: () => void }) {
  return <Tooltip title={label}><button type="button" className="dc-tool" aria-label={label} aria-pressed={on} disabled={off} onMouseDown={(e) => e.preventDefault()} onClick={run}>{icon ? <Icon name={icon} /> : <b className={`dc-letter is-${label.toLowerCase()}`}>{label[0]}</b>}</button></Tooltip>;
}
function Toolbar({ editor, onComment, state, tools }: { editor: Core; onComment?: () => void; state?: ReactNode; tools?: ReactNode }) {
  const s = useEditorState({ editor, selector: ({ editor: e }) => ({ bold: e.isActive('bold'), italic: e.isActive('italic'), bullet: e.isActive('bulletList'), number: e.isActive('orderedList'), table: e.isActive('table'), style: e.isActive('heading', { level: 2 }) ? 'Heading' : e.isActive('heading', { level: 3 }) ? 'Small heading' : 'Text', undo: e.can().undo(), redo: e.can().redo(), some: !e.state.selection.empty }) });
  const c = () => editor.chain().focus();
  return (
    <div className="dc-bar" role="toolbar" aria-label="Formatting">
      <Dropdown trigger={['click']} menu={{ items: [{ key: 't', label: 'Text', onClick: () => c().setParagraph().run() }, { key: 'h', label: 'Heading', onClick: () => c().setHeading({ level: 2 }).run() }, { key: 's', label: 'Small heading', onClick: () => c().setHeading({ level: 3 }).run() }] }}><button type="button" className="dc-tool dc-style">{s.style}<Icon name="down" size={12} /></button></Dropdown>
      <Tool label="Bold" on={s.bold} run={() => c().toggleBold().run()} /><Tool label="Italic" on={s.italic} run={() => c().toggleItalic().run()} />
      <Tool icon="list" label="Bullets" on={s.bullet} run={() => c().toggleBulletList().run()} />
      <Dropdown trigger={['click']} menu={{ items: [
        { key: 'n', label: 'Numbered list', onClick: () => c().toggleOrderedList().run() }, { key: 'table', label: 'Table', disabled: s.table, onClick: () => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
        ...(s.table ? [{ key: 'row', label: 'Row below', onClick: () => c().addRowAfter().run() }, { key: 'col', label: 'Column to the right', onClick: () => c().addColumnAfter().run() }, { key: 'delrow', label: 'Delete row', onClick: () => c().deleteRow().run() }, { key: 'delcol', label: 'Delete column', onClick: () => c().deleteColumn().run() }] : []),
        { key: 'line', label: 'Line', onClick: () => c().setHorizontalRule().run() },
      ] }}><button type="button" className="dc-tool dc-style"><Icon name="plus" />Insert</button></Dropdown>
      {onComment && <button type="button" className="dc-tool dc-style" disabled={!s.some} onMouseDown={(e) => e.preventDefault()} onClick={onComment}><Icon name="chat" />Comment</button>}
      <Tool icon="undo" label="Undo" off={!s.undo} run={() => c().undo().run()} /><Tool icon="refresh" label="Redo" off={!s.redo} run={() => c().redo().run()} />
      {tools}<span className="dc-state" role="status">{state}</span>
    </div>
  );
}

function SuggestionCard({ info, editable, onSettle }: { info: SuggestionInfo; editable: boolean; onSettle: (taken: boolean) => void }) {
  return (
    <>
      <header>{info.ai && <Icon name="ai" />}<b>{info.ai ? 'Suggested by AI' : info.by}</b><span>{info.part ?? info.at}</span></header>
      {info.why && <p>{info.why}</p>}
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

export function DocumentEditor({ value, label, editable, suggesting = false, lang, onChange, onSettled, suggestions = [], comments = [], onComment, onReply, onResolve, state, tools, head, foot }: DocumentEditorProps) {
  const size = useSize(); const margin = size === 'web' || size === 'tablet';
  const said = useRef(onChange); useEffect(() => { said.current = onChange; });
  const [notice, setNotice] = useState<string | null>(null); const [active, setActive] = useState<string | null>(null); const [ids, setIds] = useState<SuggestionId[]>([]); const [draft, setDraft] = useState<{ from: number; to: number; quote: string; words: string; busy: boolean } | null>(null);
  const extensions = useMemo(() => documentExtensions().map((e) => (e.name === 'suggesting' ? e.configure({ onRefused: () => setNotice('This change can’t be shown as a suggestion. Nothing was changed.') }) : e)), []);
  const editor = useEditor({
    extensions, content: value, editable, immediatelyRender: true,
    editorProps: { attributes: { class: 'dc-words', role: 'textbox', 'aria-multiline': 'true', 'aria-label': label, ...(lang ? { lang } : {}), spellcheck: 'true' } },
    onCreate: ({ editor: e }) => setIds(suggestionIds(e.state.doc)),
    onUpdate: ({ editor: e }) => { setNotice(null); setIds(suggestionIds(e.state.doc)); said.current?.(e.getJSON()); },
  });
  useEffect(() => { editor.setEditable(editable, false); }, [editor, editable]);
  useEffect(() => { (suggesting ? enableSuggestChanges : disableSuggestChanges)(editor.state, (tr) => editor.view.dispatch(tr)); }, [editor, suggesting]);
  // A saved copy from outside (another person, a restored version) comes in only while this window does not write.
  useEffect(() => { if (!editable && JSON.stringify(editor.getJSON()) !== JSON.stringify(value)) { editor.commands.setContent(value, { emitUpdate: false }); setIds(suggestionIds(editor.state.doc)); } }, [editor, editable, value]);

  const cards = useMemo<Card[]>(() => [
    ...ids.map((id): Card => ({ key: `s:${String(id)}`, kind: 'suggestion', info: suggestions.find((s) => String(s.id) === String(id)) ?? { id, by: 'Suggestion' } })),
    ...comments.map((c): Card => ({ key: `c:${c.id}`, kind: 'comment', info: c })),
  ], [ids, suggestions, comments]);
  const paper = useRef<HTMLDivElement>(null); const column = useRef<HTMLDivElement>(null); const [tops, setTops] = useState<Record<string, number>>({}); const [tall, setTall] = useState(0);
  const wordsOf = useCallback((key: string) => {
    const id = key.slice(2); const all = [...(paper.current?.querySelectorAll<HTMLElement>(key.startsWith('c:') ? '[data-comment]' : '[data-suggestion]') ?? [])];
    return all.filter((el) => (key.startsWith('c:') ? el.dataset.comment === id : (() => { try { return String((JSON.parse(el.dataset.suggestion!) as { id: unknown }).id) === id; } catch { return false; } })()));
  }, []);
  // Each card beside its words; the open one exactly, the others pushed apart from it.
  const place = useCallback(() => {
    if (!margin || !paper.current || !column.current) return; const zero = column.current.getBoundingClientRect().top;
    const list = cards.map((c) => ({ key: c.key, want: (wordsOf(c.key)[0]?.getBoundingClientRect().top ?? zero) - zero, h: column.current!.querySelector<HTMLElement>(`[data-card="${CSS.escape(c.key)}"]`)?.offsetHeight ?? 90 })).sort((a, b) => a.want - b.want);
    const at = Math.max(0, list.findIndex((c) => c.key === active)); const top: Record<string, number> = {};
    if (list[at]) { top[list[at]!.key] = Math.max(0, list[at]!.want); for (let i = at + 1; i < list.length; i++) { const p = list[i - 1]!; top[list[i]!.key] = Math.max(list[i]!.want, top[p.key]! + p.h + GAP); } for (let i = at - 1; i >= 0; i--) { const n = list[i + 1]!; top[list[i]!.key] = Math.min(list[i]!.want, top[n.key]! - list[i]!.h - GAP); } }
    // Cards over the top edge move down with everything after them.
    const least = Math.min(0, ...Object.values(top)); if (least < 0) for (const k of Object.keys(top)) top[k]! -= least;
    setTops((was) => (JSON.stringify(was) === JSON.stringify(top) ? was : top)); setTall(Math.max(0, ...list.map((c) => top[c.key]! + c.h)));
  }, [cards, active, margin, wordsOf]);
  useLayoutEffect(() => { place(); });
  useEffect(() => { const see = new ResizeObserver(() => place()); if (paper.current) see.observe(paper.current); return () => see.disconnect(); }, [place]);
  useEffect(() => { for (const el of paper.current?.querySelectorAll('.is-open') ?? []) el.classList.remove('is-open'); if (active) for (const el of wordsOf(active)) el.classList.add('is-open'); }, [active, ids, wordsOf]);

  const tapped = (e: React.MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-comment], [data-suggestion]'); if (!el) { setActive(null); return; }
    if (el.dataset.comment) { setActive(`c:${el.dataset.comment}`); return; } try { setActive(`s:${String((JSON.parse(el.dataset.suggestion!) as { id: unknown }).id)}`); } catch { /* not a suggestion of ours */ }
  };
  const settleOne = (id: SuggestionId, taken: boolean) => { if (settle(editor, 'one', taken, id)) { onSettled?.([id], taken); setActive(null); } };
  const settleAll = (taken: boolean) => { const all = ids; if (settle(editor, 'all', taken)) { onSettled?.(all, taken); setActive(null); } };
  const startComment = () => { const { from, to } = editor.state.selection; if (from !== to) setDraft({ from, to, quote: editor.state.doc.textBetween(from, to, ' ').slice(0, 300), words: '', busy: false }); };
  const saveComment = async () => {
    if (!draft || !onComment) return; setDraft({ ...draft, busy: true });
    try {
      const id = await onComment(draft.words.trim(), draft.quote);
      // A comment is about the words, it is not a change to them: it is never itself a suggestion.
      editor.view.dispatch(editor.state.tr.addMark(draft.from, draft.to, editor.schema.marks.comment!.create({ id })).setMeta(suggestChangesKey, { skip: true })); setDraft(null); setActive(`c:${id}`);
    } catch { setDraft({ ...draft, busy: false }); }
  };
  const draw = (c: Card) => (c.kind === 'suggestion' ? <SuggestionCard info={c.info} editable={editable} onSettle={(t) => settleOne(c.info.id, t)} /> : <CommentCard info={c.info} onReply={onReply && ((w) => onReply(c.info.id, w))} onResolve={onResolve && (() => onResolve(c.info.id))} />);
  const open = cards.find((c) => c.key === active);
  return (
    <div className={`dc${margin && cards.length ? ' has-margin' : ''}`}>
      {editable && <Toolbar editor={editor} onComment={onComment && startComment} state={state} tools={tools} />}
      {notice && <p className="dc-notice" role="alert"><Icon name="warning" />{notice}</p>}
      {draft && (
        <div className="dc-draft"><p className="dc-quote">“{draft.quote}”</p><Input.TextArea autoFocus autoSize={{ minRows: 2, maxRows: 6 }} value={draft.words} onChange={(e) => setDraft({ ...draft, words: e.target.value })} maxLength={2000} placeholder="Comment" aria-label="Comment" />
          <div className="dc-do"><Button type="primary" size="small" loading={draft.busy} disabled={!draft.words.trim()} onClick={() => void saveComment()}>Comment</Button><Button type="text" size="small" onClick={() => setDraft(null)}>Cancel</Button></div></div>
      )}
      {ids.length > 0 && (
        <div className="dc-count"><Icon name="ai" /><b>{ids.length} {ids.length === 1 ? 'suggestion' : 'suggestions'}</b>{editable && <span className="dc-do"><Button size="small" type="text" onClick={() => settleAll(false)}>Reject all</Button><Button size="small" onClick={() => settleAll(true)}>Accept all</Button></span>}</div>
      )}
      <div className="dc-cols">
        <div className="dc-paper" ref={paper} onClick={tapped}>{head}<EditorContent editor={editor} />{foot}</div>
        {margin && cards.length > 0 && (
          <div className="dc-margin" ref={column} aria-label="Suggestions and comments">
            <svg className="dc-spacer" width="1" height={tall} aria-hidden />
            {cards.map((c) => <Placed key={c.key} card={c.key} top={tops[c.key] ?? 0} open={active === c.key} onOpen={() => setActive(c.key)}>{draw(c)}</Placed>)}
          </div>
        )}
      </div>
      {!margin && open && <div className="dc-sheet" role="dialog" aria-label={open.kind === 'comment' ? 'Comment' : 'Suggestion'}><button type="button" className="dc-shut" aria-label="Close" onClick={() => setActive(null)}><Icon name="close" /></button>{draw(open)}</div>}
    </div>
  );
}

/** A card at its place in the margin. The place is measured, so it is set on the element and not in a stylesheet. */
function Placed({ card, top, open, onOpen, children }: { card: string; top: number; open: boolean; onOpen: () => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null); useLayoutEffect(() => { ref.current?.style.setProperty('--dc-top', `${top}px`); }, [top]);
  return <article ref={ref} data-card={card} className={open ? 'is-open' : undefined} onClick={onOpen}>{children}</article>;
}
