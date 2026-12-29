// The name and allergies of a member in the top bar of a phone (design/member-pages/top-bar; precedent: the title of a page in Notion and in Attio on a phone,
// which runs out under its icons). A line that fits stands still. One that is cut fades out before the icons; a tap takes the icons away and the fade travels
// to the edge. What does not fit even then goes on over further lines, over the page: nothing below moves. Only opacity, transform, the mask and clips move.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';

/** The icons of the bar that give way to the name. The bell of somebody in danger never does. */
// The line stands in the bar of the app, or in the own line of a page that is written on.
const barOf = (at: Element | null) => at?.closest('.fr-top') ?? at?.closest('.mc-bar') ?? null;
const kitOf = (header: Element | null | undefined) => header?.querySelector('.fr-kit, .mc-do') ?? null;
const icons = (header: Element): Element[] => [...header.querySelectorAll('.fr-kit > .fr-look, .fr-tools > :not(.fr-ask), .fr-reach, .mc-do > *')].filter((el) => !el.matches('.ss-sos') && !el.querySelector('.ss-sos'));

export function NameLine({ name, label, onWho, expanded, under }: { name: ReactNode; /** The full name and what stands by it, as it is read aloud. */ label: string; /** Opens the sheet with who this is. */ onWho: () => void; expanded: boolean; /** The allergy line, a button: it does what the name does. */ under: ReactNode }) {
  const box = useRef<HTMLDivElement>(null); const lines = useRef<HTMLDivElement>(null); const after = useRef<number>(0);
  const [cut, setCut] = useState(false); const [open, setOpen] = useState(false); const { pathname, search } = useLocation();

  const measure = useCallback(() => {
    const at = box.current; const text = lines.current; const header = barOf(at) as HTMLElement | null; const kit = kitOf(header);
    if (!at || !text || !header || !kit || at.hasAttribute('data-wrap')) return;
    const here = at.getBoundingClientRect(); const bar = header.getBoundingClientRect(); const bell = header.querySelector<HTMLElement>('.ss-sos'); const gap = 8;
    // Before the icons the words stop close: a name that nearly fits is not faded for a few pixels of air.
    const edge = kit.getBoundingClientRect().left - gap / 2 - here.left;
    // The bell of somebody in danger glides to the right edge while the name is open, so that the name has nearly the whole line.
    let full = bar.right - gap - here.left; let glide = 0;
    if (bell) { const b = bell.getBoundingClientRect(); const moved = new DOMMatrix(getComputedStyle(bell).transform).m41; glide = Math.max(0, bar.right - gap - (b.right - moved)); full -= b.width + gap / 2; }
    header.style.setProperty('--mn-glide', `${glide}px`);
    at.style.setProperty('--mn-full', `${full}px`); at.style.setProperty('--mn-closed', `${edge}px`); at.style.setProperty('--mn-top', `${(here.height - text.offsetHeight) / 2}px`);
    // Measured by what the words take, never by their number.
    const long = [...text.querySelectorAll<HTMLElement>('button')].map((b) => b.toggleAttribute('data-long', b.offsetWidth > edge + 0.5));
    setCut(long.includes(true));
  }, []);
  useLayoutEffect(measure);
  useEffect(() => {
    const header = barOf(box.current); const kit = kitOf(header); if (!header || !kit) return undefined;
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
      const header = barOf(at)!.getBoundingClientRect(); const here = at.getBoundingClientRect(); const bottom = text.getBoundingClientRect().bottom;
      at.style.setProperty('--mn-drop', `${bottom > header.bottom ? bottom - header.bottom + 8 : 0}px`);
      at.style.setProperty('--mn-under-bar', `${header.bottom - here.top}px`); at.style.setProperty('--mn-left', `${here.left - header.left}px`); at.style.setProperty('--mn-bar', `${header.width}px`);
      void text.offsetHeight; at.removeAttribute('data-still'); void text.offsetHeight;
    }
    setOpen(!open);
  };
  useLayoutEffect(() => {
    const at = box.current!; const header = barOf(at) as HTMLElement | null; if (!header) return undefined;
    window.clearTimeout(after.current);
    if (!open) {
      // The lines go back to one each only when the edge is back: what still shows does not jump.
      // Only an opening or a closing is moved; the first drawing and whatever arrives later take their place at once.
      if (at.hasAttribute('data-closing') || at.hasAttribute('data-wrap')) after.current = window.setTimeout(() => { at.removeAttribute('data-closing'); at.removeAttribute('data-wrap'); measure(); }, 320);
      return undefined;
    }
    at.removeAttribute('data-closing'); at.setAttribute('data-open', ''); header.setAttribute('data-named', ''); for (const el of icons(header)) el.setAttribute('inert', '');
    // A grown bar takes each title row it reaches with it: half a title is not left showing. Marked with the open state itself, also when turned round half way.
    const drop = parseFloat(at.style.getPropertyValue('--mn-drop')) || 0; const under = header.getBoundingClientRect().bottom;
    if (drop > 0) for (const el of document.querySelectorAll('.ss-content :is(.plc-head, h1, h2)')) {
      const r = el.getBoundingClientRect(); if (r.height > 1 && r.top < under + drop + 8 && r.bottom > under && !el.closest('.mc-bar')) el.setAttribute('data-covered', '');
    }
    const out = (e: Event) => { if (!at.contains(e.target as Node)) shut(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') shut(); };
    document.addEventListener('pointerdown', out, true); document.addEventListener('keydown', key); document.addEventListener('scroll', shut, true);
    return () => {
      at.removeAttribute('data-open'); at.setAttribute('data-closing', ''); header.removeAttribute('data-named'); for (const el of header.querySelectorAll('[inert]')) el.removeAttribute('inert');
      for (const el of document.querySelectorAll('[data-covered]')) el.removeAttribute('data-covered');
      document.removeEventListener('pointerdown', out, true); document.removeEventListener('keydown', key); document.removeEventListener('scroll', shut, true);
    };
  }, [open, shut, measure]);
  useEffect(() => () => window.clearTimeout(after.current), []);

  const long = cut || open; const tap = long ? turn : onWho;
  return (
    <div className="mc-name mn" ref={box} data-cut={long ? '' : undefined}>
      <span className="mn-drop" aria-hidden="true" />
      <div className="mn-lines" ref={lines} onClick={(e) => { if ((e.target as Element).closest('.mc-allergy')) tap(); }}>
        <h1><button type="button" aria-haspopup={long ? undefined : 'dialog'} aria-expanded={long ? open : expanded} aria-label={`${label}. ${long ? (open ? 'Show less' : 'Show all of it') : 'Show who this is'}`} onClick={tap}>{name}</button></h1>
        {under}
      </div>
    </div>
  );
}
