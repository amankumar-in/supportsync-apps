// Ctrl+Enter (Cmd+Enter on a Mac) presses the main button of what a person is writing in: a comment, a dialog, a drawer or a form. One place for the whole app, so that no screen has to
// think of it. A button that deletes is never pressed this way. Precedents: Gmail, Slack, GitHub.
const EDGES = 'form, .ant-modal, .ant-drawer, .ant-popover'; const PLACES = `[data-composer], ${EDGES}`;
/** The last main button that belongs to this place and not to a form or dialog inside it. */
const buttonIn = (place: Element) => [...place.querySelectorAll<HTMLButtonElement>('button.ant-btn-primary:not(:disabled):not(.ant-btn-dangerous):not(.ant-btn-loading)')]
  .filter((b) => b.offsetParent && (!place.matches(EDGES) || b.closest(EDGES) === place)).at(-1);

export function submitByKey(): void {
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.defaultPrevented || e.isComposing || !(e.target instanceof HTMLElement)) return;
    if (!e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    for (let place = e.target.closest(PLACES); place; place = place.parentElement?.closest(PLACES) ?? null) {
      const button = buttonIn(place); if (!button) continue;
      // A typed date counts when its field is left (platform/pickers.tsx).
      if (e.target.closest('.ant-picker')) e.target.blur();
      e.preventDefault(); button.click(); return;
    }
  });
}
