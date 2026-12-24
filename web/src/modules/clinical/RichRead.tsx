// A formatted answer as it is read: bold, italic, underline and lists. The answer is a small tree, never HTML, so nothing in it can run.
import type { ReactNode } from 'react';
import { cleanRich, type RichPart } from './forms-eval';

const inline = (n: RichPart, key: number): ReactNode => {
  if (n.type === 'hardBreak') return <br key={key} />;
  let out: ReactNode = n.text;
  for (const m of n.marks ?? []) out = m.type === 'bold' ? <strong>{out}</strong> : m.type === 'italic' ? <em>{out}</em> : <u>{out}</u>;
  return <span key={key}>{out}</span>;
};
const block = (n: RichPart, key: number): ReactNode => {
  const inside = (n.content ?? []).map((c, i) => (['text', 'hardBreak'].includes(c.type) ? inline(c, i) : block(c, i)));
  return n.type === 'bulletList' ? <ul key={key}>{inside}</ul> : n.type === 'orderedList' ? <ol key={key}>{inside}</ol> : n.type === 'listItem' ? <li key={key}>{inside}</li> : <p key={key}>{inside}</p>;
};
export function RichRead({ value }: { value: unknown }) {
  const doc = cleanRich(value);
  return doc ? <div className="cl-rich-read">{(doc.content ?? []).map(block)}</div> : null;
}
