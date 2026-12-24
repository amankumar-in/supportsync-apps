/** Replaces ".name " or "#name " that was just finished with its text. Text that was already there is left alone. */
export function expand(before: string, after: string, phrases: Array<{ shortcut: string; text: string }>): string {
  for (const m of after.matchAll(/(^|\s)[.#]([a-z][a-z0-9_-]*)(?=\s)/gi)) {
    const p = phrases.find((x) => x.shortcut === m[2]!.toLowerCase()); if (!p) continue;
    const start = m.index + m[1]!.length; const end = start + m[2]!.length + 1;
    if (before.startsWith(after.slice(0, end + 1))) continue;
    return after.slice(0, start) + p.text + after.slice(end);
  }
  return after;
}
