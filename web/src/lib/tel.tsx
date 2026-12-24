import type { ReactNode } from 'react';

/** A sentence with a phone number in it, the number made tappable. `shown` is the number as it stands in the sentence. */
export function tappable(sentence: string, shown: string | null | undefined): ReactNode {
  const at = shown ? sentence.indexOf(shown) : -1;
  return !shown || at < 0 ? sentence : <>{sentence.slice(0, at)}<a href={`tel:${shown.replace(/[^+\d]/g, '')}`}>{shown}</a>{sentence.slice(at + shown.length)}</>;
}
