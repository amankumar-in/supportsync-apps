// Formatted text (bold, italic, underline, lists, links) for descriptions and messages.
// Stored as a small, safe subset of HTML. Anything outside that subset is removed when shown and
// again when saved, so pasted text from Word or a web page cannot carry scripts or styles.
import { restrictedHeader } from './restricted';
import { API_URL } from '../config';
import { BoldOutlined, ItalicOutlined, LinkOutlined, OrderedListOutlined, StrikethroughOutlined, UnderlineOutlined, UnorderedListOutlined, ClearOutlined, CheckSquareOutlined, FontSizeOutlined, PictureOutlined, TableOutlined } from '@ant-design/icons';
import { Button, Input, Popover, Space, Tooltip } from 'antd';
import { useEffect, useId, useRef, useState } from 'react';
import { findRecords } from './lookup';
import { snippetAt } from '../platform/snippets';

const ALLOWED = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'BR', 'P', 'DIV', 'UL', 'OL', 'LI', 'A', 'SPAN', 'BLOCKQUOTE', 'CODE', 'PRE', 'H3', 'H4', 'TABLE', 'TBODY', 'THEAD', 'TR', 'TD', 'TH', 'IMG']);
/** A mention is kept as the ID of a person or record; a record's name is filled in for each reader (TASK-009). */
const REF = /^(member|task|episode|referral|user):[0-9A-Za-z_-]{6,64}$/;
const DROP_WITH_CONTENT = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE', 'NOSCRIPT', 'SVG', 'MATH', 'HEAD', 'TITLE', 'META', 'LINK']);
const SAFE_URL = /^(https?:|mailto:|tel:)/i;
/** A screen of the app itself, never a route of the server or another site written without its scheme. */
const APP_PATH = /^\/(?!api\/|[/\\])/;

/** Keeps only the allowed tags, and on links only a safe address. Works in the browser. */
/** A saved snippet typed as #name in a formatted box goes in where it was typed (SCRM-149). */
function snippetTyped(): boolean {
  const caret = window.getSelection(); const node = caret?.anchorNode; if (!caret || node?.nodeType !== Node.TEXT_NODE) return false;
  const found = snippetAt((node.textContent ?? '').slice(0, caret.anchorOffset)); if (!found) return false;
  caret.setBaseAndExtent(node, found.from, node, caret.anchorOffset);
  // The box hears this as typing of its own, so it is saved like any other words.
  document.execCommand('insertText', false, found.text); return true;
}

export function sanitizeHtml(html: string | null | undefined): string {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const root = doc.body.firstElementChild;
  if (!root) return '';
  const clean = (node: Node): Node[] => {
    if (node.nodeType === Node.TEXT_NODE) return [doc.createTextNode(node.textContent ?? '')];
    if (node.nodeType !== Node.ELEMENT_NODE) return [];
    const el = node as Element;
    if (DROP_WITH_CONTENT.has(el.tagName)) return [];
    const children = Array.from(el.childNodes).flatMap(clean);
    if (!ALLOWED.has(el.tagName)) return children;
    const out = doc.createElement(el.tagName === 'STRIKE' ? 's' : el.tagName.toLowerCase());
    if (el.tagName === 'IMG') { const file = el.getAttribute('data-doc') ?? ''; if (!/^[0-9a-f-]{36}$/i.test(file)) return []; out.setAttribute('data-doc', file); out.setAttribute('alt', 'Image'); return [out]; }
    if (el.tagName === 'UL' && el.getAttribute('data-check')) out.setAttribute('data-check', 'list');
    if (el.tagName === 'LI' && el.getAttribute('data-done') === 'yes') out.setAttribute('data-done', 'yes');
    const ref = el.getAttribute('data-ref') ?? '';
    if ((el.tagName === 'A' || el.tagName === 'SPAN') && REF.test(ref)) {
      out.setAttribute('data-ref', ref);
      if (el.tagName === 'A') { out.setAttribute('contenteditable', 'false'); out.textContent = `@${ref.split(':')[0]}`; return [out]; }
    }
    if (el.tagName === 'A') {
      const href = (el.getAttribute('href') ?? '').trim();
      if (SAFE_URL.test(href)) { out.setAttribute('href', href); out.setAttribute('target', '_blank'); out.setAttribute('rel', 'noopener noreferrer nofollow'); }
      // A link to a screen opens here, also from inside the editor.
      else if (APP_PATH.test(href)) { out.setAttribute('href', href); out.setAttribute('contenteditable', 'false'); out.setAttribute('data-app', ''); }
    }
    for (const child of children) out.appendChild(child);
    return [out];
  };
  const wrapper = doc.createElement('div');
  for (const child of Array.from(root.childNodes).flatMap(clean)) wrapper.appendChild(child);
  return wrapper.innerHTML;
}

/** Plain text from formatted text (for previews, search and screen readers). */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(sanitizeHtml(html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h3|h4)>/gi, '\n')), 'text/html');
  return (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
}

/** Turns plain text with line breaks and web addresses into safe formatted text. */
export function textToHtml(text: string): string {
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return escape(text).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>').replace(/\n/g, '<br>');
}

/** Fills in what only this reader may see: the names of mentioned records and the pictures on file. */
function fill(root: HTMLElement | null) {
  if (!root) return;
  for (const link of Array.from(root.querySelectorAll<HTMLAnchorElement>('a[data-ref]'))) {
    const [object, id] = (link.getAttribute('data-ref') ?? '').split(':') as [string, string];
    link.setAttribute('href', `/o/${object}/${id}`);
    void findRecords(object, { ids: [id] }).then(({ options }) => { link.textContent = `@${options.find((o) => o.id === id)?.name ?? 'Restricted'}`; }, () => { link.textContent = '@Restricted'; });
  }
  for (const picture of Array.from(root.querySelectorAll<HTMLImageElement>('img[data-doc]:not([src])'))) {
    void fetch(`${API_URL}/api/documents/${picture.dataset.doc}/content`, { credentials: 'include', headers: restrictedHeader() }).then(async (r) => { if (r.ok) picture.src = URL.createObjectURL(await r.blob()); else picture.alt = 'Image not available'; });
  }
}

/** A link to a screen of the app changes the page without loading it again. */
function openInApp(e: React.MouseEvent) {
  const link = (e.target as HTMLElement).closest('a[data-app]');
  if (!link || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return false;
  e.preventDefault(); window.history.pushState(null, '', link.getAttribute('href')); window.dispatchEvent(new PopStateEvent('popstate'));
  return true;
}

/** Shows formatted text. */
export function RichTextView({ html, className }: { html: string | null | undefined; className?: string }) {
  const looksLikeHtml = /<[a-z][\s\S]*>/i.test(html ?? '');
  const safe = sanitizeHtml(looksLikeHtml ? html : textToHtml(html ?? ''));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => fill(ref.current), [safe]);
  return <div ref={ref} onClick={openInApp} className={`ss-richtext ${className ?? ''}`} dangerouslySetInnerHTML={{ __html: safe }} />;
}

/** A list that opens while typing: "@" and a name, or "." and the name of a phrase. What is chosen takes the place of what was typed. */
export interface Suggest { sign: '@' | '.' | '#'; options: Choice[]; /** Asks the server for more choices while the word is typed. */ find?: (word: string) => Promise<Choice[]> }
export interface Choice { key: string; label: string; more?: string; text: string; /** Put in as formatted text instead of the words. */ html?: string }
interface Typing { sign: Suggest['sign']; word: string; node: Text; from: number; to: number }
const SIGNS: Array<[Suggest['sign'], RegExp]> = [['@', /(?:^|[\s(])@([\p{L}\p{N}.' -]{0,40})$/u], ['.', /(?:^|\s)\.([a-z][a-z0-9_-]{0,30})$/i], ['#', /(?:^|\s)#([a-z][a-z0-9_-]{0,30})$/i]];
function typed(root: HTMLElement | null): Typing | null {
  const sel = window.getSelection(); const node = sel?.anchorNode; if (!root || !sel?.isCollapsed || !node || node.nodeType !== Node.TEXT_NODE || !root.contains(node)) return null;
  const before = (node.textContent ?? '').slice(0, sel.anchorOffset).replace(/\u00a0/g, ' ');
  for (const [sign, rule] of SIGNS) { const m = rule.exec(before); if (m) return { sign, word: m[1]!.toLowerCase(), node: node as Text, from: before.length - m[1]!.length - 1, to: before.length }; }
  return null;
}
function ToolButton({ title, icon, disabled, act }: { title: string; icon: React.ReactNode; disabled?: boolean; act: () => void }) {
  return <Tooltip title={title}><Button type="text" size="small" icon={icon} aria-label={title} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={act} /></Tooltip>;
}

/** What the full editor offers beyond a note: headings, checklist, code, table and pictures filed on the record. */
export interface FullTools { upload?: (file: File) => Promise<string> }
const MARKS: Array<[RegExp, 'b' | 'i' | 's' | 'code']> = [[/(?:^|\s)\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, 'b'], [/(?:^|\s)~~([^~\s](?:[^~]*[^~\s])?)~~$/, 's'], [/(?:^|\s)`([^`]+)`$/, 'code'], [/(?:^|\s)\*([^*\s](?:[^*]*[^*\s])?)\*$/, 'i'], [/(?:^|\s)_([^_\s](?:[^_]*[^_\s])?)_$/, 'i']];
const fits = (label: string, word: string) => { const l = label.toLowerCase(); return l.startsWith(word) || l.split(/\s+/).some((p) => p.startsWith(word)); };

/**
 * A small formatted-text editor. Toolbar buttons and the usual shortcuts (Ctrl or Cmd + B, I, U, K).
 * `value` and `onChange` carry sanitized HTML, so it works as an Ant Design form control.
 */
export function RichTextEditor({ value, onChange, placeholder, id, ariaLabel, minRows = 4, disabled, short, focus, suggest, onSubmit, full }: { full?: FullTools; /** Only the marks a note needs. */ short?: boolean; focus?: boolean; suggest?: Suggest[]; /** Ctrl or Cmd + Enter. */ onSubmit?: () => void; value?: string | null; onChange?: (html: string) => void; placeholder?: string; id?: string; ariaLabel?: string; minRows?: number; disabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef<string>('');
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkText, setLinkText] = useState('https://');
  const saved = useRef<Range | null>(null);
  const [empty, setEmpty] = useState(!value); const [at, setAt] = useState<Typing | null>(null); const [pick, setPick] = useState(0); const listId = useId();
  const source = at ? suggest?.find((s) => s.sign === at.sign) : undefined;
  const [more, setMore] = useState<{ word: string; options: Choice[] }>({ word: '', options: [] });
  const word = source?.find && at ? at.word.trim() : '';
  useEffect(() => {
    if (word.length < 2) return; const wait = setTimeout(() => void source!.find!(word).then((options) => setMore({ word, options })), 200); return () => clearTimeout(wait);
  }, [word]); // eslint-disable-line react-hooks/exhaustive-deps
  const found = at ? [...(source?.options ?? []).filter((o) => fits(o.label, at.word)).slice(0, 6), ...(more.word === word && word.length >= 2 ? more.options : [])] : [];
  const look = () => { if (!suggest?.length) return; const next = typed(ref.current); setAt((was) => (was && next && was.node === next.node && was.from === next.from && was.word === next.word ? was : next)); setPick(0); };
  const take = (o: (typeof found)[number] | undefined) => {
    const sel = window.getSelection(); if (!at || !o || !sel) return; ref.current?.focus();
    const range = document.createRange(); range.setStart(at.node, at.from); range.setEnd(at.node, Math.min(at.to, at.node.length)); sel.removeAllRanges(); sel.addRange(range);
    if (o.html) { document.execCommand('insertHTML', false, `${o.html}&nbsp;`); fill(ref.current); } else if (o.text.includes('\n')) document.execCommand('insertHTML', false, textToHtml(o.text)); else document.execCommand('insertText', false, `${o.text} `);
    setAt(null); emit();
  };
  useEffect(() => { if (focus) ref.current?.focus(); }, [focus]);

  // Only write into the editor when the value changed from outside, so typing never jumps the cursor.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const next = sanitizeHtml(value ?? '');
    if (next !== last.current) { el.innerHTML = next; last.current = next; setEmpty(!htmlToText(next)); fill(el); }
  }, [value]);

  const emit = () => {
    const el = ref.current;
    if (!el) return;
    const html = sanitizeHtml(el.innerHTML.replace(/\u200b/g, ''));
    last.current = html;
    setEmpty(!htmlToText(html) && !/<li/i.test(html));
    onChange?.(html);
  };
  const run = (command: string, arg?: string) => {
    ref.current?.focus();
    // execCommand is old but still the only built-in way to format inside contenteditable, and every
    // current browser supports these commands.
    document.execCommand(command, false, arg);
    emit();
  };
  /** The usual shorthand, as in the document editor: "- ", "1. ", "[] ", "# " and "> " at the start of a line; **bold**, *italic*, ~~struck~~ and `code` around words. */
  const shorthand = (): boolean => {
    const sel = window.getSelection(); const node = sel?.anchorNode; if (!sel?.isCollapsed || !node || node.nodeType !== Node.TEXT_NODE || !ref.current?.contains(node) || (node.parentElement?.closest('pre, code'))) return false;
    const before = (node.textContent ?? '').slice(0, sel.anchorOffset).replace(/\u00a0/g, ' '); const choose = (from: number, to: number) => { const r = document.createRange(); r.setStart(node, from); r.setEnd(node, to); sel.removeAllRanges(); sel.addRange(r); };
    const first = !node.previousSibling || (node.previousSibling as Element).tagName === 'BR'; const line = first && !node.parentElement?.closest('li') ? /^(-|\*|1\.|\[ ?\]|#{1,3}|>) $/.exec(before) : null;
    if (line) {
      const sign = line[1]!; if ((sign[0] === '#' || sign[0] === '[') && !full) return false;
      choose(0, before.length); document.execCommand('delete');
      if (sign === '-' || sign === '*') document.execCommand('insertUnorderedList'); else if (sign === '1.') document.execCommand('insertOrderedList'); else if (sign[0] === '[') checklist(); else document.execCommand('formatBlock', false, sign === '>' ? 'blockquote' : 'h3');
      return true;
    }
    for (const [rule, mark] of MARKS) {
      const m = rule.exec(before); if (!m) continue; const words = m[1]!; const from = before.length - m[0].length + (/^\s/.test(m[0]) ? 1 : 0);
      choose(from, before.length); const safe = words.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      // The next letter is typed outside the mark.
      document.execCommand('insertHTML', false, `<${mark}>${safe}</${mark}>\u200b`); const now = window.getSelection(); const at = now?.anchorNode; if (at?.parentElement?.closest(mark)) document.execCommand({ b: 'bold', i: 'italic', s: 'strikeThrough', code: 'removeFormat' }[mark]);
      return true;
    }
    return false;
  };
  /** The list the cursor stands in. */
  const listHere = () => { const node = window.getSelection()?.anchorNode; return (node instanceof Element ? node : node?.parentElement)?.closest('ul') ?? null; };
  const checklist = () => { run('insertUnorderedList'); listHere()?.setAttribute('data-check', 'list'); emit(); };
  const table = () => run('insertHTML', `<table><tbody>${'<tr><td><br></td><td><br></td></tr>'.repeat(2)}</tbody></table><p><br></p>`);
  const file = useRef<HTMLInputElement>(null);
  const picture = async (chosen: File | undefined) => {
    const sel = window.getSelection(); if (!chosen || !full?.upload) return;
    const doc = await full.upload(chosen); ref.current?.focus(); if (saved.current && sel) { sel.removeAllRanges(); sel.addRange(saved.current); }
    run('insertHTML', `<img data-doc="${doc}" alt="Image"><p><br></p>`); fill(ref.current);
  };
  const keepSelection = () => { const sel = window.getSelection(); saved.current = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null; };
  const addLink = () => {
    const url = linkText.trim();
    setLinkOpen(false);
    if (!SAFE_URL.test(url)) return;
    ref.current?.focus();
    const sel = window.getSelection();
    if (saved.current && sel) { sel.removeAllRanges(); sel.addRange(saved.current); }
    if (sel && sel.isCollapsed) document.execCommand('insertHTML', false, `<a href="${url.replace(/"/g, '&quot;')}">${url.replace(/</g, '&lt;')}</a>`);
    else document.execCommand('createLink', false, url);
    emit();
  };
  return (
    <div className={`ss-rte${disabled ? ' is-disabled' : ''}`}>
      <Space size={0} className="ss-rte-toolbar" wrap role="toolbar" aria-label="Formatting">
        <ToolButton title='Bold (Ctrl+B)' icon={<BoldOutlined />} disabled={disabled} act={() => run('bold')} />
        <ToolButton title='Italic (Ctrl+I)' icon={<ItalicOutlined />} disabled={disabled} act={() => run('italic')} />
        {!short && <ToolButton title='Underline (Ctrl+U)' icon={<UnderlineOutlined />} disabled={disabled} act={() => run('underline')} />}
        {!short && <ToolButton title='Strikethrough' icon={<StrikethroughOutlined />} disabled={disabled} act={() => run('strikeThrough')} />}
        <ToolButton title='Bulleted list' icon={<UnorderedListOutlined />} disabled={disabled} act={() => run('insertUnorderedList')} />
        <ToolButton title='Numbered list' icon={<OrderedListOutlined />} disabled={disabled} act={() => run('insertOrderedList')} />
        <Popover
          open={linkOpen} onOpenChange={(open) => { if (open) keepSelection(); setLinkOpen(open); }} trigger="click"
          content={<Space.Compact><Input autoFocus aria-label="Link address" value={linkText} onChange={(e) => setLinkText(e.target.value)} onPressEnter={addLink} className="ss-rte-link-input" /><Button type="primary" onClick={addLink}>Add</Button></Space.Compact>}
        >
          <Tooltip title="Link (Ctrl+K)"><Button type="text" size="small" icon={<LinkOutlined />} aria-label="Add a link" disabled={disabled} onMouseDown={(e) => e.preventDefault()} /></Tooltip>
        </Popover>
        {full && <>
          <ToolButton title="Heading" icon={<FontSizeOutlined />} disabled={disabled} act={() => run('formatBlock', 'h3')} />
          <ToolButton title="Checklist" icon={<CheckSquareOutlined />} disabled={disabled} act={checklist} />
          <ToolButton title="Code" icon={<span aria-hidden>{'</>'}</span>} disabled={disabled} act={() => run('formatBlock', 'pre')} />
          <ToolButton title="Table" icon={<TableOutlined />} disabled={disabled} act={table} />
          {full.upload && <ToolButton title="Image" icon={<PictureOutlined />} disabled={disabled} act={() => { keepSelection(); file.current?.click(); }} />}
          {full.upload && <input ref={file} type="file" accept="image/*" hidden aria-label="Image file" onChange={(e) => { void picture(e.target.files?.[0]); e.target.value = ''; }} />}
        </>}
        {!short && <ToolButton title='Remove formatting' icon={<ClearOutlined />} disabled={disabled} act={() => run('removeFormat')} />}
      </Space>
      <div
        ref={ref} id={id} role="textbox" aria-multiline="true" aria-label={ariaLabel ?? placeholder ?? 'Text'} tabIndex={0}
        contentEditable={!disabled} suppressContentEditableWarning data-placeholder={placeholder} data-empty={empty ? 'true' : undefined}
        className={`ss-rte-body ss-richtext ss-rte-rows-${Math.min(Math.max(minRows, 2), 10)}`}
        aria-controls={found.length ? listId : undefined} aria-activedescendant={found.length ? `${listId}-${pick}` : undefined}
        onInput={(e) => { if (snippetTyped()) return; const typing = (e.nativeEvent as InputEvent).inputType === 'insertText'; if (typing) shorthand(); emit(); look(); }} onKeyUp={(e) => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) look(); }} onBlur={() => { emit(); setAt(null); }}
        onKeyDown={(e) => {
          if (found.length && !e.nativeEvent.isComposing && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) {
            e.preventDefault(); e.stopPropagation(); if (e.key === 'Escape') setAt(null); else if (e.key === 'ArrowDown') setPick((pick + 1) % found.length); else if (e.key === 'ArrowUp') setPick((pick + found.length - 1) % found.length); else take(found[pick]);
            return;
          }
          if (!(e.metaKey || e.ctrlKey)) return;
          const key = e.key.toLowerCase();
          if (key === 'k') { e.preventDefault(); keepSelection(); setLinkOpen(true); }
          if (key === 'enter' && onSubmit) { e.preventDefault(); onSubmit(); }
        }}
        onClick={(e) => {
          if (openInApp(e)) return;
          // The box of a checklist line stands before its words.
          const line = (e.target as HTMLElement).closest('li'); if (!line?.parentElement?.hasAttribute('data-check') || disabled || e.clientX >= line.getBoundingClientRect().left) return;
          if (line.getAttribute('data-done')) line.removeAttribute('data-done'); else line.setAttribute('data-done', 'yes'); emit();
        }}
        onPaste={(e) => {
          // Paste keeps simple formatting only.
          const html = e.clipboardData.getData('text/html');
          const text = e.clipboardData.getData('text/plain');
          e.preventDefault();
          document.execCommand('insertHTML', false, html ? sanitizeHtml(html) : textToHtml(text));
          emit();
        }}
      />
      {found.length > 0 && (
        <ul className="ss-rte-pick" role="listbox" id={listId} aria-label={at!.sign === '@' ? 'People' : 'Text phrases'}>
          {found.map((o, i) => <li key={o.key} id={`${listId}-${i}`} role="option" aria-selected={i === pick} onMouseDown={(e) => { e.preventDefault(); take(o); }}><strong>{o.label}</strong>{o.more && <span>{o.more}</span>}</li>)}
        </ul>
      )}
    </div>
  );
}
