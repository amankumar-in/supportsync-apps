// Words that hold phone numbers, with each number as a link that calls: on a phone a number in a warning is pressed, not typed.
// Precedent: the crisis lines of leading member apps, where 988 and 911 are buttons.
import type { ReactNode } from 'react';

const NUMBER = /(\+?1?[\s.-]?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}|\b(?:988|911|211|711)\b)/g;

/** The same words, each phone number a link that calls it. */
export function Calls({ children }: { children: string }): ReactNode {
  const parts = children.split(NUMBER);
  return <>{parts.map((part, i) => (i % 2 ? <a key={i} href={`tel:${part.replace(/[^\d+]/g, '')}`}>{part.trim()}</a> : part))}</>;
}
