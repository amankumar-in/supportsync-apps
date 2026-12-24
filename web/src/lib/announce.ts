/** Tells a screen reader about a change that is only seen, such as “Sending” and “Sent” (WCAG 4.1.3). One place for the whole page; a refusal interrupts, everything else waits its turn. */
const place = (loud: boolean): HTMLElement => {
  const id = loud ? 'ss-say-now' : 'ss-say'; const found = document.getElementById(id); if (found) return found;
  const made = document.createElement('div'); made.id = id; made.className = 'ss-sr-only'; made.setAttribute('role', loud ? 'alert' : 'status'); made.setAttribute('aria-live', loud ? 'assertive' : 'polite'); document.body.append(made); return made;
};
export function announce(words: string, loud = false): void {
  const to = place(loud); to.textContent = '';
  // The same words twice are heard twice only when the place was empty in between; a new place needs a moment before it is watched.
  window.setTimeout(() => { to.textContent = words; }, 80);
}
