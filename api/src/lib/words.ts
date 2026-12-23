/** A number with its word, right for one: count(1, 'charge') is "1 charge", count(3, 'charge') is "3 charges". */
export function count(n: unknown, one: string, many = `${one}s`): string {
  const value = Number(n ?? 0);
  return `${typeof n === 'string' ? n : value.toLocaleString('en-US')} ${value === 1 ? one : many}`;
}

/** A US phone number as people write it: (805) 555-0100. Anything else is returned as typed. */
export const phoneText = (value: string | null | undefined): string => {
  const digits = (value ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : (value ?? '');
};
/** A stored day in words, for sentences a person reads. */
export const usDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
/** The same for every stored day inside a sentence. */
export const usDays = (text: string) => text.replace(/\b\d{4}-\d{2}-\d{2}\b(?!T)/g, usDay);
