/** A number with its word, right for one: count(1, 'charge') is "1 charge", count(3, 'charge') is "3 charges". */
export function count(n: unknown, one: string, many = `${one}s`): string {
  const value = Number(n ?? 0);
  return `${typeof n === 'string' ? n : value.toLocaleString('en-US')} ${value === 1 ? one : many}`;
}
