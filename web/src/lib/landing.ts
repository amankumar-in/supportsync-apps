// A page of work opens where work waits. Precedent: a mail client opens the folder with unread mail, not an empty one.
// When the address names no tab and the usual one is empty, the first tab in `order` with something in it is shown.
// A tab somebody chose stands in the address and is never changed.
export function landing<T extends string>(asked: T | null, usual: T, order: readonly T[], counts: Partial<Record<T, number | null | undefined>> | undefined): T {
  if (asked) return asked;
  if (!counts || Number(counts[usual] ?? 0) > 0) return usual;
  return order.find((key) => Number(counts[key] ?? 0) > 0) ?? usual;
}
