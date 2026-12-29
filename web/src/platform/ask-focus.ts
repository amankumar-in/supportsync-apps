// Where the person is, for “Ask” in the header: any page marks a part of itself with data-ask="key=id;key=name", and the question carries the marks
// of the part last used on that page. Only names and ids travel; the server reads the words itself, with the person's own rights.
let last: { path: string; at: HTMLElement } | null = null;
if (typeof document !== 'undefined') document.addEventListener('focusin', (e) => { const at = (e.target as HTMLElement).closest?.<HTMLElement>('[data-ask]'); if (at) last = { path: window.location.pathname, at }; });

export function askFocus(): string | undefined {
  const used = last && last.path === window.location.pathname && last.at.isConnected ? last.at : null;
  return (used ?? document.querySelector<HTMLElement>('[data-ask]'))?.dataset.ask;
}

/** Opens the assistant from a page's own button (a phone page without the floating one). */
export const ASK = 'ss:ask';
export const openAsk = (): void => { window.dispatchEvent(new Event(ASK)); };
