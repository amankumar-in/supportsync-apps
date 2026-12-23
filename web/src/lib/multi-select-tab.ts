/**
 * In a drop-down with several choices, Tab leaves the field and changes nothing.
 * The drop-down library treats Tab like Enter: it takes away the choice just made, or adds the first line that nobody chose.
 * One listener for the page, before the library's own, so every such field in the app behaves the same.
 */
export function keepChoicesOnTab(): void {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && e.target instanceof Element && e.target.closest('.ant-select-multiple')) e.stopImmediatePropagation();
  }, true);
}
