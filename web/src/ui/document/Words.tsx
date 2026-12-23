/* The words of a document, for reading: a preview, a printed page, an earlier version. The editor draws the same words when they can be changed. */
import type { JSONContent } from '@tiptap/core';
import type { ReactNode } from 'react';
import '../../styles/document.css';

const marked = (n: JSONContent, body: ReactNode, key: number): ReactNode => (n.marks ?? []).reduce<ReactNode>((inner, m) => { switch (m.type) { case 'bold': return <strong key={key}>{inner}</strong>; case 'italic': return <em key={key}>{inner}</em>; case 'underline': return <u key={key}>{inner}</u>; case 'strike': return <s key={key}>{inner}</s>; case 'link': return <a key={key} href={String(m.attrs?.href ?? '')} rel="noreferrer" target="_blank">{inner}</a>; case 'insertion': return null; default: return inner; } }, body);
function draw(n: JSONContent, key: number): ReactNode {
  const inside = (n.content ?? []).map(draw); if (n.type === 'text') return <span key={key}>{marked(n, n.text, key)}</span>;
  switch (n.type) {
    case 'hardBreak': return <br key={key} />; case 'heading': return n.attrs?.level === 3 ? <h3 key={key}>{inside}</h3> : <h2 key={key}>{inside}</h2>;
    case 'bulletList': return <ul key={key}>{inside}</ul>; case 'orderedList': return <ol key={key}>{inside}</ol>; case 'listItem': return <li key={key}>{inside}</li>; case 'blockquote': return <blockquote key={key}>{inside}</blockquote>; case 'horizontalRule': return <hr key={key} />;
    case 'table': return <table key={key}><tbody>{inside}</tbody></table>; case 'tableRow': return <tr key={key}>{inside}</tr>; case 'tableHeader': return <th key={key}>{inside}</th>; case 'tableCell': return <td key={key}>{inside}</td>;
    default: return <p key={key}>{inside.length ? inside : <br />}</p>;
  }
}
export const Words = ({ blocks }: { blocks: JSONContent[] }) => <div className="dc-words dc-read">{blocks.map(draw)}</div>;
