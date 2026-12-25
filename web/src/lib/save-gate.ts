/** A box outside a form that holds something it does not take (ui/number.tsx, platform/pickers.tsx): the button that would save what stands
 *  beside it does nothing and leads to the box. Only that: saving by itself, the clock, another dialog and every other request go on as
 *  always. Inside a form the form's own rule refuses instead. */
const held = new Map<string, Element>();
export const holdBox = (id: string, box: Element | null) => { if (box) held.set(id, box); else held.delete(id); };

const AREA = '.ant-modal, .ant-drawer, .ant-popover';
/** A box that only narrows a list saves nothing. */
const NARROWS = '.ss-list-toolbar, [class*="filter"]';
const SAVES = /^(save|post|submit|record|apply|confirm|sign|send|approve|finish|done|create)\b/i;

if (typeof document !== 'undefined') document.addEventListener('click', (e) => {
  const button = e.target instanceof Element ? e.target.closest('button') : null; if (!button) return;
  const area = button.closest(AREA);
  // In a dialog the main button is its save, whatever it says ("Start count"); on a page it is told by its word, so that "New" stays free.
  if (!(button.type === 'submit' || SAVES.test(button.textContent?.trim() ?? '') || (area && button.classList.contains('ant-btn-primary')))) return;
  const box = [...held.values()].find((b) => b.isConnected && b.closest(AREA) === area && !b.closest(NARROWS));
  if (!box) return;
  e.preventDefault(); e.stopPropagation(); box.scrollIntoView({ block: 'center' }); if (box instanceof HTMLElement) box.focus();
}, true);
