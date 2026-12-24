// Red wavy lines under unknown words, in the two kinds of long text fields. An editor for formatted text shows them through the browser's own highlights, which
// change nothing in the page. A plain text box can show none, so an invisible copy of its text lies exactly over it and carries the lines (as Grammarly and
// LanguageTool do): it catches no clicks and is hidden from screen readers.
import { wrongWords } from './dictionary';
import { marksOf, wordsOf, type Mark } from './words';

const COPIED = ['font', 'fontKerning', 'fontFeatureSettings', 'letterSpacing', 'wordSpacing', 'lineHeight', 'textIndent', 'textTransform', 'textAlign', 'tabSize', 'direction', 'paddingTop', 'paddingBottom', 'paddingLeft'] as const;
interface Box { copy: HTMLElement | null; marks: Mark[]; ranges: Range[]; text: string; place: string; asked: number }
const boxes = new Map<HTMLElement, Box>(); let own: ReadonlySet<string> = new Set(); let timer: ReturnType<typeof setInterval> | null = null;
const canHighlight = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';
const isPlain = (el: HTMLElement): el is HTMLTextAreaElement => el instanceof HTMLTextAreaElement;

/** The long text field an event happened in: a plain text box, or an editor for formatted text. */
export function fieldOf(at: EventTarget | null): HTMLElement | null {
  const el = at instanceof HTMLTextAreaElement ? at : at instanceof Element ? at.closest<HTMLElement>('[contenteditable="true"]') : null; return el && writable(el) ? el : null;
}
export const writable = (el: HTMLElement): boolean => el.isConnected && (isPlain(el) ? !el.readOnly && !el.disabled : el.isContentEditable);
/** Whether this field is ours to check: staff write English in it, and nobody turned its spell check off. */
export const checked = (el: HTMLElement | null): el is HTMLElement => el !== null && (isPlain(el) || canHighlight) && (boxes.has(el) || el.getAttribute('spellcheck') !== 'false') && (el.closest('[lang]')?.getAttribute('lang') || 'en').startsWith('en');

export function watch(el: HTMLElement): void {
  if (boxes.has(el) || !el.parentElement) return; let copy: HTMLElement | null = null;
  if (isPlain(el)) { copy = document.createElement('div'); copy.className = 'wr-copy'; copy.setAttribute('aria-hidden', 'true'); el.parentElement.append(copy); }
  boxes.set(el, { copy, marks: [], ranges: [], text: '', place: '', asked: 0 }); void look(el); timer ??= setInterval(() => { for (const x of boxes.keys()) refresh(x); }, 400);
}
const drop = (el: HTMLElement, b: Box): void => { b.copy?.remove(); boxes.delete(el); el.setAttribute('spellcheck', 'true'); if (!b.copy) highlight(); };
export function unwatchAll(): void { for (const [el, b] of boxes) drop(el, b); if (timer) clearInterval(timer); timer = null; }
export function setOwnWords(words: string[]): void { own = new Set(words); for (const el of boxes.keys()) void look(el); }

/** A form may change the text, the size or the place of a field without telling anybody. */
export function refresh(el: HTMLElement): void {
  const b = boxes.get(el); if (!b) return; if (!writable(el)) { drop(el, b); return; }
  if (textOf(el).text !== b.text || b.ranges.some((r, i) => r.toString() !== b.marks[i]?.word)) void look(el); else if (isPlain(el)) place(el, b);
}
/** The word at the cursor waits while it is typed; it is looked up once the field is left. */
export const left = (el: HTMLElement): void => { void look(el); };

async function look(el: HTMLElement): Promise<void> {
  const b = boxes.get(el); if (!b) return; const { text, spots } = textOf(el); b.text = text; const turn = (b.asked += 1);
  const words = wordsOf(text, cursor(el)); const wrong = await wrongWords(words.map((w) => w.word));
  if (!wrong || b.asked !== turn || !boxes.has(el)) return; el.setAttribute('spellcheck', 'false'); b.marks = marksOf(words, wrong, own);
  if (isPlain(el)) { draw(b); b.place = ''; place(el, b); } else { b.ranges = b.marks.map((m) => rangeOf(spots, m.start, m.end)); highlight(); }
}

// ---------- The text of a field, and places in it ----------

interface Spot { node: Text; start: number }
const BLOCK = 'p, li, td, th, h1, h2, h3, h4, blockquote, div';
/** The words of an editor in one string, with a line break between paragraphs. What cannot be typed in (a filled-in fact, a goal) is no part of it. */
function textOf(el: HTMLElement): { text: string; spots: Spot[] } {
  if (isPlain(el)) return { text: el.value, spots: [] }; const spots: Spot[] = []; let text = ''; let block: Element | null = null;
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, (n) => (n.parentElement?.isContentEditable ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT));
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) { const inside = n.parentElement!.closest(BLOCK); if (inside !== block) { block = inside; text += '\n'; } spots.push({ node: n, start: text.length }); text += n.data; }
  return { text, spots };
}
function rangeOf(spots: Spot[], from: number, to: number): Range {
  const range = document.createRange(); const at = (i: number, end: boolean) => { const s = spots.findLast((x) => (end ? x.start < i : x.start <= i))!; return [s.node, i - s.start] as const; };
  range.setStart(...at(from, false)); range.setEnd(...at(to, true)); return range;
}
/** Where the cursor stands in the text, when nothing is selected and the field is in use. */
function cursor(el: HTMLElement): number | null {
  if (isPlain(el)) return document.activeElement === el && el.selectionStart === el.selectionEnd ? el.selectionStart : null;
  const s = document.getSelection(); if (!s?.isCollapsed || !s.anchorNode || !el.contains(document.activeElement)) return null; const spot = textOf(el).spots.find((x) => x.node === s.anchorNode); return spot ? spot.start + s.anchorOffset : null;
}

// ---------- The lines ----------

function highlight(): void { if (canHighlight) CSS.highlights.set('wr-bad', new Highlight(...[...boxes.values()].flatMap((b) => b.ranges))); }
function draw(b: Box): void {
  const out: Node[] = []; let at = 0;
  for (const m of b.marks) { const s = document.createElement('span'); s.className = 'wr-bad'; s.textContent = b.text.slice(m.start, m.end); out.push(document.createTextNode(b.text.slice(at, m.start)), s); at = m.end; }
  b.copy!.replaceChildren(...out, document.createTextNode(`${b.text.slice(at)}\n`));
}
function place(el: HTMLTextAreaElement, b: Box): void {
  const copy = b.copy!; copy.hidden = !b.marks.length; if (!b.marks.length) return; const r = el.getBoundingClientRect(); const c = copy.getBoundingClientRect(); const now = `${r.width} ${r.height} ${Math.round(r.left - c.left)} ${Math.round(r.top - c.top)}`;
  if (now !== b.place) {
    const s = getComputedStyle(el); const to = copy.style; for (const k of COPIED) to[k] = s[k];
    const [side, top] = [parseFloat(s.borderLeftWidth) || 0, parseFloat(s.borderTopWidth) || 0]; to.width = `${el.clientWidth}px`; to.height = `${el.clientHeight}px`; to.paddingRight = s.paddingRight;
    const o = copy.getBoundingClientRect(); to.left = `${(parseFloat(to.left) || 0) + r.left + side - o.left}px`; to.top = `${(parseFloat(to.top) || 0) + r.top + top - o.top}px`;
    const n = copy.getBoundingClientRect(); b.place = `${r.width} ${r.height} ${Math.round(r.left - n.left)} ${Math.round(r.top - n.top)}`;
  }
  if (copy.scrollTop !== el.scrollTop) copy.scrollTop = el.scrollTop;
}

/** The marked word at a point of the screen, or at the cursor when the menu was asked for with the keyboard. */
export function markAt(el: HTMLElement, x: number, y: number, keyboard: boolean): { mark: Mark; at: DOMRect } | null {
  const b = boxes.get(el); if (!b || b.text !== textOf(el).text) return null; const drawn: Array<{ getClientRects(): DOMRectList }> = b.copy ? [...b.copy.querySelectorAll('.wr-bad')] : b.ranges; const caret = keyboard ? cursor(el) : null;
  for (const [i, m] of b.marks.entries()) for (const r of drawn[i]?.getClientRects() ?? []) if (keyboard ? caret !== null && caret >= m.start && caret <= m.end : x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 2 && y <= r.bottom + 4) return { mark: m, at: r };
  return null;
}

// ---------- Typing for the person ----------

/** Puts text where the cursor is as if it had been typed: the form hears of it, and Undo takes it back. */
export function typeInto(el: HTMLElement, text: string): void {
  el.focus(); if (document.execCommand('insertText', false, text) || !isPlain(el)) return;
  el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end'); el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
}
/** Puts another word in the place of a marked one, unless the text changed meanwhile. */
export function correct(el: HTMLElement, mark: Mark, word: string): void {
  const { text, spots } = textOf(el); if (!writable(el) || text.slice(mark.start, mark.end) !== mark.word) return; el.focus();
  if (isPlain(el)) el.setSelectionRange(mark.start, mark.end); else { const s = document.getSelection(); s?.removeAllRanges(); s?.addRange(rangeOf(spots, mark.start, mark.end)); }
  typeInto(el, word);
}
/** The text before and after the cursor, in the same paragraph. */
export function around(el: HTMLElement): { before: string; after: string } {
  if (isPlain(el)) return { before: el.value.slice(0, el.selectionStart), after: el.value.slice(el.selectionEnd) };
  const at = cursor(el); if (at === null) return { before: '', after: '' }; const { text } = textOf(el); return { before: text.slice(0, at), after: text.slice(at) };
}
