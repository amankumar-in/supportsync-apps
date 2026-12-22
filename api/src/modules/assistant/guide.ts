// The app's pages and its help manual, for the assistant. Both are written by the web app and copied here by
// scripts/assistant-inputs.sh, so there is one manual and one menu.
import guide from './guide.json' with { type: 'json' };

export interface HelpTopic { title: string; words?: string; parts: Array<{ title?: string; steps?: string[]; text?: string[] }> }
const data = guide as { pages: Array<{ label: string; path: string }>; help: HelpTopic[] };
export const pages = () => data.pages;
export function helpTopics(search: string): HelpTopic[] {
  const want = search.toLowerCase().split(/[^a-z0-9-]+/).filter((w) => w.length > 2); const scored = data.help.map((h) => { const head = `${h.title} ${h.words ?? ''}`.toLowerCase(); const all = JSON.stringify(h).toLowerCase(); return { h, n: want.reduce((s, w) => s + (head.includes(w) ? 3 : all.includes(w) ? 1 : 0), 0) }; });
  return scored.filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 3).map((x) => x.h);
}
