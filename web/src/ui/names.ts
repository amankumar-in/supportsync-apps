// What a screen reader needs and the library leaves out, for the whole app in one place (WCAG 1.3.1, 2.4.6, 4.1.2). It looks once after the page changed and adds only
// attributes, so that no screen has to remember it:
// 1. A field takes the label that stands beside it. The library ties a label only to a field that the form saves, not to one that keeps its value elsewhere.
// 2. A field without a label is named by its placeholder ("Author"), also after something was chosen and the placeholder is gone.
// 3. A heading is never two levels below the one before it.
// 4. The funnel in the head of a table has a name, and the color button does not carry a mark for fields.
const CONTROL = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, [role=radiogroup], [role=combobox]';
const named = (e: Element) => e.hasAttribute('aria-label') || e.hasAttribute('aria-labelledby') || Boolean((e as HTMLInputElement).labels?.length) || e.hasAttribute('title');
let made = 0;

function nameFields(root: ParentNode): void {
  for (const e of root.querySelectorAll(CONTROL)) {
    if (named(e)) continue; const item = e.closest('.ant-form-item'); const label = item?.querySelector<HTMLLabelElement>('.ant-form-item-label > label');
    if (label && label.closest('.ant-form-item') === item) { label.id ||= `label-${++made}`; e.setAttribute('aria-labelledby', label.id); continue; }
    const words = e.getAttribute('placeholder') || e.closest('.ant-select')?.querySelector('.ant-select-placeholder')?.textContent; if (words?.trim()) e.setAttribute('aria-label', words.trim());
  }
}
/** Each page and each dialog starts anew. What we set ourselves is worked out again, because the heading before it may have gone. */
function orderHeadings(): void {
  const before = new Map<Element, number>();
  for (const h of document.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')) {
    if (h.hasAttribute('aria-level') && !h.dataset.level) continue; if (!h.getClientRects().length) continue;
    const place = h.closest('[role=dialog]') ?? document.body; const own = Number(h.tagName[1]); const last = before.get(place) ?? (place === document.body ? 0 : 1); const level = Math.min(own, last + 1); before.set(place, level);
    if (level === own) { if (h.dataset.level) { h.removeAttribute('aria-level'); delete h.dataset.level; } } else if (h.dataset.level !== String(level)) { h.setAttribute('aria-level', String(level)); h.dataset.level = String(level); }
  }
}
function parts(): void {
  for (const e of document.querySelectorAll('.ant-table-filter-trigger:not([aria-label])')) e.setAttribute('aria-label', 'Filter');
  for (const e of document.querySelectorAll('.ant-color-picker-trigger[aria-required]')) e.removeAttribute('aria-required');
}
/** Where only the head opens a section, its arrow is a second button for the same thing: it stays for the mouse and is left out for everybody else. */
function arrows(): void {
  for (const e of document.querySelectorAll<HTMLElement>('.ant-collapse-collapsible-header > .ant-collapse-expand-icon[role=button]:not([aria-hidden])')) { e.setAttribute('aria-hidden', 'true'); e.tabIndex = -1; }
}
/** A button or link that shows only an icon says what it does when the mouse rests on it: its accessible name becomes its hint. One place for the whole app; a screen adds no `title` for this. */
function hint(e: PointerEvent): void {
  if (e.pointerType !== 'mouse' || !(e.target instanceof Element)) return;
  const b = e.target.closest<HTMLElement>('button[aria-label], a[aria-label], [role=button][aria-label]');
  if (!b || b.title || b.hasAttribute('aria-describedby') || b.innerText.trim()) return;
  b.title = b.getAttribute('aria-label') ?? '';
}
/** Started once, where the app starts. */
export function keepNames(): void {
  let waiting = 0; const look = () => { waiting = 0; nameFields(document); orderHeadings(); parts(); arrows(); };
  document.addEventListener('pointerover', hint, { passive: true });
  new MutationObserver(() => { waiting ||= window.setTimeout(look, 120); }).observe(document.body, { childList: true, subtree: true });
}
