// A conversation opens at its newest message, fully in view, and stays there while the room for it changes: lines that
// arrive late, pictures and fonts that find their height, a field to answer that grows. Scrolling up to read ends that,
// until the person is back at the end. Precedent: the message lists of Front and of iMessage.
import { useEffect, type RefObject } from 'react';

const AT_END = 40;

/** `key` names the conversation, so that another one starts at its end again; `count` changes when a message arrives. */
export function useStickToEnd(scroller: RefObject<HTMLElement | null>, key: string, count: number, off = false): void {
  useEffect(() => {
    const box = scroller.current; if (!box || off) return undefined;
    let stuck = true;
    const end = () => { if (stuck) box.scrollTo({ top: box.scrollHeight }); };
    const read = () => { stuck = box.scrollHeight - box.scrollTop - box.clientHeight < AT_END; };
    const sizes = new ResizeObserver(end);
    sizes.observe(box); for (const child of box.children) sizes.observe(child);
    box.addEventListener('scroll', read, { passive: true });
    end();
    return () => { sizes.disconnect(); box.removeEventListener('scroll', read); };
  }, [scroller, key, count, off]);
}
