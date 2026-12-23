// On a phone the on-screen keyboard takes half the screen. While somebody types, the bar at the bottom steps aside and gives its room to the words.
const TYPES = /^(?:text|search|email|tel|url|number|password|)$/;
const writes = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || (el instanceof HTMLTextAreaElement && !el.readOnly) || (el instanceof HTMLInputElement && TYPES.test(el.type) && !el.readOnly));
export function watchTyping(): void {
  const set = (on: boolean) => { document.documentElement.toggleAttribute('data-typing', on); };
  document.addEventListener('focusin', (e) => set(writes(e.target)));
  // A tap from one field to the next leaves the bar away; it comes back after the tap has landed, so that nothing moves under the finger.
  document.addEventListener('focusout', () => { window.setTimeout(() => set(writes(document.activeElement)), 250); });
}
