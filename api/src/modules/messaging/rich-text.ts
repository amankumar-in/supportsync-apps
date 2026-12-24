// The words of an email with their formatting. They are kept as a small tree of known parts (the editor's own shape), never as HTML: what a person
// writes and what arrives from outside both pass through the lists below, so no script, style, picture from the web or tracking link can reach a screen or a mailbox.
// A picture in the words is always a file of the message itself (COMM-038).
// Precedents: Front and Gmail (bold, italic, lists, quotes, links in a message; the earlier messages folded under it).

export interface RichNode { type: string; text?: string; attrs?: Record<string, unknown>; marks?: Array<{ type: string; attrs?: Record<string, unknown> }>; content?: RichNode[] }
export interface RichDoc { type: 'doc'; content: RichNode[] }

const BLOCKS = new Set(['paragraph', 'heading', 'bulletList', 'orderedList', 'listItem', 'blockquote', 'horizontalRule', 'hardBreak', 'table', 'tableRow', 'tableCell', 'tableHeader']);
const MARKS = new Set(['bold', 'italic', 'underline', 'strike', 'link', 'textStyle']);
const STYLES = { color: ['crimson', 'navy', 'darkgreen', 'dimgray'], fontFamily: ['serif', 'monospace'], fontSize: ['small', 'large', 'x-large'] } as const;
const CSS_OF = { color: 'color', fontFamily: 'font-family', fontSize: 'font-size' } as const;
const styleOf = (attrs: Record<string, unknown> | undefined) => Object.fromEntries(Object.entries(STYLES).flatMap(([k, list]) => ((list as readonly unknown[]).includes(attrs?.[k]) ? [[k, attrs![k] as string]] : [])));
const ALIGN = new Set(['center', 'right']);
const MAX_DEPTH = 24;
const FILE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Only addresses that open a page, a mail program or a phone. */
export function safeHref(value: unknown): string | null {
  const href = typeof value === 'string' ? [...value].filter((ch) => ch > ' ' && ch !== '\u007f').join('') : '';
  if (!href || href.length > 2000) return null;
  if (/^(mailto|tel):[^<>"]+$/i.test(href)) return href;
  try { const url = new URL(href); return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null; } catch { return null; }
}

function cleanNode(raw: unknown, depth: number): RichNode | null {
  if (!raw || typeof raw !== 'object' || depth > MAX_DEPTH) return null;
  const node = raw as RichNode;
  if (node.type === 'text') {
    if (typeof node.text !== 'string' || !node.text) return null;
    const marks = (Array.isArray(node.marks) ? node.marks : []).flatMap((m) => {
      if (!m || !MARKS.has(m.type)) return [];
      if (m.type === 'textStyle') { const attrs = styleOf(m.attrs); return Object.keys(attrs).length ? [{ type: 'textStyle', attrs }] : []; }
      if (m.type !== 'link') return [{ type: m.type }];
      const href = safeHref(m.attrs?.href); return href ? [{ type: 'link', attrs: { href } }] : [];
    });
    return { type: 'text', text: node.text, ...(marks.length ? { marks } : {}) };
  }
  if (node.type === 'image') { const file = node.attrs?.file; return typeof file === 'string' && FILE_ID.test(file) ? { type: 'image', attrs: { file, alt: String(node.attrs?.alt ?? '').slice(0, 200) } } : null; }
  if (!BLOCKS.has(node.type)) return null;
  const content = (Array.isArray(node.content) ? node.content : []).map((c) => cleanNode(c, depth + 1)).filter((c): c is RichNode => c !== null);
  const align = (node.type === 'paragraph' || node.type === 'heading') && ALIGN.has(node.attrs?.textAlign as string) ? { textAlign: node.attrs!.textAlign as string } : null;
  const own = node.type === 'heading' ? { level: node.attrs?.level === 3 ? 3 : 2 } : node.type === 'orderedList' && Number(node.attrs?.start) > 1 ? { start: Math.floor(Number(node.attrs!.start)) } : undefined;
  const attrs = own || align ? { ...own, ...align } : undefined;
  return { type: node.type, ...(attrs ? { attrs } : {}), ...(content.length ? { content } : {}) };
}

/** Keeps what we know and drops the rest. Null when nothing is left to read. */
export function cleanDoc(raw: unknown): RichDoc | null {
  const doc = raw as RichDoc | null;
  if (!doc || doc.type !== 'doc' || !Array.isArray(doc.content)) return null;
  const content = doc.content.map((c) => cleanNode(c, 0)).filter((c): c is RichNode => c !== null && c.type !== 'text');
  return content.length && docText({ content }).trim() ? { type: 'doc', content } : null;
}

export const PICTURES = /^image\/(png|jpeg|gif|webp)$/;
/** Keeps only the pictures that are files of this message. */
export function withPictures(doc: RichDoc, files: Array<{ id: string; mime?: string }>): RichDoc | null {
  const mine = new Set(files.filter((f) => PICTURES.test(f.mime ?? '')).map((f) => f.id));
  const keep = (nodes: RichNode[]): RichNode[] => nodes.flatMap((n) => (n.type === 'image' && !mine.has(String(n.attrs?.file)) ? [] : [n.content ? { ...n, content: keep(n.content) } : n]));
  return cleanDoc({ type: 'doc', content: keep(doc.content) });
}
/** The pictures that the finished email shows inside its words. */
export const pictureIds = (html: string | null | undefined): string[] => [...(html ?? '').matchAll(/<img src="cid:([0-9a-f-]{36})"/gi)].map((m) => m[1]!);

/** Plain words as a document: an empty line starts a new paragraph. */
export const textDoc = (text: string): RichDoc => ({
  type: 'doc',
  content: text.replace(/\r\n/g, '\n').split(/\n{2,}/).map((block) => ({ type: 'paragraph', content: block.split('\n').flatMap((line, i): RichNode[] => [...(i ? [{ type: 'hardBreak' }] : []), ...(line ? [{ type: 'text', text: line }] : [])]) })),
});

/** True when the words carry formatting that plain text would lose. */
export const isFormatted = (doc: RichDoc): boolean => {
  const has = (n: RichNode): boolean => (n.marks?.length ?? 0) > 0 || !['paragraph', 'text', 'hardBreak'].includes(n.type) || (n.content ?? []).some(has);
  return doc.content.some(has);
};

const inline = (node: RichNode): string => (node.content ?? []).map((c) => {
  if (c.type === 'hardBreak') return '\n';
  if (c.type !== 'text') return inline(c);
  const href = c.marks?.find((m) => m.type === 'link')?.attrs?.href as string | undefined;
  return href && !href.replace(/^(mailto|tel):/, '').startsWith(c.text!.trim().replace(/\/$/, '')) ? `${c.text} (${href})` : c.text;
}).join('');

/** The same message as plain text: what a mail program without formatting shows, what is searched, and what the sending rules read. */
export function docText(doc: Pick<RichNode, 'content'>): string {
  const block = (node: RichNode, indent: string): string => {
    switch (node.type) {
      case 'bulletList': case 'orderedList': {
        const first = Number(node.attrs?.start ?? 1);
        return (node.content ?? []).map((item, i) => { const sign = node.type === 'bulletList' ? '-' : `${first + i}.`; return `${indent}${sign} ${(item.content ?? []).map((c) => block(c, `${indent}  `).trimStart()).join(`\n${indent}  `)}`; }).join('\n');
      }
      case 'blockquote': return (node.content ?? []).map((c) => block(c, '')).join('\n').split('\n').map((l) => `> ${l}`).join('\n');
      case 'horizontalRule': return '---';
      case 'image': return `[Picture: ${String(node.attrs?.alt || 'no description')}]`;
      case 'table': return (node.content ?? []).map((row) => (row.content ?? []).map((cell) => (cell.content ?? []).map((c) => block(c, '')).join(' ')).join(' | ')).join('\n');
      default: return indent + inline(node);
    }
  };
  return (doc.content ?? []).map((n) => block(n, '')).join('\n\n').replace(/\n{3,}/g, '\n\n').trimEnd();
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const lines = (s: string) => esc(s).replace(/\n/g, '<br>');
/** A mail program reads no style sheet, so the few looks an email needs stand on the parts themselves. */
const LOOK = { p: 'margin:0 0 12px', h2: 'margin:16px 0 8px;font-size:18px', h3: 'margin:14px 0 6px;font-size:16px', list: 'margin:0 0 12px;padding-left:24px', quote: 'margin:0 0 12px;padding-left:12px;border-left:3px solid #cccccc;color:#555555', cell: 'border:1px solid #cccccc;padding:6px 8px;text-align:left;vertical-align:top' };
const alignCss = (n: RichNode) => (ALIGN.has(n.attrs?.textAlign as string) ? `;text-align:${n.attrs!.textAlign as string}` : '');
function html(node: RichNode): string {
  const inside = () => (node.content ?? []).map(html).join('');
  switch (node.type) {
    case 'text': return (node.marks ?? []).reduce((out, m) => (m.type === 'bold' ? `<strong>${out}</strong>` : m.type === 'italic' ? `<em>${out}</em>` : m.type === 'underline' ? `<u>${out}</u>` : m.type === 'textStyle' ? `<span style="${Object.entries(styleOf(m.attrs)).map(([k, v]) => `${CSS_OF[k as keyof typeof CSS_OF]}:${v}`).join(';')}">${out}</span>` : m.type === 'strike' ? `<s>${out}</s>` : m.type === 'link' ? `<a href="${esc(String(m.attrs!.href))}">${out}</a>` : out), esc(node.text ?? ''));
    case 'hardBreak': return '<br>';
    case 'horizontalRule': return '<hr>';
    case 'image': return `<p style="${LOOK.p}"><img src="cid:${esc(String(node.attrs!.file))}" alt="${esc(String(node.attrs!.alt ?? ''))}" style="max-width:100%;height:auto"></p>`;
    case 'heading': { const h = node.attrs?.level === 3 ? 'h3' : 'h2'; return `<${h} style="${LOOK[h]}${alignCss(node)}">${inside()}</${h}>`; }
    case 'bulletList': return `<ul style="${LOOK.list}">${inside()}</ul>`;
    case 'orderedList': return `<ol style="${LOOK.list}"${node.attrs?.start ? ` start="${Number(node.attrs.start)}"` : ''}>${inside()}</ol>`;
    case 'listItem': return `<li>${inside().replaceAll(LOOK.p, 'margin:0 0 4px')}</li>`;
    case 'blockquote': return `<blockquote style="${LOOK.quote}">${inside()}</blockquote>`;
    case 'table': return `<table style="border-collapse:collapse;margin:0 0 12px">${inside()}</table>`;
    case 'tableRow': return `<tr>${inside()}</tr>`;
    case 'tableCell': return `<td style="${LOOK.cell}">${inside()}</td>`;
    case 'tableHeader': return `<th style="${LOOK.cell}">${inside()}</th>`;
    default: return `<p style="${LOOK.p}${alignCss(node)}">${inside() || '&nbsp;'}</p>`;
  }
}
/** The whole email for mail programs that show formatting. `after`: the signature. `foot`: the agency's name and how to stop email. */
export const emailHtml = (doc: RichDoc, after: RichDoc | null, foot: string): string =>
  `<!doctype html><html><head><meta charset="utf-8"></head><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222222">${doc.content.map(html).join('')}${after ? `<div style="margin-top:16px">${after.content.map(html).join('')}</div>` : ''}${foot ? `<p style="margin-top:24px;padding-top:12px;border-top:1px solid #dddddd;font-size:12px;color:#666666">${lines(foot.trim())}</p>` : ''}</body></html>`;

// ---------- Reading an email that arrived ----------

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…', bull: '•', copy: '©', reg: '®', trade: '™', zwnj: '', shy: '',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü', iquest: '¿', iexcl: '¡' };
const code = (n: number) => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '');
const decode = (s: string) => s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, name: string) => (/^#x/i.test(name) ? code(parseInt(name.slice(2), 16)) : name.startsWith('#') ? code(Number(name.slice(1))) : NAMED[name] ?? all));
const attr = (tag: string, name: string) => { const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag); return m ? decode(m[1] ?? m[2] ?? m[3] ?? '') : null; };
const SKIP = new Set(['script', 'style', 'head', 'title', 'template', 'noscript', 'svg', 'math', 'object', 'iframe', 'select', 'textarea']);
const VOID = new Set(['br', 'hr', 'img', 'meta', 'link', 'input', 'col', 'area', 'base', 'wbr', 'source']);
const INLINE: Record<string, string> = { b: 'bold', strong: 'bold', i: 'italic', em: 'italic', u: 'underline', s: 'strike', strike: 'strike', del: 'strike' };

export interface ReadEmail { doc: RichDoc | null; /** The earlier messages that the mail program put under the answer. */ quoted: RichDoc | null; /** Pictures are not loaded: they tell the sender that the email was opened. */ images: number; links: Array<{ text: string; href: string }> }

/** Reads the HTML of an email into known parts. Anything unknown is read as its words. */
export function readEmailHtml(source: string): ReadEmail {
  const main: RichNode[] = []; const quoted: RichNode[] = []; const links: ReadEmail['links'] = [];
  let images = 0; let skip: string | null = null; let line: RichNode[] = []; let out = main; let linkText = '';
  interface Open { tag: string; mark?: { type: string; attrs?: Record<string, unknown> }; node?: RichNode; back?: RichNode[] }
  const open: Open[] = [];
  const target = () => { for (let i = open.length - 1; i >= 0; i--) if (open[i]!.node) return open[i]!.node!.content!; return out; };
  const heading = () => open.findLast((o) => /^h[1-6]$/.test(o.tag))?.tag;
  const end = () => {
    while (line[0]?.type === 'hardBreak') line.shift(); while (line.at(-1)?.type === 'hardBreak') line.pop();
    if (line.some((n) => n.type === 'hardBreak' || n.text?.trim())) {
      const first = line[0]!; if (first.text) first.text = first.text.trimStart(); const last = line.at(-1)!; if (last.text) last.text = last.text.trimEnd();
      const h = heading(); const block: RichNode = { type: h ? 'heading' : 'paragraph', ...(h ? { attrs: { level: h < 'h3' ? 2 : 3 } } : {}), content: line.filter((n) => n.type !== 'text' || n.text) };
      const list = open.findLast((o) => o.node)?.node;
      if (list && (list.type === 'bulletList' || list.type === 'orderedList')) list.content!.push({ type: 'listItem', content: [block] }); else target().push(block);
    }
    line = [];
  };
  const close = (tag: string) => {
    const at = open.findLastIndex((o) => o.tag === tag); if (at < 0) return;
    for (const o of open.splice(at).reverse()) {
      if (o.node) { end(); if (o.node.type === 'listItem' && !o.node.content!.length) o.node.content!.push({ type: 'paragraph' }); }
      if (o.back) { end(); out = o.back; }
      if (o.mark?.type === 'link') { links.push({ text: linkText.trim(), href: String(o.mark.attrs!.href) }); linkText = ''; }
    }
  };
  for (const [token] of source.slice(0, 2_000_000).matchAll(/<!--[\s\S]*?(?:-->|$)|<\/?[a-z][^>]*>|<![^>]*>|<\?[^>]*>|[^<]+|</gi)) {
    if (token.startsWith('<!') || token.startsWith('<?')) continue;
    const m = /^<(\/?)([a-z][a-z0-9:-]*)/i.exec(token);
    if (!m) {
      if (skip) continue; const text = decode(token).replace(/[\t\n\r\f ]+/g, ' '); if (!text) continue; if (!line.length && !text.trim()) continue;
      const marks = open.flatMap((o) => (o.mark ? [o.mark] : [])).filter((mark, i, all) => all.findIndex((x) => x.type === mark.type) === i);
      if (marks.some((x) => x.type === 'link')) linkText += text;
      const before = line.at(-1); const words = before?.text?.endsWith(' ') ? text.trimStart() : text; if (words) line.push({ type: 'text', text: words, ...(marks.length ? { marks } : {}) });
      continue;
    }
    const closing = m[1] === '/'; const tag = m[2]!.toLowerCase();
    if (skip) { if (closing && tag === skip) skip = null; continue; }
    if (SKIP.has(tag)) { if (!closing && !token.endsWith('/>')) skip = tag; continue; }
    if (tag === 'br') { line.push({ type: 'hardBreak' }); continue; }
    if (tag === 'img') { if (attr(token, 'width') !== '1' && attr(token, 'height') !== '1') images += 1; continue; }
    if (tag === 'hr') { end(); target().push({ type: 'horizontalRule' }); continue; }
    if (VOID.has(tag)) continue;
    const block = !INLINE[tag] && !['a', 'span', 'font', 'small', 'big', 'sup', 'sub', 'code', 'label', 'o:p'].includes(tag);
    if (closing) { if (block) end(); close(tag); continue; }
    if (block) end();
    // The end of a list item is often left out: the next one ends it.
    if (tag === 'li') { const li = open.findLastIndex((o) => o.tag === 'li'); if (li > open.findLastIndex((o) => o.tag === 'ul' || o.tag === 'ol')) close('li'); }
    const id = `${attr(token, 'id') ?? ''} ${attr(token, 'class') ?? ''}`;
    if (out === main && main.length && (/\b(gmail_quote|divRplyFwdMsg|appendonsend|yahoo_quoted|moz-cite-prefix)\b/.test(id) || (tag === 'blockquote' && attr(token, 'type') === 'cite'))) out = quoted;
    if (open.length > 400) continue;
    if (INLINE[tag]) open.push({ tag, mark: { type: INLINE[tag]! } });
    else if (tag === 'a') { const href = safeHref(attr(token, 'href')); open.push(href ? { tag, mark: { type: 'link', attrs: { href } } } : { tag }); }
    else if (tag === 'ul' || tag === 'ol' || tag === 'blockquote' || tag === 'li') {
      const parent = open.findLast((o) => o.node)?.node; const inList = parent?.type === 'bulletList' || parent?.type === 'orderedList';
      if (open.filter((o) => o.node).length > MAX_DEPTH - 4 || (tag === 'li' && !inList)) { open.push({ tag }); continue; }
      const node: RichNode = { type: tag === 'ul' ? 'bulletList' : tag === 'ol' ? 'orderedList' : tag === 'li' ? 'listItem' : 'blockquote', content: [] };
      if (inList && tag !== 'li') { const item: RichNode = parent!.content!.at(-1) ?? { type: 'listItem', content: [] }; if (!parent!.content!.length) parent!.content!.push(item); item.content!.push(node); } else target().push(node);
      open.push({ tag, node });
    } else open.push({ tag });
  }
  end();
  const empty = (n: RichNode): boolean => ['bulletList', 'orderedList', 'blockquote'].includes(n.type) && !(n.content ?? []).some((c) => !empty(c));
  const kept = (nodes: RichNode[]) => cleanDoc({ type: 'doc', content: nodes.filter((n) => !empty(n)) });
  const doc = kept(main); const rest = kept(quoted);
  // An answer written nowhere else than under the earlier message is still shown.
  return doc ? { doc, quoted: rest, images, links } : { doc: rest, quoted: null, images, links };
}

/** Splits the plain text of an answer into what is new and the earlier messages under it. */
export function splitQuoted(text: string): { text: string; quoted: string | null } {
  const all = text.replace(/\r\n/g, '\n').split('\n');
  const starts = (i: number) => { const l = all[i]!.trim();
    if (/^(On|El) .{5,300}(wrote|escribió):$/.test(l) || (/^(On|El) .{5,300}/.test(l) && /(wrote|escribió):\s*$/.test(all[i + 1] ?? ''))) return true;
    if (/^-{2,}\s*(Original Message|Mensaje original|Forwarded message)\s*-{2,}/i.test(l) || /^_{20,}$/.test(l)) return true;
    return i > 0 && /^(From|De): .+/.test(l) && all.slice(i, i + 4).some((x) => /^(Sent|Date|Enviado|Fecha): /.test(x.trim())); };
  let cut = all.findIndex((_, i) => starts(i));
  if (cut < 0) { const q = all.findIndex((l, i) => l.trim().startsWith('>') && all.slice(i).every((x) => x.trim().startsWith('>') || !x.trim())); cut = q; }
  if (cut <= 0 || !all.slice(0, cut).join('').trim()) return { text: text.trim(), quoted: null };
  return { text: all.slice(0, cut).join('\n').trim(), quoted: all.slice(cut).join('\n').trim() || null };
}
