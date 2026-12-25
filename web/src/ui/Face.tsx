import '../styles/face.css';

/** A person at a glance where there is no photo: their initials on one of six quiet colors, always the same one for the same name (Linear and Stripe draw people this way).
 *  Decoration only: the name stands beside it. `size`: `row` in a list, `head` at the top of a person's page. */
export function Face({ name, size = 'row' }: { name: string; size?: 'small' | 'row' | 'head' }) {
  // "Rivera, Alma" and "Alma Rivera" are the same person: the letters are those of the given name and the family name, in that order.
  const [family, given] = name.includes(',') ? name.split(',').map((x) => x.trim()) : [undefined, undefined];
  const said = family && given ? `${given} ${family}` : name;
  const words = said.replace(/[^\p{L}\p{N}\s'-]/gu, '').split(/\s+/).filter(Boolean);
  const letters = ((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1]![0] : '')).toUpperCase();
  let sum = 0; for (const c of [...said].sort().join('')) sum = (sum * 31 + c.charCodeAt(0)) % 9973;
  return <span className={`ss-face is-${size} is-c${(sum % 6) + 1}`} aria-hidden>{letters || '?'}</span>;
}
