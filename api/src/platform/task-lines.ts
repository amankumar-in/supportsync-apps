// What the app writes into a task, laid out as a person would write it: one thing to a line, a bold label before each fact,
// and a link that opens the screen where the work is done, never an address as words.

/** A sentence, a labeled fact, or a link to a screen of the app. */
export type Line = string | [label: string, value: string] | { open: string; to: string };

const safe = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The lines as formatted text for a task. Empty ones are left out; `words` can tidy each piece of text, never an address. */
export function taskLines(lines: Array<Line | null | undefined | false>, words: (s: string) => string = (s) => s): string {
  return lines.flatMap((line) => {
    if (!line) return [];
    if (typeof line === 'string') return line.split('\n').filter((part) => part.trim()).map((part) => `<p>${safe(words(part))}</p>`);
    if (Array.isArray(line)) return line[1] ? [`<p><strong>${safe(line[0])}:</strong> ${safe(words(line[1]))}</p>`] : [];
    return [`<p><a href="${safe(line.to)}">${safe(line.open)}</a></p>`];
  }).join('');
}
