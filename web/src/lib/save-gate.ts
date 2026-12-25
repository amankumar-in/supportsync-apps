/** A box outside a form that holds something it does not take (ui/number.tsx, platform/pickers.tsx): the button that would save what stands
 *  beside it does nothing and leads to the box. Only that: saving by itself, the clock, another dialog and every other request go on as
 *  always. Inside a form the form's own rule refuses instead. */
const held = new Map<string, Element>();
export const holdBox = (id: string, box: Element | null) => { if (box) held.set(id, box); else held.delete(id); };

const AREA = '.ant-modal, .ant-drawer, .ant-popover';
/** A box that only narrows a list saves nothing, and one under `data-saves-itself` saves on its own: no button beside it waits for them. */
const NARROWS = '.ss-list-toolbar, [class*="filter"]';

if (typeof document !== 'undefined') document.addEventListener('click', (e) => {
  const button = e.target instanceof Element ? e.target.closest('button') : null; if (!button) return;
  const area = button.closest(AREA);
  // Told by how the button is made, never by its words, which change with the language: the main button, a form's own, and one marked `data-saves`.
  if (!(button.type === 'submit' || button.classList.contains('ant-btn-primary') || button.hasAttribute('data-saves'))) return;
  const box = [...held.values()].find((b) => b.isConnected && b.closest(AREA) === area && !b.closest(`${NARROWS}, [data-saves-itself]`));
  if (!box) return;
  e.preventDefault(); e.stopPropagation(); box.scrollIntoView({ block: 'center' }); if (box instanceof HTMLElement) box.focus();
}, true);
