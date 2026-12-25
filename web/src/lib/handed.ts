// A form or a signature that a member fills in on a staff device. From the moment its page opens, the staff sign-in in this
// browser is locked (api: documents/handover.ts). The person holding the device must never be shown a page of staff:
// the app of staff is unloaded when the device is handed over, and a way back into it leads to the handed page again.
const KEY = 'ss-handed';

/** Opens the page for the member in place of the app. Nothing of the staff app stays loaded behind it, so none of its requests can answer for it. */
export function handOver(path: string): void {
  try { sessionStorage.setItem(KEY, path); } catch { /* A browser without storage still opens the page. */ }
  window.location.replace(path);
}

/** The page this device was handed over with, while its turn lasts. */
export function handedPage(): string | null {
  try { return sessionStorage.getItem(KEY); } catch { return null; }
}

/** The turn is over, or staff took the device back. */
export function handedBack(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* Nothing was kept. */ }
}

/** The pages a device is handed over with. A locked staff sign-in never takes somebody away from them. */
export const handedKind = (pathname: string): boolean => /^\/(?:form|sign|check-in)\//.test(pathname);

/** Where a refused request of the locked staff sign-in leads: back to the handed page, or to the unlock page when no turn is going on. Null: stay. */
export function whenLocked(pathname: string): string | null {
  if (handedKind(pathname)) return null;
  return handedPage() ?? '/sign/unlock';
}
