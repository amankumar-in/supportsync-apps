// The assistant's answer: paragraphs, lists, small tables, bold words and links to pages of this app. Anything else stays as it
// was written. A link to another site is shown as text, so an answer can never lead a person out of the app.
import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router';

const INLINE = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`/g;
export function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []; let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const key = `${m.index}`;
    if (m[1] !== undefined) out.push(<strong key={key}>{inline(m[1])}</strong>);
    else if (m[2] !== undefined) out.push(m[3]!.startsWith('/') && !m[3]!.startsWith('//') ? <Link key={key} to={m[3]!}>{m[2]}</Link> : <Fragment key={key}>{m[2]}</Fragment>);
    else out.push(<Fragment key={key}>{m[4]}</Fragment>);
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}
const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

export function Words({ text }: { text: string }) {
  const lines = text.replace(/\r/g, '').split('\n'); const out: ReactNode[] = []; let i = 0;
  while (i < lines.length) {
    const line = lines[i]!; const key = i;
    if (!line.trim()) { i += 1; continue; }
    const bullet = /^\s*[-*•]\s+/; const number = /^\s*\d+[.)]\s+/;
    if (bullet.test(line) || number.test(line)) {
      const kind = bullet.test(line) ? bullet : number; const rows: string[] = [];
      while (i < lines.length && (kind.test(lines[i]!) || (rows.length > 0 && /^\s{2,}\S/.test(lines[i]!)))) { if (kind.test(lines[i]!)) rows.push(lines[i]!.replace(kind, '')); else rows[rows.length - 1] += ` ${lines[i]!.trim().replace(/^[-*•]\s+/, '')}`; i += 1; }
      const list = rows.map((r, n) => <li key={n}>{inline(r)}</li>); out.push(kind === bullet ? <ul key={key}>{list}</ul> : <ol key={key}>{list}</ol>); continue;
    }
    if (line.includes('|') && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
      const head = cells(line); i += 2; const rows: string[][] = []; while (i < lines.length && lines[i]!.includes('|')) { rows.push(cells(lines[i]!)); i += 1; }
      out.push(<div key={key} className="as-table l-mb8 l-scroll"><table><thead><tr>{head.map((h, n) => <th key={n} scope="col">{inline(h)}</th>)}</tr></thead><tbody>{rows.map((r, n) => <tr key={n}>{r.map((c, k) => <td key={k}>{inline(c)}</td>)}</tr>)}</tbody></table></div>); continue;
    }
    if (/^#{1,6}\s/.test(line)) { out.push(<p key={key}><strong>{inline(line.replace(/^#+\s*/, ''))}</strong></p>); i += 1; continue; }
    const block: string[] = []; while (i < lines.length && lines[i]!.trim() && !bullet.test(lines[i]!) && !number.test(lines[i]!) && !/^#{1,6}\s/.test(lines[i]!)) { block.push(lines[i]!.trim()); i += 1; }
    out.push(<p key={key}>{block.map((b, n) => <Fragment key={n}>{n > 0 && <br />}{inline(b)}</Fragment>)}</p>);
  }
  return <div className="as-words">{out}</div>;
}
