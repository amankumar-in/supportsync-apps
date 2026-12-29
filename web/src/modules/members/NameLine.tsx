// The name and allergies of a member in the top bar of a phone (design/member-pages/top-bar; precedent: the title of a page in Notion and in Attio on a phone,
// which runs out under its icons). A line that fits stands still. One that is cut fades out before the icons; a tap takes the icons away and the fade travels
// to the edge. What does not fit even then goes on over further lines, over the page: nothing below moves. Only opacity, transform, the mask and clips move.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';

/** The icons of the bar that give way to the name. The bell of somebody in danger never does. */
const icons = (header: Element): Element[] => [...header.querySelectorAll('.fr-kit > .fr-look, .fr-tools > :not(.fr-ask), .fr-reach')].filter((el) => !el.matches('.ss-sos') && !el.querySelector('.ss-sos'));

export function NameLine({ name, label, onWho, expanded, under }: { name: ReactNode; /** The full name and what stands by it, as it is read aloud. */ label: string; /** Opens the sheet with who this is. */ onWho: () => void; expanded: boolean; /** The allergy line. */ under: (tap: () => void) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null); const lines = useRef<HTMLDivElement>(null); const after = useRef<number>(0);
  const [cut, setCut] = useState(false); const [open, setOpen] = useState(false); const { pathname, search } = useLocation();

  const measure = useCallback(() => {
    const at = box.current; const text = lines.current; const header = at?.closest('.fr-top'); const kit = header?.querySelector('.fr-kit');
    if (!at || !text || !header || !kit || at.hasAttribute('data-wrap')) return;
    const here = at.getBoundingClientRect(); const bar = header.getBoundingClientRect(); const bell = header.querySelector('.fr-tools .ss-sos'); const gap = 8;
    const edge = kit.getBoundingClientRect().left - gap - here.left; const full = (bell ? bell.getBoundingClientRect().left : bar.right) - gap - here.left;
    at.style.setProperty('--mn-full', `${full}px`); at.style.setProperty('--mn-closed', `${edge}px`); at.style.setProperty('--mn-top', `${(here.height - text.offsetHeight) / 2}px`);
    // Measured by what the words take, never by their number.
    setCut([...text.querySelectorAll<HTMLElement>('button')].some((b) => b.offsetWidth > edge + 0.5));
  }, []);
  useLayoutEffect(measure);
  useEffect(() => {
    const header = box.current?.closest('.fr-top'); const kit = header?.querySelector('.fr-kit'); if (!header || !kit) return undefined;
    const watch = new ResizeObserver(measure); for (const el of [header, kit, lines.current!]) watch.observe(el);
    void document.fonts?.ready.then(measure);
    return () => watch.disconnect();
  }, [measure]);

  const shut = useCallback(() => setOpen(false), []);
  useEffect(() => { shut(); }, [pathname, search, shut]);
  const turn = () => {
    const at = box.current!; const text = lines.current!;
    if (!open && !at.hasAttribute('data-wrap')) {
      // The further lines are laid out unseen first, so that the clip can come down over them.
      const tall = () => [text.querySelector('h1'), text.querySelector<HTMLElement>('.mc-allergy')].map((el) => el?.offsetHeight ?? 0);
      const [name = 0, below = 0] = tall(); at.setAttribute('data-still', ''); at.setAttribute('data-wrap', '');
      const [wholeName = 0, wholeBelow = 0] = tall();
      at.style.setProperty('--mn-more-name', `${Math.max(0, wholeName - name)}px`); at.style.setProperty('--mn-more-under', `${Math.max(0, wholeBelow - below)}px`);
      const header = at.closest('.fr-top')!.getBoundingClientRect(); const here = at.getBoundingClientRect(); const bottom = text.getBoundingClientRect().bottom;
      at.style.setProperty('--mn-drop', `${bottom > header.bottom ? bottom - header.bottom + 8 : 0}px`);
      at.style.setProperty('--mn-under-bar', `${header.bottom - here.top}px`); at.style.setProperty('--mn-left', `${here.left - header.left}px`); at.style.setProperty('--mn-bar', `${header.width}px`);
      void text.offsetHeight; at.removeAttribute('data-still'); void text.offsetHeight;
    }
    setOpen(!open);
  };
  useLayoutEffect(() => {
    const at = box.current!; const header = at.closest('.fr-top') as HTMLElement | null; if (!header) return undefined;
    window.clearTimeout(after.current);
    if (!open) {
      // The lines go back to one each only when the edge is back: what still shows does not jump.
      if (at.hasAttribute('data-wrap')) after.current = window.setTimeout(() => { at.removeAttribute('data-wrap'); measure(); }, 260);
      return undefined;
    }
    at.setAttribute('data-open', ''); header.setAttribute('data-named', ''); for (const el of icons(header)) el.setAttribute('inert', '');
    const out = (e: Event) => { if (!at.contains(e.target as Node)) shut(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') shut(); };
    document.addEventListener('pointerdown', out, true); document.addEventListener('keydown', key); document.addEventListener('scroll', shut, true);
    return () => {
      at.removeAttribute('data-open'); header.removeAttribute('data-named'); for (const el of header.querySelectorAll('[inert]')) el.removeAttribute('inert');
      document.removeEventListener('pointerdown', out, true); document.removeEventListener('keydown', key); document.removeEventListener('scroll', shut, true);
    };
  }, [open, shut, measure]);
  useEffect(() => () => window.clearTimeout(after.current), []);

  const long = cut || open; const tap = long ? turn : onWho;
  return (
    <div className="mc-name mn" ref={box} data-cut={long ? '' : undefined}>
      <span className="mn-drop" aria-hidden="true" />
      <div className="mn-lines" ref={lines}>
        <h1><button type="button" aria-haspopup={long ? undefined : 'dialog'} aria-expanded={long ? open : expanded} aria-label={`${label}. ${long ? (open ? 'Show less' : 'Show all of it') : 'Show who this is'}`} onClick={tap}>{name}</button></h1>
        {under(tap)}
      </div>
    </div>
  );
}
