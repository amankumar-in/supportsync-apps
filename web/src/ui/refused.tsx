// The reason a save was refused, while a dialog or panel is open: it stands in the one on top, above its buttons, is scrolled into view and read
// out, and goes when the person saves again or closes. The line under the top bar lies behind a dialog, and a phone does not show it at all.
// With no dialog open the reason goes to that line, as before. Precedent: the error summary of GOV.UK, inside the thing that was sent.
import { useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

interface Said { key: string; content: ReactNode; place: HTMLElement }
let all: Said[] = [];
const listeners = new Set<() => void>();
const set = (next: Said[]) => { all = next; listeners.forEach((l) => l()); };

const OPEN = '.ant-modal-wrap:not([style*="display: none"]) > .ant-modal, .ant-drawer.ant-drawer-open .ant-drawer-section';
/** The dialog or panel a person is in: the highest one, and of two at one height the later. A panel on its way out counts for nothing. */
function top(): HTMLElement | null {
  const height = (e: Element) => Number(getComputedStyle(e.closest('.ant-modal-root > .ant-modal-wrap, .ant-modal-wrap, .ant-drawer') ?? e).zIndex) || 0;
  return [...document.querySelectorAll<HTMLElement>(OPEN)].filter((e) => !e.closest('[class*="-leave"]')).reduce<HTMLElement | null>((best, e) => (!best || height(e) >= height(best) ? e : best), null);
}
const gone = (dialog: HTMLElement) => !dialog.isConnected || !dialog.matches(OPEN) || Boolean(dialog.closest('[class*="-leave"]'));

/** Shows the reason in the dialog on top. Null when none is open. A dialog that closes by itself at once hands the reason to the one under it, or to the usual line (`elsewhere`). */
export function refuseInDialog(key: string, content: ReactNode, elsewhere: () => void): (() => void) | null {
  const dialog = top(); if (!dialog) return null;
  const place = document.createElement('div'); place.className = 'ss-refused-place';
  const buttons = dialog.querySelector('.ant-modal-confirm-btns, .ant-modal-footer, .ant-drawer-footer');
  if (buttons) buttons.before(place); else dialog.querySelector('.ant-modal-body, .ant-drawer-body, .ant-modal-confirm-body-wrapper')?.prepend(place);
  if (!place.isConnected) return null;
  for (const old of all.filter((s) => s.key === key)) old.place.remove();
  set([...all.filter((s) => s.key !== key), { key, content, place }]);
  const shown = Date.now();
  const end = () => { watch.disconnect(); document.removeEventListener('click', again, true); document.removeEventListener('submit', again, true); place.remove(); set(all.filter((s) => s.place !== place)); };
  // The next try says for itself what is wrong with it.
  const again = (e: Event) => { const at = e.target as HTMLElement; if (dialog.contains(at) && (e.type === 'submit' || at.closest('.ant-btn-primary, [type="submit"], [data-saves]'))) end(); };
  const watch = new MutationObserver(() => { if (!gone(dialog)) return; end(); if (Date.now() - shown < 600 && !refuseInDialog(key, content, elsewhere)) elsewhere(); });
  watch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style'] });
  document.addEventListener('click', again, true); document.addEventListener('submit', again, true);
  return end;
}

function One({ said }: { said: Said }) {
  useLayoutEffect(() => { said.place.scrollIntoView({ block: 'nearest' }); }, [said]);
  return createPortal(<div className="ss-refused" role="alert"><Icon name="warning" /><div>{said.content}</div></div>, said.place);
}
export function Refused() {
  const list = useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => all);
  return <>{list.map((s) => <One key={s.key} said={s} />)}</>;
}
