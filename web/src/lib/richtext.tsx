// Formatted text (bold, italic, underline, lists, links) for descriptions and messages.
// Stored as a small, safe subset of HTML. Anything outside that subset is removed when shown and
// again when saved, so pasted text from Word or a web page cannot carry scripts or styles.
import { BoldOutlined, ItalicOutlined, LinkOutlined, OrderedListOutlined, StrikethroughOutlined, UnderlineOutlined, UnorderedListOutlined, ClearOutlined } from '@ant-design/icons';
import { Button, Input, Popover, Space, Tooltip } from 'antd';
import { useEffect, useRef, useState } from 'react';

const ALLOWED = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'BR', 'P', 'DIV', 'UL', 'OL', 'LI', 'A', 'SPAN', 'BLOCKQUOTE', 'CODE', 'PRE', 'H3', 'H4']);
const DROP_WITH_CONTENT = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE', 'NOSCRIPT', 'SVG', 'MATH', 'HEAD', 'TITLE', 'META', 'LINK']);
const SAFE_URL = /^(https?:|mailto:|tel:)/i;

/** Keeps only the allowed tags, and on links only a safe address. Works in the browser. */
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
    if (el.tagName === 'A') {
      const href = (el.getAttribute('href') ?? '').trim();
      if (SAFE_URL.test(href)) { out.setAttribute('href', href); out.setAttribute('target', '_blank'); out.setAttribute('rel', 'noopener noreferrer nofollow'); }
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

/** Shows formatted text. */
export function RichTextView({ html, className }: { html: string | null | undefined; className?: string }) {
  const looksLikeHtml = /<[a-z][\s\S]*>/i.test(html ?? '');
  const safe = sanitizeHtml(looksLikeHtml ? html : textToHtml(html ?? ''));
  return <div className={`ss-richtext ${className ?? ''}`} dangerouslySetInnerHTML={{ __html: safe }} />;
}

/**
 * A small formatted-text editor. Toolbar buttons and the usual shortcuts (Ctrl or Cmd + B, I, U, K).
 * `value` and `onChange` carry sanitized HTML, so it works as an Ant Design form control.
 */
export function RichTextEditor({ value, onChange, placeholder, id, ariaLabel, minRows = 4, disabled }: { value?: string | null; onChange?: (html: string) => void; placeholder?: string; id?: string; ariaLabel?: string; minRows?: number; disabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef<string>('');
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkText, setLinkText] = useState('https://');
  const saved = useRef<Range | null>(null);
  const [empty, setEmpty] = useState(!value);

  // Only write into the editor when the value changed from outside, so typing never jumps the cursor.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const next = sanitizeHtml(value ?? '');
    if (next !== last.current) { el.innerHTML = next; last.current = next; setEmpty(!htmlToText(next)); }
  }, [value]);

  const emit = () => {
    const el = ref.current;
    if (!el) return;
    const html = sanitizeHtml(el.innerHTML);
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
  const tool = (title: string, icon: React.ReactNode, command: string) => (
    <Tooltip title={title}><Button type="text" size="small" icon={icon} aria-label={title} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => run(command)} /></Tooltip>
  );
  return (
    <div className={`ss-rte${disabled ? ' is-disabled' : ''}`}>
      <Space size={0} className="ss-rte-toolbar" wrap role="toolbar" aria-label="Formatting">
        {tool('Bold (Ctrl+B)', <BoldOutlined />, 'bold')}
        {tool('Italic (Ctrl+I)', <ItalicOutlined />, 'italic')}
        {tool('Underline (Ctrl+U)', <UnderlineOutlined />, 'underline')}
        {tool('Strikethrough', <StrikethroughOutlined />, 'strikeThrough')}
        {tool('Bulleted list', <UnorderedListOutlined />, 'insertUnorderedList')}
        {tool('Numbered list', <OrderedListOutlined />, 'insertOrderedList')}
        <Popover
          open={linkOpen} onOpenChange={(open) => { if (open) keepSelection(); setLinkOpen(open); }} trigger="click"
          content={<Space.Compact><Input autoFocus aria-label="Link address" value={linkText} onChange={(e) => setLinkText(e.target.value)} onPressEnter={addLink} className="ss-rte-link-input" /><Button type="primary" onClick={addLink}>Add</Button></Space.Compact>}
        >
          <Tooltip title="Link (Ctrl+K)"><Button type="text" size="small" icon={<LinkOutlined />} aria-label="Add a link" disabled={disabled} onMouseDown={(e) => e.preventDefault()} /></Tooltip>
        </Popover>
        {tool('Remove formatting', <ClearOutlined />, 'removeFormat')}
      </Space>
      <div
        ref={ref} id={id} role="textbox" aria-multiline="true" aria-label={ariaLabel ?? placeholder ?? 'Text'} tabIndex={0}
        contentEditable={!disabled} suppressContentEditableWarning data-placeholder={placeholder} data-empty={empty ? 'true' : undefined}
        className={`ss-rte-body ss-richtext ss-rte-rows-${Math.min(Math.max(minRows, 2), 10)}`}
        onInput={emit} onBlur={emit}
        onKeyDown={(e) => {
          if (!(e.metaKey || e.ctrlKey)) return;
          const key = e.key.toLowerCase();
          if (key === 'k') { e.preventDefault(); keepSelection(); setLinkOpen(true); }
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
    </div>
  );
}
