import './face.css';

/** A person at a glance where there is no photo: their initials on one of six soft colors, always the same one for the same name. Decoration only; the name stands beside it. */
export function Face({ name, size = 'row' }: { name: string; size?: 'row' | 'head' }) {
  const words = name.replace(/[^\p{L}\p{N}\s,'-]/gu, '').split(/[\s,]+/).filter(Boolean);
  const letters = ((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1]![0] : '')).toUpperCase();
  let sum = 0; for (const c of name) sum = (sum * 31 + c.charCodeAt(0)) % 9973;
  return <span className={`ss-face is-${size} is-c${(sum % 6) + 1}`} aria-hidden>{letters || '?'}</span>;
}
