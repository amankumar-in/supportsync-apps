// A text box in which a number from the table is a shaded chip. The text keeps the name of the figure, so the number changes with the table and
// nobody retypes it. Typed text around it is free.
import { useEffect, useRef } from 'react';

export type Counts = Record<string, { label: string; now: number; before: number | null }>;
const TOKEN = /\{\{(before\.)?([a-z_]+)\}\}/g;
const numberOf = (c: Counts, before: boolean, key: string) => String((before ? c[key]?.before : c[key]?.now) ?? 0);
export const plainText = (text: string, c: Counts) => text.replace(TOKEN, (_m, b: string | undefined, k: string) => numberOf(c, Boolean(b), k));

function draw(box: HTMLElement, text: string, c: Counts) {
  box.replaceChildren(); let at = 0; const say = (s: string) => { if (s) box.append(document.createTextNode(s)); };
  for (const m of text.matchAll(TOKEN)) { say(text.slice(at, m.index)); const chip = document.createElement('span'); chip.className = 'rq-chip'; chip.contentEditable = 'false'; chip.dataset.token = m[0]; chip.textContent = numberOf(c, Boolean(m[1]), m[2]!); chip.title = `${c[m[2]!]?.label ?? m[2]}${m[1] ? ', the period before' : ''}`; box.append(chip); at = m.index + m[0].length; } say(text.slice(at));
}
function read(node: Node): string { let out = ''; node.childNodes.forEach((n, i) => { if (n.nodeType === Node.TEXT_NODE) out += n.textContent ?? ''; else if (n instanceof HTMLElement) { if (n.dataset.token) out += n.dataset.token; else if (n.tagName === 'BR') out += '\n'; else out += `${i && /^(DIV|P)$/.test(n.tagName) ? '\n' : ''}${read(n)}`; } }); return out.replace(/\u00a0/g, ' '); }

export function FiguredText({ value, counts, onChange, readOnly, label }: { value: string; counts: Counts; onChange?: (v: string) => void; readOnly?: boolean; label: string }) {
  const box = useRef<HTMLDivElement>(null); const last = useRef<string | null>(null); const key = JSON.stringify(counts); const shown = useRef('');
  // Drawn again only for text that did not come from typing here: the cursor would jump otherwise.
  useEffect(() => { if (box.current && (value !== last.current || shown.current !== key)) { draw(box.current, value, counts); last.current = value; shown.current = key; } }, [value, key, counts]);
  return <div ref={box} className={`rq-box${readOnly ? ' is-read' : ''}`} role={readOnly ? undefined : 'textbox'} aria-multiline={readOnly ? undefined : true} aria-label={label} contentEditable={!readOnly} suppressContentEditableWarning spellCheck
    onInput={() => { const t = read(box.current!); last.current = t; onChange?.(t); }} onPaste={(e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); }} />;
}
