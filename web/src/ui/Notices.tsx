// The place of everything that appears by itself (a reminder, an arrival, "could not be loaded") and of the notices that follow an action: a line under the
// top bar that takes its own room. Nothing floats over the page, so nothing can cover a button. Precedent: the banner of a mail or calendar program.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** At most one line stands above a page; the others wait behind "and 2 more". What only informs belongs to Home or the bell.
 *  One element for the life of the page. The notices are drawn into it (App.tsx); the frame on screen gives it its place. */
const host = document.createElement('div');
host.className = 'ss-notices';
const lay = () => { if (!host.isConnected) document.body.append(host); return host; };
export const NOTICES = { getContainer: lay, placement: 'top' as const, stack: false, maxCount: 5 };

/** Every line above a page: the passing notices, then what stands while something goes on. */
const linesOf = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.ant-notification-notice'), ...([...(el.querySelector('.fr-going')?.children ?? [])] as HTMLElement[])];

/** Lines that wait behind the one that is shown: how many, and whether the person opened them. An error leads before anything else (`leads`). */
export function useRest(box: RefObject<HTMLElement | null>) {
  const [rest, setRest] = useState(0); const [open, setOpen] = useState(false); const [lead, setLead] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = box.current; if (!el) return undefined;
    const see = () => {
      const all = linesOf(el); const lead = leads(all) ?? all[0];
      for (const x of all) { if (x === lead) x.removeAttribute('data-waits'); else x.setAttribute('data-waits', ''); }
      setRest(Math.max(0, all.length - 1)); if (all.length < 2) setOpen(false); setLead(lead ?? null);
    };
    see(); const watch = new MutationObserver(see); watch.observe(el, { childList: true, subtree: true }); return () => watch.disconnect();
  }, [box]);
  return { rest, open, lead, toggle: () => setOpen(!open) };
}
export const RestButton = ({ rest, open, toggle }: { rest: number; open: boolean; toggle: () => void }) => (rest > 0 ? <button type="button" className="fr-waits" aria-expanded={open} onClick={toggle}>{open ? 'Show one' : `and ${rest} more`}</button> : null);

/** Which line leads: an error stays until the person closes or solves it, so it comes before anything else; then a line that stays while work goes on; then the newest passing line. */
const leads = (all: HTMLElement[]) => all.find((x) => x.matches('.ant-notification-notice') && (x.matches('.ss-danger') || x.querySelector('.ss-danger, [class*="icon-error"]') || /-error(\s|$)/.test(x.className))) ?? all.find((x) => !x.matches('.ant-notification-notice')) ?? all.findLast((x) => x.matches('.ant-notification-notice'));

export function Notices() {
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    place.current!.append(host);
    // Bars that stay at the top of a page stand below the line, however high it is.
    const root = document.documentElement; const watch = new ResizeObserver(() => root.style.setProperty('--ss-notices', `${host.offsetHeight}px`)); watch.observe(host);
    // The line stays under the top bar as high as the bar really is: a page that has the whole phone has no bar, and the line then stays at the very top.
    const bar = place.current!.closest('.fr-body')?.querySelector<HTMLElement>(':scope > .fr-top');
    const barWatch = new ResizeObserver(() => root.style.setProperty('--ss-bar-shown', `${bar!.offsetHeight}px`)); if (bar) barWatch.observe(bar);
    return () => { watch.disconnect(); barWatch.disconnect(); root.style.removeProperty('--ss-notices'); root.style.removeProperty('--ss-bar-shown'); host.remove(); };
  }, []);
  return <div ref={place} className="ss-notices-place" />;
}
