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
