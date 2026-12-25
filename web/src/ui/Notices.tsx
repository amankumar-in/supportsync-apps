// The place of everything that appears by itself (a reminder, an arrival, "could not be loaded") and of the notices that follow an action: a line under the
// top bar that takes its own room. Nothing floats over the page, so nothing can cover a button. Precedent: the banner of a mail or calendar program.
import { useLayoutEffect, useRef } from 'react';

/** At most one line stands above a page: a newer one takes the place of the one before. What only informs belongs to Home or the bell.
 *  One element for the life of the page. The notices are drawn into it (App.tsx); the frame on screen gives it its place. */
const host = document.createElement('div');
host.className = 'ss-notices';
const lay = () => { if (!host.isConnected) document.body.append(host); return host; };
export const NOTICES = { getContainer: lay, placement: 'top' as const, stack: false, maxCount: 1 };

export function Notices() {
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    place.current!.append(host);
    // Bars that stay at the top of a page stand below the line, however high it is.
    const root = document.documentElement; const watch = new ResizeObserver(() => root.style.setProperty('--ss-notices', `${host.offsetHeight}px`)); watch.observe(host);
    return () => { watch.disconnect(); root.style.removeProperty('--ss-notices'); host.remove(); };
  }, []);
  return <div ref={place} className="ss-notices-place" />;
}
