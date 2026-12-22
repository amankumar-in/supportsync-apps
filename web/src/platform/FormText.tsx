// The text of a form or notice as the signed PDF prints it: # headings, - lists and **bold**. Nothing else is read as markup.
import { Fragment, type ReactNode } from 'react';

const bold = (line: string): ReactNode => line.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : <Fragment key={i}>{part}</Fragment>));

export function FormText({ text, className }: { text: string; className?: string }) {
  const out: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => { if (list.length) { const items = list; out.push(<ul key={`l${out.length}`}>{items.map((x, i) => <li key={i}>{bold(x)}</li>)}</ul>); list = []; } };
  for (const line of text.split('\n')) {
    const item = /^- (.+)$/.exec(line);
    if (item) { list.push(item[1]!); continue; }
    flush();
    if (line.trim() === '---') { out.push(<hr key={out.length} />); continue; }
    const heading = /^#{1,4} (.+)$/.exec(line);
    if (heading) out.push(<h4 key={out.length}>{bold(heading[1]!)}</h4>);
    else if (line.trim()) out.push(<p key={out.length}>{bold(line)}</p>);
  }
  flush();
  return <div className={className ? `ss-form-text ${className}` : 'ss-form-text'}>{out}</div>;
}
