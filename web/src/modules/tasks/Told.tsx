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

/** How the question of a workflow step is answered ("Answered from …", "Answer on the workflow: …"). The button of the task does just that, so the line stands under Details and the text says only what the work is. */
const ANSWERED = /(^|\? )(Answered from |Answer on the workflow: |Select an outcome on the workflow: )/;
export function howAnswered(html: string): { rest: string; how: string | null } {
  // What the app writes stands in paragraphs parted by an empty line; what a person wrote in the editor has its own marks and is left alone.
  const parts = html.split('<br><br>'); const how = parts.filter((x) => ANSWERED.test(x) && !x.includes('<'));
  return how.length && how.length < parts.length ? { rest: parts.filter((x) => !how.includes(x)).join('<br><br>'), how: new DOMParser().parseFromString(how.join(' '), 'text/html').body.textContent!.replace(/^.*\? (?=\S)/, '') } : { rest: html, how: null };
}

export function Told({ html, onEdit }: { html: string; /** Selecting the text opens it for writing. */ onEdit?: () => void }) {
  // Of plain words in two lines, the first says where it stands and the second what to do: an empty line parts them.
  const found = useMemo(() => causes(html), [html]); const spaced = /^[^<]*<br>[^<]*$/.test(html) ? html.replace('<br>', '<br><br>') : html;
  return (
    <section className="tk-told" aria-label="Description" onDoubleClick={onEdit}>
      {found && <ul className="tk-causes">{found.groups.map((g) => <li key={g.said}><b>{g.of.length}</b><div><p>{g.said}</p><small title={g.of.join(', ')}>{g.of.length > 3 ? `${g.of.slice(0, 2).join(', ')} and ${g.of.length - 2} more` : g.of.join(', ')}</small></div></li>)}</ul>}
      {(!found || found.rest.trim()) && <RichTextView html={found ? found.rest : spaced} />}
    </section>
  );
}
