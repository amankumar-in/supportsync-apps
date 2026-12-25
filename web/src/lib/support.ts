// The server says in a header when what somebody just wrote may mean that a person is in danger (api modules/crisis/door.ts). The page shows how to get help at once (ui/SupportNow.tsx).
export const SUPPORT_EVENT = 'supportsync:support-now';
export interface Support { /** The agency's own crisis line. */ line: string | null; /** An agency got it, so its team knows. */ told: boolean }
/** What the page heard last, so that the end of a form can keep showing it. */
export function onSupport(show: (s: Support) => void): () => void { const hear = (e: Event) => show((e as CustomEvent<Support>).detail); window.addEventListener(SUPPORT_EVENT, hear); return () => window.removeEventListener(SUPPORT_EVENT, hear); }
export function hearSupport(response: Response): void {
  const said = response.headers.get('x-support-now'); if (said) window.dispatchEvent(new CustomEvent<Support>(SUPPORT_EVENT, { detail: { line: response.headers.get('x-support-line'), told: said === 'told' } }));
}
