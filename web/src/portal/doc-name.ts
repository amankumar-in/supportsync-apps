import type { Strings } from './strings';

/** A file's name in plain words: no ending, no date (the date stands under it), and the product's own upload names in the reader's language. */
export function plainName(name: string, t: Strings): string {
  const bare = name.replace(/\.(pdf|png|jpe?g|heic|webp|docx?)$/i, '').replace(/\s+(\d{4}-\d{2}-\d{2}|[A-Z][a-z]{2} \d{1,2}, \d{4})$/, '').trim();
  if (/^id$/i.test(bare)) return t.photoId;
  if (/^insurance card$/i.test(bare)) return t.cardName;
  if (/^file from member$/i.test(bare)) return t.sentName;
  return bare || name;
}
