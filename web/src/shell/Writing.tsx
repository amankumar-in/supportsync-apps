// Help while typing, for every long text field of the app: unknown words get a red line and a menu with corrections (as in Google Docs), and a microphone
// stands at the field's edge (as in Dragon Medical One). One part for the whole app, so no screen adds its own.
import { App, Button, Dropdown, Tooltip, type MenuProps } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { suggestions } from '../lib/spelling/dictionary';
import { around, checked, correct, fieldOf, left, markAt, refresh, setOwnWords, typeInto, unwatchAll, watch, writable } from '../lib/spelling/marks';
import { plain, type Mark } from '../lib/spelling/words';
import { useCanDictate, useDictation } from '../platform/dictation';
import { usePreference } from '../lib/preference';
import { Icon } from '../ui/Icon';
import '../styles/writing.css';

export const OWN_WORDS = 'spelling_words'; export const SPELLING_OFF = 'spelling_off'; export const MOST_WORDS = 1000;
const NONE: string[] = [];
interface Menu { box: HTMLElement; mark: Mark; words: string[]; x: number; y: number }
const put = (el: HTMLElement | null, x: number, y: number) => { if (el) { el.style.left = `${x}px`; el.style.top = `${y}px`; } };
const voiceField = (at: EventTarget | null): HTMLElement | null => { const el = fieldOf(at); return el && !el.closest('[data-own-mic]') ? el : null; };

export function Writing() {
  const [own = NONE, setOwn] = usePreference<string[]>(OWN_WORDS); const [off] = usePreference<boolean>(SPELLING_OFF); const [menu, setMenu] = useState<Menu | null>(null); const anchor = useRef<HTMLSpanElement>(null); const { message } = App.useApp();
  useEffect(() => { setOwnWords(own); }, [own]);
  useEffect(() => {
    if (off) return;
    const focus = (e: FocusEvent) => { const el = fieldOf(e.target); if (checked(el)) watch(el); }; const blur = (e: FocusEvent) => { const el = fieldOf(e.target); if (el) left(el); };
    const change = (e: Event) => { const el = fieldOf(e.target); if (el) refresh(el); };
    const open = (e: MouseEvent, keyboard: boolean) => {
      const box = fieldOf(e.target); if (!box) return; const hit = markAt(box, e.clientX, e.clientY, keyboard); if (!hit) return;
      e.preventDefault(); const at = { x: hit.at.left, y: hit.at.bottom + 4 }; void suggestions(hit.mark.word).then((words) => setMenu({ box, mark: hit.mark, words, ...at }));
    };
    // The menu key of a keyboard has no pointer position; a finger has no right button, so a tap opens the menu there.
    const context = (e: MouseEvent) => open(e, e.button !== 2); const tap = (e: PointerEvent | MouseEvent) => { if ((e as PointerEvent).pointerType === 'touch') open(e, false); };
    const now = fieldOf(document.activeElement); if (checked(now)) watch(now);
    document.addEventListener('focusin', focus); document.addEventListener('focusout', blur); document.addEventListener('input', change); document.addEventListener('scroll', change, true); document.addEventListener('contextmenu', context); document.addEventListener('click', tap);
    return () => { document.removeEventListener('focusin', focus); document.removeEventListener('focusout', blur); document.removeEventListener('input', change); document.removeEventListener('scroll', change, true); document.removeEventListener('contextmenu', context); document.removeEventListener('click', tap); unwatchAll(); };
  }, [off]);
  const items: MenuProps['items'] = menu ? [
    ...(menu.words.length ? menu.words.map((w) => ({ key: `w:${w}`, label: <strong>{w}</strong> })) : [{ key: 'none', label: 'No suggestions', disabled: true }]), { type: 'divider' as const }, { key: 'add', label: 'Add to dictionary' },
  ] : [];
  const pick = (key: string) => {
    const m = menu!; setMenu(null); if (key === 'add') { const word = plain(m.mark.word); if (own.length >= MOST_WORDS) { void message.error('Your dictionary is full. Remove words in Settings, Preferences.'); return; } if (!own.includes(word)) setOwn([...own, word]); m.box.focus(); return; }
    correct(m.box, m.mark, key.slice(2));
  };
  return <>
    {menu && createPortal(<Dropdown key={`${menu.x} ${menu.y}`} open trigger={['click']} menu={{ items, autoFocus: true, onClick: (e) => pick(e.key) }} onOpenChange={(open) => { if (!open) { setMenu(null); menu.box.focus(); } }}><span ref={(el) => { anchor.current = el; put(el, menu.x, menu.y); }} className="wr-anchor" /></Dropdown>, document.body)}
    <Microphone />
  </>;
}

const paragraphOf = (box: HTMLElement): DOMRect | null => { const at = document.getSelection()?.anchorNode; const el = (at instanceof Element ? at : at?.parentElement)?.closest('p, li, td, h1, h2, h3'); return el && box.contains(el) ? el.getBoundingClientRect() : null; };
/** The line of a written page that holds the cursor. */
function lineOf(box: HTMLElement): DOMRect | null {
  const s = document.getSelection(); if (!s?.rangeCount || !box.contains(s.anchorNode)) return null; const r = s.getRangeAt(0).getBoundingClientRect(); if (r.height) return r;
  const at = s.anchorNode instanceof Element ? s.anchorNode : s.anchorNode?.parentElement; return at?.getBoundingClientRect() ?? null;
}

/** Stands on the lower edge of the text field with the cursor. Ctrl or Cmd with Shift and the full stop starts and stops it from the keyboard. */
function Microphone() {
  const can = useCanDictate(); const [box, setBox] = useState<HTMLElement | null>(null); const target = useRef<HTMLElement | null>(null); const holder = useRef<HTMLDivElement>(null);
  const { listening, start, stop } = useDictation((words) => {
    const el = target.current; if (!el || !writable(el)) return; const { before, after } = around(el);
    typeInto(el, `${before && !/\s$/.test(before) ? ' ' : ''}${words}${after && !/^[\s.,;:!?)]/.test(after) ? ' ' : ''}`);
  });
  const now = useRef({ listening, start, stop }); useEffect(() => { now.current = { listening, start, stop }; });
  useEffect(() => {
    if (!can) return;
    const focus = (e: FocusEvent) => { const el = voiceField(e.target); if (el !== target.current && now.current.listening) now.current.stop(); if (el) target.current = el; setBox(el); };
    const blur = (e: FocusEvent) => { if (!e.relatedTarget || (e.relatedTarget as Element).closest('.wr-mic')) return; setBox(null); if (now.current.listening) now.current.stop(); };
    const key = (e: KeyboardEvent) => { if (e.code !== 'Period' || !e.shiftKey || !(e.ctrlKey || e.metaKey) || !voiceField(document.activeElement)) return; e.preventDefault(); if (now.current.listening) now.current.stop(); else void now.current.start(); };
    const hidden = () => { if (document.hidden && now.current.listening) now.current.stop(); };
    const here = voiceField(document.activeElement); if (here) { target.current = here; setBox(here); }
    document.addEventListener('focusin', focus); document.addEventListener('focusout', blur); document.addEventListener('keydown', key); document.addEventListener('visibilitychange', hidden);
    return () => { document.removeEventListener('focusin', focus); document.removeEventListener('focusout', blur); document.removeEventListener('keydown', key); document.removeEventListener('visibilitychange', hidden); };
  }, [can]);
  useEffect(() => {
    if (!box) return;
    // It follows the field, and goes when the field is scrolled away, covered or closed.
    const follow = () => {
      const el = holder.current; if (!el) return; if (!writable(box)) { if (now.current.listening) now.current.stop(); setBox(null); return; }
      // At the lower corner of a text box; in a written page, which can be long, in the margin beside the line with the cursor.
      const r = box.getBoundingClientRect(); const line = box instanceof HTMLTextAreaElement ? null : lineOf(box); const y = line ? line.top + line.height / 2 : r.bottom;
      const over = document.elementFromPoint(r.left + 12, line ? y : y - 6); el.classList.toggle('is-away', !over || !(box === over || box.contains(over)) || (!line && !(box instanceof HTMLTextAreaElement))); // A phone has no margin: there it stands under the paragraph.
      const room = window.innerWidth - r.right > 44; put(el, line && room ? r.right + 40 : line ? window.innerWidth - 8 : r.right - 8, line && !room ? (paragraphOf(box)?.bottom ?? line.bottom) + 18 : y);
    };
    follow(); const timer = setInterval(follow, 250); document.addEventListener('scroll', follow, true); window.addEventListener('resize', follow);
    return () => { clearInterval(timer); document.removeEventListener('scroll', follow, true); window.removeEventListener('resize', follow); };
  }, [box]);
  if (!can || !box) return null; const words = listening ? 'Stop dictation' : 'Dictate';
  return createPortal(
    <div ref={holder} className="wr-mic" onMouseDown={(e) => e.preventDefault()}>
      <Tooltip title={`${words} (${/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'}+Shift+.)`} placement="top"><Button size="small" shape="circle" type={listening ? 'primary' : 'default'} danger={listening} icon={<Icon name={listening ? 'stop' : 'mic'} />} aria-label={words} aria-keyshortcuts="Control+Shift+. Meta+Shift+." onClick={() => (listening ? stop() : void start())} /></Tooltip>
      <span role="status" className="wr-said">{listening ? 'Listening' : ''}</span>
    </div>, document.body);
}
