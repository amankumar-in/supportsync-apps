// The words of an email as the server keeps them: a small tree. It is drawn as elements of our own, never as HTML that came from outside.
import type { JSONContent } from '@tiptap/core';
import type { ReactNode } from 'react';

/** Plain words as a tree: an empty line starts a paragraph. */
export const docOf = (words: string): JSONContent => ({ type: 'doc', content: words.split(/\n{2,}/).map((block) => ({ type: 'paragraph', content: block.split('\n').flatMap((line, i): JSONContent[] => [...(i ? [{ type: 'hardBreak' }] : []), ...(line ? [{ type: 'text', text: line }] : [])]) })) });
/** The tree as plain words, for the checks, the counters and AI. */
export function wordsOf(node: JSONContent, depth = 0): string {
  const inside = node.content ?? []; const join = (sep: string) => inside.map((n) => wordsOf(n, depth)).join(sep);
  switch (node.type) {
    case 'text': return node.text ?? '';
    case 'hardBreak': return '\n';
    case 'image': return `[Picture: ${String(node.attrs?.alt || 'no description')}]`;
    case 'bulletList': case 'orderedList': return inside.map((n, i) => `${'  '.repeat(depth)}${node.type === 'bulletList' ? '•' : `${i + Number(node.attrs?.start ?? 1)}.`} ${(n.content ?? []).map((x) => wordsOf(x, depth + 1)).join('\n')}`).join('\n');
    case 'doc': case 'blockquote': return join('\n\n').trim();
    default: return join('');
  }
}

const alignClass = (node: JSONContent) => (node.attrs?.textAlign === 'center' || node.attrs?.textAlign === 'right' ? `msg-align-${node.attrs.textAlign as string}` : undefined);
const styleClass = (attrs: Record<string, unknown> | undefined) => [attrs?.color && `msg-color-${attrs.color as string}`, attrs?.fontFamily && `msg-font-${attrs.fontFamily as string}`, attrs?.fontSize && `msg-size-${attrs.fontSize as string}`].filter(Boolean).join(' ');
/** The address of a picture that is a file of the message. */
type PictureOf = (id: string) => string | undefined;
function draw(node: JSONContent, key: number, picture?: PictureOf): ReactNode {
  const inside = (node.content ?? []).map((n, i) => draw(n, i, picture));
  switch (node.type) {
    case 'text': return (node.marks ?? []).reduce<ReactNode>((words, m) => {
      switch (m.type) {
        case 'bold': return <strong key={key}>{words}</strong>;
        case 'italic': return <em key={key}>{words}</em>;
        case 'underline': return <u key={key}>{words}</u>;
        case 'strike': return <s key={key}>{words}</s>;
        case 'textStyle': return <span key={key} className={styleClass(m.attrs)}>{words}</span>;
        case 'link': { const to = String(m.attrs?.href ?? ''); return /^(https?:|mailto:|tel:)/i.test(to) ? <a key={key} href={to} title={to} target="_blank" rel="noreferrer noopener">{words}</a> : words; }
        default: return words;
      }
    }, node.text ?? '');
    case 'hardBreak': return <br key={key} />;
    case 'paragraph': return <p key={key} className={alignClass(node)}>{inside.length ? inside : <br />}</p>;
    case 'heading': return <p key={key} className={alignClass(node)}><strong>{inside}</strong></p>;
    case 'bulletList': return <ul key={key}>{inside}</ul>;
    case 'orderedList': return <ol key={key} start={Number(node.attrs?.start ?? 1)}>{inside}</ol>;
    case 'listItem': return <li key={key}>{inside}</li>;
    case 'blockquote': return <blockquote key={key}>{inside}</blockquote>;
    case 'horizontalRule': return <hr key={key} />;
    case 'image': { const src = picture?.(String(node.attrs?.file)); return src ? <img key={key} className="msg-picture" src={src} alt={String(node.attrs?.alt ?? '')} /> : <p key={key}>{String(node.attrs?.alt ?? '')}</p>; }
    case 'table': return <div key={key} className="msg-rich-table l-scroll"><table><tbody>{inside}</tbody></table></div>;
    case 'tableRow': return <tr key={key}>{inside}</tr>;
    case 'tableCell': return <td key={key}>{inside}</td>;
    case 'tableHeader': return <th key={key}>{inside}</th>;
    default: return inside;
  }
}
export function RichText({ doc, picture }: { doc: JSONContent; picture?: PictureOf }) { return <div className="msg-rich l-any">{(doc.content ?? []).map((n, i) => draw(n, i, picture))}</div>; }
/** The files that stand as pictures in the words. */
export const picturesIn = (node: JSONContent | null | undefined): string[] => (!node ? [] : [...(node.type === 'image' ? [String(node.attrs?.file)] : []), ...(node.content ?? []).flatMap((n) => picturesIn(n))]);
