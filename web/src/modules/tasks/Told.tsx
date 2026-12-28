// What a task says, as text. Lines the app wrote one under another ("CHG-000012: the reason") that give the same reason several times are said once, with the
// numbers they hold under it, so that twelve charges with two problems read as two problems. Precedent: how Sentry and Linear group what has one cause.
import { useMemo } from 'react';
import { RichTextView } from '../../lib/richtext';

interface Cause { said: string; of: string[] }
/** The groups, when most of the lines share a few sentences; what stands beside them stays as written. */
function causes(html: string): { groups: Cause[]; rest: string } | null {
  const page = new DOMParser().parseFromString(html, 'text/html'); const by = new Map<string, Cause>(); let lines = 0;
  for (const line of [...page.body.children]) {
    const name = line.firstElementChild; if (line.tagName !== 'P' || name?.tagName !== 'STRONG' || line.children.length !== 1) continue;
    const label = (name.textContent ?? '').replace(/:\s*$/, '').trim(); const said = (line.textContent ?? '').slice((name.textContent ?? '').length).replace(/^[:\s]+/, '').trim();
    // The number a sentence compares with differs from line to line; the reason is the same.
    const key = said.replace(/ \b[A-Z]+\d{4,}\b/g, '').replace(/\b[A-Z]{2,}-\d+\b/g, '#').replace(/\b[A-Z][a-z]{2} \d{1,2}, \d{4}\b/g, 'these dates'); if (!label || !key) continue;
    const group = by.get(key) ?? { said, of: [] }; if (group.said !== said) group.said = key.replace(/#/g, 'another one');
    group.of.push(label); by.set(key, group); lines += 1; line.remove();
  }
  return lines >= 2 && by.size <= lines / 2 ? { groups: [...by.values()], rest: page.body.innerHTML } : null;
}

export function Told({ html, onEdit }: { html: string; /** Selecting the text opens it for writing. */ onEdit?: () => void }) {
  const found = useMemo(() => causes(html), [html]);
  return (
    <section className="tk-part tk-told" aria-label="Description" onDoubleClick={onEdit}>
      {found && <ul className="tk-causes">{found.groups.map((g) => <li key={g.said}><b>{g.of.length}</b><div><p>{g.said}</p><small title={g.of.join(', ')}>{g.of.length > 3 ? `${g.of.slice(0, 2).join(', ')} and ${g.of.length - 2} more` : g.of.join(', ')}</small></div></li>)}</ul>}
      {(!found || found.rest.trim()) && <RichTextView html={found ? found.rest : html} />}
    </section>
  );
}
